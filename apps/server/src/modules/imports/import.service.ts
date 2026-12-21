import { createHash } from 'node:crypto';
import {
  bomHeaders,
  type Db,
  type DbOrTx,
  importBatches,
  itemCategories,
  items,
  suppliers,
  uoms,
  users,
} from '@zaidentia/db';
import {
  BOM_TYPE_LABELS,
  type BomCreateInput,
  type BomLineInput,
  type BomType,
  bomCreateInput,
  IMPORT_KIND_LABELS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_ROWS,
  IMPORT_ROW_ACTION_LABELS,
  IMPORT_STATUS_LABELS,
  type ImportCommitInput,
  type ImportKind,
  type ImportListInput,
  type ImportRowAction,
  type ImportStageFileInput,
  type ImportStageRowsInput,
  type ImportStatus,
  ITEM_TYPE_LABELS,
  type ItemCreateInput,
  type ItemType,
  type ItemUpdateInput,
  isValidBizRegNo,
  itemCreateInput,
  normalizeBizRegNo,
  type Page,
  type Permission,
  PROCUREMENT_LABELS,
  type ProcurementType,
  type SupplierCreateInput,
  supplierCreateInput,
} from '@zaidentia/shared';
import { LOCALES, t, tr } from '@zaidentia/shared/i18n';
import { and, count, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, invalidState, notFound } from '../../platform/errors.js';
import { runWithLocale } from '../../platform/i18n.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import { BomService, PARENT_TYPES } from '../masterdata/bom.service.js';
import { ItemService } from '../masterdata/items.service.js';
import { SupplierService } from '../masterdata/suppliers.service.js';
import { IMPORT_COLUMNS, matchHeaders } from './columns.js';
import { buildReportWorkbook, buildTemplate, readSheet, type SheetData } from './sheet.js';

export type RawRow = { rowNo: number; values: Record<string, string> };

export interface ImportIssue {
  /** Column key the issue is about (absent for row-level issues). */
  field?: string;
  level: 'error' | 'warning' | 'info';
  message: string;
}

export interface ImportRowReport {
  rowNo: number;
  action: ImportRowAction;
  /** Business key of the row: business registration no., item code, BOM parent/revision. */
  key: string;
  label: string;
  issues: ImportIssue[];
}

export interface ImportReport {
  columns: { matched: Array<{ header: string; key: string }>; unknown: string[]; missingRequired: string[] };
  summary: Record<ImportRowAction, number>;
  rows: ImportRowReport[];
}

export interface ImportResult {
  mode: 'all' | 'valid_only';
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  details: Array<{
    rows: number[];
    outcome: 'created' | 'updated' | 'failed';
    ref?: string;
    message?: string;
  }>;
}

export interface ImportBatchView {
  id: string;
  code: string;
  kind: ImportKind;
  kindLabel: string;
  status: ImportStatus;
  statusLabel: string;
  source: 'file' | 'rows';
  fileName: string | null;
  rowCount: number;
  errorCount: number;
  warningCount: number;
  summary: Record<ImportRowAction, number>;
  columns: ImportReport['columns'];
  createdAt: string;
  createdByName: string | null;
  committedAt: string | null;
  /** Committing is refused after this time: the data may have changed since validation. */
  expiresAt: string;
  committable: boolean;
  result: ImportResult | null;
}

type Op =
  | { type: 'supplier_create'; rows: number[]; input: SupplierCreateInput }
  | { type: 'item_create'; rows: number[]; input: ItemCreateInput }
  | { type: 'item_update'; rows: number[]; input: ItemUpdateInput; code: string }
  | { type: 'bom_create'; rows: number[]; input: BomCreateInput }
  | {
      type: 'bom_replace';
      rows: number[];
      bomId: string;
      key: string;
      input: { lines: BomLineInput[]; baseQty?: number };
    };

interface Plan {
  rows: ImportRowReport[];
  ops: Op[];
}

export const IMPORT_PERMISSION: Record<ImportKind, Permission> = {
  suppliers: 'supplier:write',
  items: 'masterdata:write',
  bom: 'bom:write',
};

/** A validated batch can be committed for this long. */
const COMMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

const emailSchema = z.email().max(200);
const urlSchema = z.url({ protocol: /^https?$/ }).max(300);

/**
 * Bulk import of suppliers, items and BOMs (ADR-0008). Staging parses and validates against
 * the current data without changing anything; committing re-validates inside one transaction
 * and applies each row through the regular domain services, so numbering, duplicate checks
 * and the audit trail are the same as for single entries.
 */
export class ImportService {
  constructor(private readonly db: Db) {}

  // ---------------------------------------------------------------- staging

  async stageRows(input: ImportStageRowsInput, actor: Actor) {
    const headers = [...new Set(input.rows.flatMap((r) => Object.keys(r)))];
    const sheet: SheetData = {
      headers,
      rows: input.rows.map((r, i) => ({
        rowNo: i + 1,
        cells: headers.map((h) => {
          const v = r[h];
          return v === null || v === undefined ? '' : String(v).trim();
        }),
      })),
    };
    return this.stage(input.kind, sheet, { source: 'rows', fileName: input.title ?? null }, actor);
  }

  async stageFile(input: ImportStageFileInput, actor: Actor) {
    requirePermission(actor, IMPORT_PERMISSION[input.kind]);
    const data = Buffer.from(input.contentBase64, 'base64');
    if (!data.length) throw new DomainError('VALIDATION', t`빈 파일입니다.`);
    if (data.length > IMPORT_MAX_FILE_BYTES) {
      throw new DomainError(
        'VALIDATION',
        t`파일은 ${IMPORT_MAX_FILE_BYTES / 1024 / 1024}MB까지 올릴 수 있습니다.`,
      );
    }
    const sheet = await readSheet(data, input.fileName);
    return this.stage(
      input.kind,
      sheet,
      {
        source: 'file',
        fileName: input.fileName.replace(/[\\/]/g, '_'),
        sha256: createHash('sha256').update(data).digest('hex'),
      },
      actor,
    );
  }

  private async stage(
    kind: ImportKind,
    sheet: SheetData,
    meta: { source: 'file' | 'rows'; fileName: string | null; sha256?: string },
    actor: Actor,
  ) {
    requirePermission(actor, IMPORT_PERMISSION[kind]);
    if (!sheet.rows.length)
      throw new DomainError('VALIDATION', t`데이터 행이 없습니다. 머리글 아래에 입력하세요.`);
    if (sheet.rows.length > IMPORT_MAX_ROWS) {
      throw new DomainError(
        'VALIDATION',
        t`한 번에 ${IMPORT_MAX_ROWS}행까지 올릴 수 있습니다. 나눠서 올려 주세요.`,
      );
    }
    const { mapping, unknown, missingRequired } = matchHeaders(kind, sheet.headers);
    if (mapping.size === 0) {
      throw new DomainError(
        'VALIDATION',
        t`${IMPORT_KIND_LABELS[kind]} 양식의 열을 찾지 못했습니다. 첫 행이 머리글인지, 대상(${kind})이 맞는지 확인하세요.`,
      );
    }
    const rows: RawRow[] = sheet.rows.map((r) => {
      const values: Record<string, string> = {};
      sheet.headers.forEach((h, i) => {
        const key = mapping.get(h);
        const cell = r.cells[i];
        if (key && cell) values[key] = cell;
      });
      return { rowNo: r.rowNo, values };
    });
    const plan = await this.plan(kind, rows, this.db);
    const report = buildReport(plan, {
      matched: [...mapping].map(([header, key]) => ({ header, key })),
      unknown,
      missingRequired,
    });

    return this.db.transaction(async (tx) => {
      const code = await nextNumber(tx, 'import', {
        prefix: 'IMP',
        period: String(new Date().getFullYear()),
      });
      const [row] = await tx
        .insert(importBatches)
        .values({
          code,
          kind,
          source: meta.source,
          fileName: meta.fileName,
          fileSha256: meta.sha256,
          rows,
          report,
          rowCount: rows.length,
          errorCount: report.summary.error,
          warningCount: countWarnings(report),
          createdBy: actor.userId,
        })
        .returning({ id: importBatches.id });
      await appendAudit(tx, {
        ...actor.audit,
        action: 'import.stage',
        entityType: 'import_batch',
        entityId: row!.id,
        summary: t`${IMPORT_KIND_LABELS[kind]} 일괄 등록 검증 ${code}: ${rows.length}행 (오류 ${report.summary.error})`,
        data: { kind, source: meta.source, fileName: meta.fileName, summary: report.summary },
      });
      return this.get(row!.id, tx);
    });
  }

  // ---------------------------------------------------------------- reading

  async get(
    batchId: string,
    db: DbOrTx = this.db,
  ): Promise<{ batch: ImportBatchView; report: ImportReport }> {
    const [row] = await db
      .select({ b: importBatches, createdByName: users.name })
      .from(importBatches)
      .leftJoin(users, eq(users.id, importBatches.createdBy))
      .where(eq(importBatches.id, batchId))
      .limit(1);
    if (!row) throw notFound(t`일괄 등록 배치`, batchId);
    return { batch: toView(row.b, row.createdByName), report: row.b.report as ImportReport };
  }

  async list(input: ImportListInput): Promise<Page<ImportBatchView>> {
    const filters: SQL[] = [];
    const kinds = [input.kind ?? []].flat();
    if (kinds.length) filters.push(inArray(importBatches.kind, kinds));
    if (input.status?.length) filters.push(inArray(importBatches.status, input.status));
    const where = filters.length ? and(...filters) : undefined;
    const [rows, totals] = await Promise.all([
      this.db
        .select({ b: importBatches, createdByName: users.name })
        .from(importBatches)
        .leftJoin(users, eq(users.id, importBatches.createdBy))
        .where(where)
        .orderBy(desc(importBatches.createdAt), desc(importBatches.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(importBatches).where(where),
    ]);
    return {
      items: rows.map((r) => toView(r.b, r.createdByName)),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  // ---------------------------------------------------------------- commit / discard

  async commit(input: ImportCommitInput, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const b = await lockBatch(tx, input.batchId);
      requirePermission(actor, IMPORT_PERMISSION[b.kind]);
      if (b.status !== 'validated') {
        throw invalidState(t`이미 ${IMPORT_STATUS_LABELS[b.status]} 상태인 배치입니다.`, {
          status: b.status,
        });
      }
      if (Date.now() - b.createdAt.getTime() > COMMIT_WINDOW_MS) {
        throw invalidState(t`검증 후 24시간이 지나 반영할 수 없습니다. 파일을 다시 올려 검증하세요.`);
      }

      // Re-validate against the data as it is now (another batch or user may have changed it).
      const plan = await this.plan(b.kind, b.rows, tx);
      const previous = b.report as ImportReport;
      const report = buildReport(plan, previous.columns);
      if (input.mode === 'all' && report.summary.error > 0) {
        await tx
          .update(importBatches)
          .set({
            report,
            errorCount: report.summary.error,
            warningCount: countWarnings(report),
            updatedAt: new Date(),
          })
          .where(eq(importBatches.id, b.id));
        return {
          committed: false as const,
          reason: t`오류가 있는 행이 ${report.summary.error}개 있어 반영하지 않았습니다. 수정해서 다시 올리거나 오류 행 제외로 반영하세요.`,
          ...(await this.get(b.id, tx)),
        };
      }

      // Services bound to the transaction: each operation runs in its own savepoint.
      const scoped = tx as unknown as Db;
      const svc = {
        suppliers: new SupplierService(scoped),
        items: new ItemService(scoped),
        bom: new BomService(scoped),
      };
      const result: ImportResult = {
        mode: input.mode,
        created: 0,
        updated: 0,
        skipped: report.summary.skip,
        failed: 0,
        details: [],
      };
      for (const op of plan.ops) {
        try {
          const done = await applyOp(svc, op, actor);
          result.details.push({ rows: op.rows, ...done });
          if (done.outcome === 'created') result.created++;
          else result.updated++;
        } catch (err) {
          if (!(err instanceof DomainError)) throw err;
          if (input.mode === 'all') {
            throw new DomainError(err.code, t`${op.rows.join(', ')}행: ${err.message}`, err.details);
          }
          result.failed++;
          result.details.push({ rows: op.rows, outcome: 'failed', message: err.message });
        }
      }

      await tx
        .update(importBatches)
        .set({
          status: 'committed',
          report,
          errorCount: report.summary.error,
          warningCount: countWarnings(report),
          result,
          committedBy: actor.userId,
          committedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(importBatches.id, b.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'import.commit',
        entityType: 'import_batch',
        entityId: b.id,
        summary: t`${IMPORT_KIND_LABELS[b.kind]} 일괄 등록 반영 ${b.code}: 신규 ${result.created}, 수정 ${result.updated}, 건너뜀 ${result.skipped}, 실패 ${result.failed}, 제외(오류) ${report.summary.error}`,
        data: { mode: input.mode, created: result.created, updated: result.updated, failed: result.failed },
      });
      return { committed: true as const, ...(await this.get(b.id, tx)) };
    });
  }

  async discard(batchId: string, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const b = await lockBatch(tx, batchId);
      requirePermission(actor, IMPORT_PERMISSION[b.kind]);
      if (b.status !== 'validated') {
        throw invalidState(t`이미 ${IMPORT_STATUS_LABELS[b.status]} 상태인 배치입니다.`, {
          status: b.status,
        });
      }
      await tx
        .update(importBatches)
        .set({ status: 'discarded', updatedAt: new Date() })
        .where(eq(importBatches.id, b.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'import.discard',
        entityType: 'import_batch',
        entityId: b.id,
        summary: t`일괄 등록 취소 ${b.code}`,
      });
      return this.get(b.id, tx);
    });
  }

  // ---------------------------------------------------------------- files

  async template(kind: ImportKind) {
    const [cats, units] = await Promise.all([
      this.db
        .select({ code: itemCategories.code, name: itemCategories.name })
        .from(itemCategories)
        .where(eq(itemCategories.active, true))
        .orderBy(itemCategories.code),
      this.db
        .select({ code: uoms.code, name: uoms.name })
        .from(uoms)
        .where(eq(uoms.active, true))
        .orderBy(uoms.code),
    ]);
    const refs = [
      ...(kind !== 'bom'
        ? [
            {
              name: t`품목군`,
              headers: [t`품목군코드`, t`품목군명`],
              rows: cats.map((c) => [c.code, c.name]),
            },
          ]
        : []),
      ...(kind !== 'suppliers'
        ? [{ name: t`단위`, headers: [t`단위`, t`이름`], rows: units.map((u) => [u.code, u.name]) }]
        : []),
    ];
    const label = IMPORT_KIND_LABELS[kind];
    return {
      fileName: t`${label}_일괄등록_양식.xlsx`,
      data: await buildTemplate(label, IMPORT_COLUMNS[kind], refs),
    };
  }

  /** The uploaded rows with each row's outcome, to fix errors and upload again. */
  async reportFile(batchId: string) {
    const [b] = await this.db.select().from(importBatches).where(eq(importBatches.id, batchId)).limit(1);
    if (!b) throw notFound(t`일괄 등록 배치`, batchId);
    const report = b.report as ImportReport;
    const byRow = new Map(report.rows.map((r) => [r.rowNo, r]));
    const rows = b.rows.map((r) => {
      const rep = byRow.get(r.rowNo);
      return {
        rowNo: r.rowNo,
        values: r.values,
        result: rep ? IMPORT_ROW_ACTION_LABELS[rep.action] : '',
        messages: (rep?.issues ?? [])
          .filter((i) => i.level !== 'info')
          .map((i) => i.message)
          .join(' / '),
      };
    });
    return {
      fileName: t`${b.code}_검증결과.xlsx`,
      data: await buildReportWorkbook(IMPORT_COLUMNS[b.kind], rows),
    };
  }

  // ---------------------------------------------------------------- validation

  private plan(kind: ImportKind, rows: RawRow[], db: DbOrTx): Promise<Plan> {
    switch (kind) {
      case 'suppliers':
        return planSuppliers(rows, db);
      case 'items':
        return planItems(rows, db);
      case 'bom':
        return planBoms(rows, db);
    }
  }
}

// ------------------------------------------------------------------ helpers

async function lockBatch(tx: DbOrTx, batchId: string) {
  const [b] = await tx
    .select()
    .from(importBatches)
    .where(eq(importBatches.id, batchId))
    .for('update')
    .limit(1);
  if (!b) throw notFound(t`일괄 등록 배치`, batchId);
  return b;
}

function toView(b: typeof importBatches.$inferSelect, createdByName: string | null): ImportBatchView {
  const report = b.report as ImportReport;
  const expiresAt = new Date(b.createdAt.getTime() + COMMIT_WINDOW_MS);
  return {
    id: b.id,
    code: b.code,
    kind: b.kind,
    kindLabel: IMPORT_KIND_LABELS[b.kind],
    status: b.status,
    statusLabel: IMPORT_STATUS_LABELS[b.status],
    source: b.source,
    fileName: b.fileName,
    rowCount: b.rowCount,
    errorCount: b.errorCount,
    warningCount: b.warningCount,
    summary: report.summary,
    columns: report.columns,
    createdAt: b.createdAt.toISOString(),
    createdByName,
    committedAt: b.committedAt?.toISOString() ?? null,
    expiresAt: expiresAt.toISOString(),
    committable:
      b.status === 'validated' &&
      expiresAt.getTime() > Date.now() &&
      report.summary.create + report.summary.update > 0,
    result: (b.result as ImportResult | null) ?? null,
  };
}

function buildReport(plan: Plan, columns: ImportReport['columns']): ImportReport {
  const summary: Record<ImportRowAction, number> = { create: 0, update: 0, skip: 0, error: 0 };
  for (const r of plan.rows) summary[r.action]++;
  return { columns, summary, rows: plan.rows };
}

function countWarnings(report: ImportReport) {
  return report.rows.filter((r) => r.issues.some((i) => i.level === 'warning')).length;
}

async function applyOp(
  svc: { suppliers: SupplierService; items: ItemService; bom: BomService },
  op: Op,
  actor: Actor,
): Promise<{ outcome: 'created' | 'updated'; ref: string }> {
  switch (op.type) {
    case 'supplier_create': {
      const s = await svc.suppliers.create(op.input, actor);
      return { outcome: 'created', ref: `${s.code} ${s.name}` };
    }
    case 'item_create': {
      const i = await svc.items.create(op.input, actor);
      return { outcome: 'created', ref: `${i.code} ${i.name}` };
    }
    case 'item_update': {
      const i = await svc.items.update(op.input, actor);
      return { outcome: 'updated', ref: `${i.code} ${i.name}` };
    }
    case 'bom_create': {
      const b = await svc.bom.create(op.input, actor);
      return { outcome: 'created', ref: `${b.header.item.code} rev ${b.header.revision}` };
    }
    case 'bom_replace': {
      await svc.bom.replaceDraftLines(op.bomId, op.input, actor);
      return { outcome: 'updated', ref: op.key };
    }
  }
}

const val = (r: RawRow, key: string) => {
  const v = r.values[key]?.trim();
  return v ? v : undefined;
};

/** "1,000" and " 2.5 " are numbers; anything else is not. */
export function parseNumber(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const n = Number(s.replace(/[,\s]/g, ''));
  return s.replace(/[,\s]/g, '') !== '' && Number.isFinite(n) ? n : Number.NaN;
}

function lookupChoice<T extends string>(
  s: string | undefined,
  codes: readonly T[],
  labels: Record<T, string>,
  extra: Record<string, T> = {},
): T | undefined | null {
  if (s === undefined) return undefined;
  const norm = s.replace(/\s+/g, '').toLowerCase();
  // Labels in every language are accepted: a template downloaded in either language imports.
  const same = (label: string) => label.replace(/\s+/g, '').toLowerCase() === norm;
  for (const c of codes) {
    if (c.toLowerCase() === norm || LOCALES.some((l) => runWithLocale(l, () => same(labels[c])))) return c;
  }
  return extra[norm] ?? null;
}

const HEADER_OF = (kind: ImportKind, key: string) =>
  IMPORT_COLUMNS[kind].find((c) => c.key === key)?.header ?? key;

/** Adds schema (zod) errors not already reported for the same field. */
function addSchemaIssues(
  kind: ImportKind,
  issues: ImportIssue[],
  error: z.ZodError,
  fieldMap: Record<string, string> = {},
) {
  for (const iss of error.issues) {
    const path = iss.path.map(String);
    const field = fieldMap[path.join('.')] ?? fieldMap[path[0] ?? ''] ?? path[0];
    if (field && issues.some((i) => i.level === 'error' && i.field === field)) continue;
    issues.push({
      field,
      level: 'error',
      message: `${field ? `${HEADER_OF(kind, field)}: ` : ''}${tr(iss.message)}`,
    });
  }
}

const hasError = (issues: ImportIssue[]) => issues.some((i) => i.level === 'error');

async function loadCategories(db: DbOrTx) {
  const rows = await db
    .select({ id: itemCategories.id, code: itemCategories.code, name: itemCategories.name })
    .from(itemCategories)
    .where(eq(itemCategories.active, true));
  return new Map(rows.map((r) => [r.code.toUpperCase(), r]));
}

async function loadUoms(db: DbOrTx) {
  const rows = await db.select({ code: uoms.code }).from(uoms).where(eq(uoms.active, true));
  return new Map(rows.map((r) => [r.code.toUpperCase(), r.code]));
}

const textArray = (values: string[]) =>
  sql`array[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::text[]`;

// ------------------------------------------------------------------ suppliers

async function planSuppliers(rows: RawRow[], db: DbOrTx): Promise<Plan> {
  const cats = await loadCategories(db);
  const bizNos = [
    ...new Set(
      rows
        .map((r) => val(r, 'bizRegNo'))
        .filter((v): v is string => !!v && isValidBizRegNo(v))
        .map(normalizeBizRegNo),
    ),
  ];
  const existing = bizNos.length
    ? await db
        .select({ code: suppliers.code, name: suppliers.name, bizRegNo: suppliers.bizRegNo })
        .from(suppliers)
        .where(inArray(suppliers.bizRegNo, bizNos))
    : [];
  const existingByNo = new Map(existing.map((s) => [s.bizRegNo, s]));
  const firstRowOf = new Map<string, number>();
  const out: Plan = { rows: [], ops: [] };
  const toCheckSimilar: Array<{ report: ImportRowReport; name: string }> = [];

  for (const r of rows) {
    const issues: ImportIssue[] = [];
    const name = val(r, 'name');
    const rawNo = val(r, 'bizRegNo');
    if (!name) issues.push({ field: 'name', level: 'error', message: t`협력사명이 비어 있습니다.` });
    let bizRegNo: string | undefined;
    if (!rawNo)
      issues.push({ field: 'bizRegNo', level: 'error', message: t`사업자등록번호가 비어 있습니다.` });
    else if (!isValidBizRegNo(rawNo)) {
      issues.push({
        field: 'bizRegNo',
        level: 'error',
        message: t`유효하지 않은 사업자등록번호입니다: ${rawNo}`,
      });
    } else {
      bizRegNo = normalizeBizRegNo(rawNo);
      const first = firstRowOf.get(bizRegNo);
      if (first !== undefined) {
        issues.push({
          field: 'bizRegNo',
          level: 'error',
          message: t`${first}행과 사업자등록번호가 중복됩니다.`,
        });
      } else firstRowOf.set(bizRegNo, r.rowNo);
    }

    const categoryIds: string[] = [];
    for (const code of (val(r, 'categoryCodes') ?? '')
      .split(/[,;/\n]/)
      .map((c) => c.trim())
      .filter(Boolean)) {
      const cat = cats.get(code.toUpperCase());
      if (cat) categoryIds.push(cat.id);
      else
        issues.push({
          field: 'categoryCodes',
          level: 'error',
          message: t`등록되지 않은 품목군 코드입니다: ${code}`,
        });
    }
    for (const [field, schema, label] of [
      ['email', emailSchema, HEADER_OF('suppliers', 'email')],
      ['contactEmail', emailSchema, HEADER_OF('suppliers', 'contactEmail')],
      ['website', urlSchema, HEADER_OF('suppliers', 'website')],
    ] as const) {
      const v = val(r, field);
      if (v && !schema.safeParse(v).success) {
        issues.push({ field, level: 'error', message: t`${label} 형식이 올바르지 않습니다: ${v}` });
      }
    }
    const country = (val(r, 'country') ?? 'KR').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country))
      issues.push({ field: 'country', level: 'error', message: t`국가는 2자리 코드(예: KR)로 입력하세요.` });
    const currency = (val(r, 'currency') ?? 'KRW').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency))
      issues.push({
        field: 'currency',
        level: 'error',
        message: t`통화는 3자리 코드(예: KRW)로 입력하세요.`,
      });

    const contactName = val(r, 'contactName');
    const contactInfo = val(r, 'contactEmail') ?? val(r, 'contactPhone') ?? val(r, 'contactTitle');
    if (contactInfo && !contactName) {
      issues.push({
        field: 'contactName',
        level: 'error',
        message: t`담당자 연락처가 있으면 담당자명도 입력하세요.`,
      });
    }

    const report: ImportRowReport = {
      rowNo: r.rowNo,
      action: 'create',
      key: bizRegNo ?? rawNo ?? '',
      label: name ?? '',
      issues,
    };
    const found = bizRegNo ? existingByNo.get(bizRegNo) : undefined;
    if (found && !hasError(issues)) {
      issues.push({
        field: 'bizRegNo',
        level: 'warning',
        message: t`이미 등록된 협력사입니다 (${found.code} ${found.name}). 건너뜁니다.`,
      });
      report.action = 'skip';
    } else if (!hasError(issues)) {
      const input = supplierCreateInput.safeParse({
        name,
        bizRegNo,
        ceoName: val(r, 'ceoName'),
        country,
        address: val(r, 'address'),
        phone: val(r, 'phone'),
        email: val(r, 'email'),
        website: val(r, 'website'),
        currency,
        categoryIds: [...new Set(categoryIds)],
        contacts: contactName
          ? [
              {
                name: contactName,
                email: val(r, 'contactEmail'),
                phone: val(r, 'contactPhone'),
                title: val(r, 'contactTitle'),
                isPrimary: true,
              },
            ]
          : [],
        memo: val(r, 'memo'),
      });
      if (input.success) {
        out.ops.push({ type: 'supplier_create', rows: [r.rowNo], input: input.data });
        toCheckSimilar.push({ report, name: input.data.name });
      } else {
        addSchemaIssues('suppliers', issues, input.error, {
          'contacts.0.name': 'contactName',
          'contacts.0.email': 'contactEmail',
          'contacts.0.phone': 'contactPhone',
          'contacts.0.title': 'contactTitle',
          categoryIds: 'categoryCodes',
        });
      }
    }
    if (hasError(issues)) report.action = 'error';
    out.rows.push(report);
  }

  // Likely duplicates under another registration number (e.g. a renamed or typo'd entry).
  if (toCheckSimilar.length) {
    const similar = await db.execute<{ idx: string; code: string; name: string }>(sql`
      select n.idx::text as idx, s.code, s.name
      from unnest(${textArray(toCheckSimilar.map((r) => r.name))}) with ordinality as n(name, idx)
      join lateral (
        select code, name from ${suppliers}
        where ${suppliers.name} % n.name and similarity(${suppliers.name}, n.name) >= 0.6
        order by similarity(${suppliers.name}, n.name) desc limit 1
      ) s on true`);
    for (const s of similar) {
      const target = toCheckSimilar[Number(s.idx) - 1];
      target?.report.issues.push({
        field: 'name',
        level: 'warning',
        message: t`이름이 비슷한 협력사가 이미 있습니다: ${s.code} ${s.name}`,
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ items

const ITEM_TYPE_SYNONYMS: Record<string, ItemType> = {
  자재: 'raw',
  원재료: 'raw',
  부자재: 'component',
  반제: 'semi',
  제품: 'finished',
  상품: 'finished',
  서비스: 'service',
  소모품: 'mro',
};

async function planItems(rows: RawRow[], db: DbOrTx): Promise<Plan> {
  const [cats, units] = await Promise.all([loadCategories(db), loadUoms(db)]);
  const codes = [...new Set(rows.map((r) => val(r, 'code')).filter((v): v is string => !!v))];
  const existing = codes.length ? await db.select().from(items).where(inArray(items.code, codes)) : [];
  const existingByCode = new Map(existing.map((i) => [i.code, i]));
  const firstRowOf = new Map<string, number>();
  const nameSpecFirst = new Map<string, number>();
  const out: Plan = { rows: [], ops: [] };
  const toCheckSame: Array<{ report: ImportRowReport; name: string; spec: string }> = [];

  for (const r of rows) {
    const issues: ImportIssue[] = [];
    const code = val(r, 'code');
    const name = val(r, 'name');
    const spec = val(r, 'spec');
    const report: ImportRowReport = {
      rowNo: r.rowNo,
      action: 'create',
      key: code ?? t`(자동 채번)`,
      label: name ?? '',
      issues,
    };

    if (code) {
      const first = firstRowOf.get(code);
      if (first !== undefined)
        issues.push({ field: 'code', level: 'error', message: t`${first}행과 품목코드가 중복됩니다.` });
      else firstRowOf.set(code, r.rowNo);
    }
    const typeRaw = val(r, 'itemType');
    const itemType = lookupChoice(
      typeRaw,
      Object.keys(ITEM_TYPE_LABELS) as ItemType[],
      ITEM_TYPE_LABELS,
      ITEM_TYPE_SYNONYMS,
    );
    if (itemType === null) {
      issues.push({
        field: 'itemType',
        level: 'error',
        message: t`알 수 없는 품목유형입니다: ${typeRaw} (${Object.values(ITEM_TYPE_LABELS).join(', ')})`,
      });
    }
    const uomRaw = val(r, 'uom');
    const uom = uomRaw ? units.get(uomRaw.toUpperCase()) : undefined;
    if (uomRaw && !uom)
      issues.push({ field: 'uom', level: 'error', message: t`등록되지 않은 단위입니다: ${uomRaw}` });
    const catRaw = val(r, 'categoryCode');
    const category = catRaw ? cats.get(catRaw.toUpperCase()) : undefined;
    if (catRaw && !category)
      issues.push({
        field: 'categoryCode',
        level: 'error',
        message: t`등록되지 않은 품목군 코드입니다: ${catRaw}`,
      });

    const current = code ? existingByCode.get(code) : undefined;
    if (current) {
      report.action = 'update';
      report.label = name ?? current.name;
      if (itemType && itemType !== current.itemType) {
        issues.push({
          field: 'itemType',
          level: 'error',
          message: t`품목유형은 바꿀 수 없습니다 (현재 ${ITEM_TYPE_LABELS[current.itemType]}).`,
        });
      }
      if (uom && uom !== current.uom) {
        issues.push({
          field: 'uom',
          level: 'error',
          message: t`단위는 바꿀 수 없습니다 (현재 ${current.uom}). BOM·단가에 영향을 줍니다.`,
        });
      }
      if (!hasError(issues)) {
        const candidate: ItemUpdateInput = {
          id: current.id,
          name,
          spec,
          categoryId: category?.id,
          drawingNo: val(r, 'drawingNo'),
          makerName: val(r, 'makerName'),
          makerPartNo: val(r, 'makerPartNo'),
        };
        const changed = (Object.keys(candidate) as Array<keyof ItemUpdateInput>).filter(
          (k) =>
            k !== 'id' &&
            candidate[k] !== undefined &&
            candidate[k] !== (current as Record<string, unknown>)[k],
        );
        if (!changed.length) {
          report.action = 'skip';
          issues.push({ level: 'info', message: t`기존 품목과 같아 변경 사항이 없습니다.` });
        } else {
          issues.push({
            level: 'info',
            message: t`수정: ${changed.map((k) => HEADER_OF('items', k === 'categoryId' ? 'categoryCode' : k)).join(', ')}`,
          });
          out.ops.push({ type: 'item_update', rows: [r.rowNo], input: candidate, code: current.code });
        }
      }
    } else {
      if (!name) issues.push({ field: 'name', level: 'error', message: t`품목명이 비어 있습니다.` });
      if (itemType === undefined)
        issues.push({ field: 'itemType', level: 'error', message: t`품목유형이 비어 있습니다.` });
      const effectiveUom = uom ?? (uomRaw ? undefined : units.get('EA'));
      if (!uomRaw && !effectiveUom)
        issues.push({
          field: 'uom',
          level: 'error',
          message: t`단위를 입력하세요 (기본 단위 EA가 없습니다).`,
        });
      if (name) {
        const key = `${name}\u0000${spec ?? ''}`;
        const first = nameSpecFirst.get(key);
        if (first !== undefined) {
          issues.push({ field: 'name', level: 'warning', message: t`${first}행과 품목명·규격이 같습니다.` });
        } else nameSpecFirst.set(key, r.rowNo);
      }
      if (!hasError(issues)) {
        const input = itemCreateInput.safeParse({
          code,
          name,
          spec,
          itemType,
          categoryId: category?.id,
          uom: effectiveUom,
          drawingNo: val(r, 'drawingNo'),
          makerName: val(r, 'makerName'),
          makerPartNo: val(r, 'makerPartNo'),
        });
        if (input.success) {
          out.ops.push({ type: 'item_create', rows: [r.rowNo], input: input.data });
          toCheckSame.push({ report, name: input.data.name, spec: input.data.spec ?? '' });
        } else addSchemaIssues('items', issues, input.error, { categoryId: 'categoryCode' });
      }
    }
    if (hasError(issues)) report.action = 'error';
    out.rows.push(report);
  }

  if (toCheckSame.length) {
    const same = await db.execute<{ idx: string; code: string }>(sql`
      select n.idx::text as idx, min(i.code) as code
      from unnest(${textArray(toCheckSame.map((r) => r.name))}, ${textArray(toCheckSame.map((r) => r.spec))})
        with ordinality as n(name, spec, idx)
      join ${items} i on i.name = n.name and coalesce(i.spec, '') = n.spec
      group by n.idx`);
    for (const s of same) {
      toCheckSame[Number(s.idx) - 1]?.report.issues.push({
        field: 'name',
        level: 'warning',
        message: t`품목명·규격이 같은 품목이 이미 있습니다: ${s.code}`,
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ BOM

const BOM_TYPE_SYNONYMS: Record<string, BomType> = {
  생산: 'manufacturing',
  mbom: 'manufacturing',
  설계: 'engineering',
  ebom: 'engineering',
};
const PROCUREMENT_SYNONYMS: Record<string, ProcurementType> = {
  구입: 'buy',
  외주: 'buy',
  사내: 'make',
  자체: 'make',
  사급품: 'consigned',
};
const MAX_BOM_LINES = 500;

interface BomGroup {
  key: string;
  parentCode: string;
  bomType: BomType;
  revision: string;
  rows: Array<{ raw: RawRow; report: ImportRowReport; line?: BomLineInput; componentId?: string }>;
  groupIssues: ImportIssue[];
  parent?: { id: string; code: string; itemType: ItemType } | undefined;
  existing?: { id: string; status: string } | undefined;
  baseQty?: number | undefined;
}

async function planBoms(rows: RawRow[], db: DbOrTx): Promise<Plan> {
  const units = await loadUoms(db);
  const codes = [
    ...new Set(
      rows
        .flatMap((r) => [val(r, 'parentCode'), val(r, 'componentCode')])
        .filter((v): v is string => !!v)
        .map((c) => c.toUpperCase()),
    ),
  ];
  const found = codes.length
    ? await db
        .select({
          id: items.id,
          code: items.code,
          name: items.name,
          itemType: items.itemType,
          uom: items.uom,
          status: items.status,
        })
        .from(items)
        .where(inArray(sql`upper(${items.code})`, codes))
    : [];
  const itemByCode = new Map<string, (typeof found)[number]>();
  for (const i of found) {
    const k = i.code.toUpperCase();
    if (!itemByCode.has(k) || i.code === k) itemByCode.set(k, i);
  }

  const out: Plan = { rows: [], ops: [] };
  const groups = new Map<string, BomGroup>();
  const ungrouped: ImportRowReport[] = [];

  for (const r of rows) {
    const issues: ImportIssue[] = [];
    const parentCode = val(r, 'parentCode');
    const componentCode = val(r, 'componentCode');
    const revision = val(r, 'revision') ?? 'A';
    const typeRaw = val(r, 'bomType');
    const bomType = lookupChoice(
      typeRaw,
      Object.keys(BOM_TYPE_LABELS) as BomType[],
      BOM_TYPE_LABELS,
      BOM_TYPE_SYNONYMS,
    );
    const report: ImportRowReport = {
      rowNo: r.rowNo,
      action: 'create',
      key: `${parentCode ?? '?'} rev ${revision}`,
      label: componentCode ?? '',
      issues,
    };
    out.rows.push(report);
    if (!parentCode)
      issues.push({ field: 'parentCode', level: 'error', message: t`모품목코드가 비어 있습니다.` });
    if (bomType === null) {
      issues.push({ field: 'bomType', level: 'error', message: t`알 수 없는 BOM유형입니다: ${typeRaw}` });
    }
    if (revision.length > 10)
      issues.push({ field: 'revision', level: 'error', message: t`리비전은 10자 이내로 입력하세요.` });
    if (!parentCode || bomType === null || revision.length > 10) {
      ungrouped.push(report);
      continue;
    }
    const type = bomType ?? 'manufacturing';
    const gkey = `${parentCode.toUpperCase()}|${type}|${revision}`;
    let g = groups.get(gkey);
    if (!g) {
      g = {
        key: `${parentCode} rev ${revision}${type === 'engineering' ? t` (설계)` : ''}`,
        parentCode,
        bomType: type,
        revision,
        rows: [],
        groupIssues: [],
      };
      groups.set(gkey, g);
    }
    report.key = g.key;

    // Line-level checks.
    const component = componentCode ? itemByCode.get(componentCode.toUpperCase()) : undefined;
    if (!componentCode)
      issues.push({ field: 'componentCode', level: 'error', message: t`구성품코드가 비어 있습니다.` });
    else if (!component)
      issues.push({
        field: 'componentCode',
        level: 'error',
        message: t`등록되지 않은 품목입니다: ${componentCode}`,
      });
    else {
      report.label = `${component.code} ${component.name}`;
      if (component.status !== 'active') {
        issues.push({
          field: 'componentCode',
          level: 'warning',
          message: t`사용 중지된 품목입니다: ${component.code}`,
        });
      }
    }
    const qty = parseNumber(val(r, 'qty'));
    if (qty === undefined) issues.push({ field: 'qty', level: 'error', message: t`소요량이 비어 있습니다.` });
    else if (!(qty > 0) || qty > 1e9)
      issues.push({
        field: 'qty',
        level: 'error',
        message: t`소요량은 0보다 큰 숫자여야 합니다: ${val(r, 'qty')}`,
      });
    const scrap = parseNumber(val(r, 'scrapPct'));
    if (scrap !== undefined && !(scrap >= 0 && scrap <= 100)) {
      issues.push({
        field: 'scrapPct',
        level: 'error',
        message: t`손실률은 0~100 사이 숫자여야 합니다: ${val(r, 'scrapPct')}`,
      });
    }
    const procRaw = val(r, 'procurement');
    const procurement = lookupChoice(
      procRaw,
      Object.keys(PROCUREMENT_LABELS) as ProcurementType[],
      PROCUREMENT_LABELS,
      PROCUREMENT_SYNONYMS,
    );
    if (procurement === null) {
      issues.push({
        field: 'procurement',
        level: 'error',
        message: t`알 수 없는 조달구분입니다: ${procRaw} (구매, 자작, 사급)`,
      });
    }
    const uomRaw = val(r, 'uom');
    const uom = uomRaw ? units.get(uomRaw.toUpperCase()) : undefined;
    if (uomRaw && !uom)
      issues.push({ field: 'uom', level: 'error', message: t`등록되지 않은 단위입니다: ${uomRaw}` });
    if (component && uom && uom !== component.uom) {
      issues.push({
        field: 'uom',
        level: 'warning',
        message: t`구성품 기본 단위(${component.uom})와 다른 단위입니다.`,
      });
    }
    const lineNoRaw = val(r, 'lineNo');
    const lineNo = parseNumber(lineNoRaw);
    if (lineNo !== undefined && !(Number.isInteger(lineNo) && lineNo >= 1 && lineNo <= 99999)) {
      issues.push({
        field: 'lineNo',
        level: 'error',
        message: t`라인번호는 1~99999 정수여야 합니다: ${lineNoRaw}`,
      });
    }
    const position = val(r, 'position');
    const remark = val(r, 'remark');
    if (position && position.length > 200)
      issues.push({ field: 'position', level: 'error', message: t`위치는 200자 이내로 입력하세요.` });
    if (remark && remark.length > 500)
      issues.push({ field: 'remark', level: 'error', message: t`비고는 500자 이내로 입력하세요.` });

    const entry: BomGroup['rows'][number] = { raw: r, report };
    if (!hasError(issues) && component && qty !== undefined) {
      entry.componentId = component.id;
      entry.line = {
        itemCode: component.code,
        qty,
        scrapPct: scrap ?? 0,
        procurement: procurement ?? 'buy',
        ...(lineNo !== undefined ? { lineNo } : {}),
        ...(uom ? { uom } : {}),
        ...(position ? { position } : {}),
        ...(remark ? { remark } : {}),
      };
    }
    g.rows.push(entry);
  }

  // Group-level checks: parent, revision state, base quantity, duplicates, size.
  const parents = [...groups.values()]
    .map((g) => itemByCode.get(g.parentCode.toUpperCase()))
    .filter((p) => !!p);
  const headers = parents.length
    ? await db
        .select({
          id: bomHeaders.id,
          itemId: bomHeaders.itemId,
          bomType: bomHeaders.bomType,
          revision: bomHeaders.revision,
          status: bomHeaders.status,
        })
        .from(bomHeaders)
        .where(inArray(bomHeaders.itemId, [...new Set(parents.map((p) => p.id))]))
    : [];
  const headerOf = (itemId: string, t: BomType, rev: string) =>
    headers.find((h) => h.itemId === itemId && h.bomType === t && h.revision === rev);

  for (const g of groups.values()) {
    const parent = itemByCode.get(g.parentCode.toUpperCase());
    if (!parent)
      g.groupIssues.push({
        field: 'parentCode',
        level: 'error',
        message: t`등록되지 않은 모품목입니다: ${g.parentCode}`,
      });
    else if (!PARENT_TYPES.includes(parent.itemType)) {
      g.groupIssues.push({
        field: 'parentCode',
        level: 'error',
        message: t`${ITEM_TYPE_LABELS[parent.itemType]} 품목(${parent.code})에는 BOM을 만들 수 없습니다.`,
      });
    }
    g.parent = parent;
    const baseQtys = [...new Set(g.rows.map((e) => val(e.raw, 'baseQty')).filter((v): v is string => !!v))];
    if (baseQtys.length > 1) {
      g.groupIssues.push({
        field: 'baseQty',
        level: 'error',
        message: t`같은 BOM 안에서 기준수량이 다릅니다: ${baseQtys.join(', ')}`,
      });
    } else if (baseQtys.length === 1) {
      g.baseQty = parseNumber(baseQtys[0]);
      if (!(g.baseQty !== undefined && g.baseQty > 0 && g.baseQty <= 1e9)) {
        g.groupIssues.push({
          field: 'baseQty',
          level: 'error',
          message: t`기준수량은 0보다 큰 숫자여야 합니다: ${baseQtys[0]}`,
        });
      }
    }
    if (g.rows.length > MAX_BOM_LINES) {
      g.groupIssues.push({
        level: 'error',
        message: t`한 BOM은 ${MAX_BOM_LINES}개 라인까지 등록할 수 있습니다.`,
      });
    }
    const lineNos = new Map<number, number>();
    const comps = new Map<string, number>();
    for (const e of g.rows) {
      if (parent && e.componentId === parent.id) {
        e.report.issues.push({
          field: 'componentCode',
          level: 'error',
          message: t`모품목을 자기 자신의 구성품으로 넣을 수 없습니다.`,
        });
      }
      const n = e.line?.lineNo;
      if (n !== undefined) {
        const first = lineNos.get(n);
        if (first !== undefined)
          e.report.issues.push({
            field: 'lineNo',
            level: 'error',
            message: t`${first}행과 라인번호가 중복됩니다.`,
          });
        else lineNos.set(n, e.raw.rowNo);
      }
      if (e.componentId) {
        const first = comps.get(e.componentId);
        if (first !== undefined) {
          e.report.issues.push({
            field: 'componentCode',
            level: 'warning',
            message: t`${first}행과 같은 구성품이 다시 들어 있습니다.`,
          });
        } else comps.set(e.componentId, e.raw.rowNo);
      }
    }
    if (parent) {
      g.existing = headerOf(parent.id, g.bomType, g.revision);
      if (g.existing && g.existing.status !== 'draft') {
        g.groupIssues.push({
          field: 'revision',
          level: 'error',
          message:
            g.existing.status === 'released'
              ? t`리비전 ${g.revision}은(는) 이미 확정되었습니다. 새 리비전으로 올리세요.`
              : t`리비전 ${g.revision}은(는) 이미 폐기되었습니다. 새 리비전으로 올리세요.`,
        });
      }
    }
  }

  // Cycles among the BOMs in this file (released structures are checked again on commit).
  for (const g of findCycles([...groups.values()])) {
    g.groupIssues.push({
      field: 'componentCode',
      level: 'error',
      message: t`이 파일 안의 BOM끼리 순환 구조를 이룹니다.`,
    });
  }

  for (const g of groups.values()) {
    const parent = g.parent;
    const ok = !hasError(g.groupIssues) && g.rows.every((e) => !hasError(e.report.issues));
    if (!ok || !parent) continue;
    const lines = g.rows.map((e) => e.line!);
    if (g.existing) {
      for (const e of g.rows) e.report.action = 'update';
      g.rows[0]?.report.issues.push({
        level: 'info',
        message: t`작성중인 리비전 ${g.revision}의 구성을 이 ${g.rows.length}개 라인으로 교체합니다.`,
      });
      out.ops.push({
        type: 'bom_replace',
        rows: g.rows.map((e) => e.raw.rowNo),
        bomId: g.existing.id,
        key: g.key,
        input: { lines, ...(g.baseQty !== undefined ? { baseQty: g.baseQty } : {}) },
      });
    } else {
      const input = bomCreateInput.safeParse({
        itemCode: parent.code,
        bomType: g.bomType,
        revision: g.revision,
        ...(g.baseQty !== undefined ? { baseQty: g.baseQty } : {}),
        lines,
      });
      if (input.success)
        out.ops.push({ type: 'bom_create', rows: g.rows.map((e) => e.raw.rowNo), input: input.data });
      else
        g.groupIssues.push({ level: 'error', message: input.error.issues.map((i) => i.message).join(', ') });
    }
  }

  // A BOM is imported whole or not at all: spread group errors to every row of the group.
  for (const g of groups.values()) {
    const errorRows = g.rows.filter((e) => hasError(e.report.issues)).map((e) => e.raw.rowNo);
    const groupError = hasError(g.groupIssues);
    if (!groupError && !errorRows.length) continue;
    for (const e of g.rows) {
      if (groupError) e.report.issues.push(...g.groupIssues);
      else if (!hasError(e.report.issues)) {
        e.report.issues.push({
          level: 'error',
          message: t`같은 BOM의 ${errorRows.join(', ')}행에 오류가 있어 함께 제외됩니다.`,
        });
      }
      e.report.action = 'error';
    }
  }
  for (const r of ungrouped) r.action = 'error';
  return out;
}

/** Groups whose parent reaches itself through other groups of the same BOM type in the file. */
function findCycles(groups: BomGroup[]): Set<BomGroup> {
  const byParent = new Map<string, BomGroup[]>();
  for (const g of groups) {
    if (!g.parent) continue;
    const list = byParent.get(g.parent.id) ?? [];
    list.push(g);
    byParent.set(g.parent.id, list);
  }
  const cyclic = new Set<BomGroup>();
  for (const g of groups) {
    if (!g.parent) continue;
    const seen = new Set<string>();
    const stack = g.rows.map((e) => e.componentId).filter((c): c is string => !!c);
    while (stack.length) {
      const id = stack.pop()!;
      if (id === g.parent.id) {
        cyclic.add(g);
        break;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      for (const h of byParent.get(id) ?? []) {
        if (h.bomType !== g.bomType) continue;
        for (const e of h.rows) if (e.componentId) stack.push(e.componentId);
      }
    }
  }
  return cyclic;
}
