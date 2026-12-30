import { bomHeaders, bomLines, type Db, type DbOrTx, items, uoms } from '@zaidentia/db';
import {
  BOM_STATUS_LABELS,
  BOM_TYPE_LABELS,
  type BomCreateInput,
  type BomEditLinesInput,
  type BomExplodeInput,
  type BomLineInput,
  type BomListInput,
  type BomRefInput,
  type BomReviseInput,
  type BomStatus,
  type BomType,
  ITEM_TYPE_LABELS,
  type ItemType,
  type Page,
  PROCUREMENT_LABELS,
  type ProcurementType,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, ilike, inArray, ne, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { conflict, DomainError, invalidState, isUniqueViolation, notFound } from '../../platform/errors.js';
import type { Actor } from '../actor.js';

/** Item types that may own a BOM (raw material, services and MRO are always leaves). */
export const PARENT_TYPES: ItemType[] = ['finished', 'semi', 'component'];

export interface ItemRef {
  id: string;
  code: string;
  name: string;
  spec: string | null;
  itemType: ItemType;
  itemTypeLabel: string;
  uom: string;
}

export interface BomLineView {
  id: string;
  lineNo: number;
  component: ItemRef;
  qty: number;
  uom: string;
  scrapPct: number;
  procurement: ProcurementType;
  procurementLabel: string;
  position: string | null;
  remark: string | null;
  /** The component has a released BOM of the same type (it can be exploded further). */
  hasBom: boolean;
}

export interface BomHeaderView {
  id: string;
  item: ItemRef;
  bomType: BomType;
  bomTypeLabel: string;
  revision: string;
  status: BomStatus;
  statusLabel: string;
  baseQty: number;
  description: string | null;
  ecoNo: string | null;
  changeReason: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  releasedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BomSummary {
  id: string;
  item: ItemRef;
  bomType: BomType;
  bomTypeLabel: string;
  revision: string;
  status: BomStatus;
  statusLabel: string;
  lineCount: number;
  ecoNo: string | null;
  releasedAt: string | null;
  updatedAt: string;
}

export interface BomDetail {
  header: BomHeaderView;
  lines: BomLineView[];
  revisions: Array<{
    id: string;
    revision: string;
    status: BomStatus;
    statusLabel: string;
    ecoNo: string | null;
    releasedAt: string | null;
    createdAt: string;
  }>;
}

/** The released BOM of a component, for showing it under its line. */
export interface SubBom {
  bomId: string;
  revision: string;
  baseQty: number;
  lines: BomLineView[];
}

export interface ExplodedRow {
  path: string;
  depth: number;
  lineNo: number;
  parentItemId: string;
  component: ItemRef;
  qtyPer: number;
  extendedQty: number;
  uom: string;
  scrapPct: number;
  procurement: ProcurementType;
  procurementLabel: string;
  /** Exploded further (procurement = make and a released BOM exists). */
  expanded: boolean;
  /** A purchased (or consigned) requirement: the rows sourcing cares about. */
  leaf: boolean;
}

export interface Explosion {
  root: BomHeaderView;
  qty: number;
  rows: ExplodedRow[];
  /** Total requirement per purchased component across all levels. */
  materials: Array<{
    component: ItemRef;
    totalQty: number;
    uom: string;
    procurement: ProcurementType;
    occurrences: number;
  }>;
  truncated: boolean;
}

const itemCols = {
  id: items.id,
  code: items.code,
  name: items.name,
  spec: items.spec,
  itemType: items.itemType,
  uom: items.uom,
};

function toItemRef(r: {
  id: string;
  code: string;
  name: string;
  spec: string | null;
  itemType: ItemType;
  uom: string;
}): ItemRef {
  return { ...r, itemTypeLabel: ITEM_TYPE_LABELS[r.itemType] };
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const today = () => new Date().toISOString().slice(0, 10);

export class BomService {
  constructor(private readonly db: Db) {}

  // ---------- lookups ----------

  async resolveItem(
    ref: { itemId?: string | undefined; itemCode?: string | undefined },
    db: DbOrTx = this.db,
  ) {
    const [row] = await db
      .select(itemCols)
      .from(items)
      .where(ref.itemId ? eq(items.id, ref.itemId) : eq(items.code, ref.itemCode ?? ''))
      .limit(1);
    if (!row) throw notFound(t`품목`, ref.itemId ?? ref.itemCode ?? '');
    return toItemRef(row);
  }

  /** Finds a BOM revision: explicit ID, else the given revision, else released, else latest draft. */
  async resolveHeader(ref: BomRefInput | BomExplodeInput, db: DbOrTx = this.db) {
    if (ref.bomId) {
      const [h] = await db.select().from(bomHeaders).where(eq(bomHeaders.id, ref.bomId)).limit(1);
      if (!h) throw notFound('BOM', ref.bomId);
      return h;
    }
    const item = await this.resolveItem(ref, db);
    const revision = 'revision' in ref ? ref.revision : undefined;
    const rows = await db
      .select()
      .from(bomHeaders)
      .where(
        and(
          eq(bomHeaders.itemId, item.id),
          eq(bomHeaders.bomType, ref.bomType),
          ...(revision ? [eq(bomHeaders.revision, revision)] : []),
        ),
      )
      .orderBy(desc(bomHeaders.createdAt));
    const pick =
      rows.find((r) => r.status === 'released') ?? rows.find((r) => r.status === 'draft') ?? rows[0];
    if (!pick) {
      throw new DomainError(
        'NOT_FOUND',
        revision
          ? t`${item.code} ${item.name}의 ${BOM_TYPE_LABELS[ref.bomType]} (리비전 ${revision})가 없습니다.`
          : t`${item.code} ${item.name}의 ${BOM_TYPE_LABELS[ref.bomType]}가 없습니다.`,
      );
    }
    return pick;
  }

  private async headerView(h: typeof bomHeaders.$inferSelect, db: DbOrTx): Promise<BomHeaderView> {
    const item = await this.resolveItem({ itemId: h.itemId }, db);
    return {
      id: h.id,
      item,
      bomType: h.bomType,
      bomTypeLabel: BOM_TYPE_LABELS[h.bomType],
      revision: h.revision,
      status: h.status,
      statusLabel: BOM_STATUS_LABELS[h.status],
      baseQty: h.baseQty,
      description: h.description,
      ecoNo: h.ecoNo,
      changeReason: h.changeReason,
      effectiveFrom: h.effectiveFrom,
      effectiveTo: h.effectiveTo,
      releasedAt: iso(h.releasedAt),
      createdAt: h.createdAt.toISOString(),
      updatedAt: h.updatedAt.toISOString(),
    };
  }

  /** BOM revisions, one row each: current ones (released and draft) unless statuses say otherwise. */
  async list(input: BomListInput): Promise<Page<BomSummary>> {
    const filters: SQL[] = [
      inArray(bomHeaders.status, input.statuses?.length ? input.statuses : ['released', 'draft']),
    ];
    if (input.bomType) filters.push(eq(bomHeaders.bomType, input.bomType));
    if (input.q) {
      const like = `%${input.q}%`;
      filters.push(or(ilike(items.code, like), ilike(items.name, like))!);
    }
    const where = and(...filters);
    const [{ total }] = (await this.db
      .select({ total: count() })
      .from(bomHeaders)
      .innerJoin(items, eq(items.id, bomHeaders.itemId))
      .where(where)) as [{ total: number }];
    const rows = await this.db
      .select({
        h: bomHeaders,
        item: itemCols,
        lineCount: sql<number>`(select count(*)::int from ${bomLines} l where l.bom_id = ${bomHeaders.id})`,
      })
      .from(bomHeaders)
      .innerJoin(items, eq(items.id, bomHeaders.itemId))
      .where(where)
      .orderBy(asc(items.code), asc(bomHeaders.bomType), desc(bomHeaders.createdAt), asc(bomHeaders.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: rows.map(({ h, item, lineCount }) => ({
        id: h.id,
        item: toItemRef(item),
        bomType: h.bomType,
        bomTypeLabel: BOM_TYPE_LABELS[h.bomType],
        revision: h.revision,
        status: h.status,
        statusLabel: BOM_STATUS_LABELS[h.status],
        lineCount: Number(lineCount),
        ecoNo: h.ecoNo,
        releasedAt: iso(h.releasedAt),
        updatedAt: h.updatedAt.toISOString(),
      })),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(total),
    };
  }

  async get(ref: BomRefInput, db: DbOrTx = this.db): Promise<BomDetail> {
    const h = await this.resolveHeader(ref, db);
    return this.detail(h.id, db);
  }

  async detail(bomId: string, db: DbOrTx = this.db): Promise<BomDetail> {
    const [h] = await db.select().from(bomHeaders).where(eq(bomHeaders.id, bomId)).limit(1);
    if (!h) throw notFound('BOM', bomId);
    const header = await this.headerView(h, db);
    const lines = (await this.linesOf([h.id], h.bomType, db)).get(h.id) ?? [];
    const revisions = await db
      .select()
      .from(bomHeaders)
      .where(and(eq(bomHeaders.itemId, h.itemId), eq(bomHeaders.bomType, h.bomType)))
      .orderBy(desc(bomHeaders.createdAt));
    return {
      header,
      lines,
      revisions: revisions.map((r) => ({
        id: r.id,
        revision: r.revision,
        status: r.status,
        statusLabel: BOM_STATUS_LABELS[r.status],
        ecoNo: r.ecoNo,
        releasedAt: iso(r.releasedAt),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /** Lines of several BOMs of one type, in line order. */
  private async linesOf(
    bomIds: string[],
    bomType: BomType,
    db: DbOrTx = this.db,
  ): Promise<Map<string, BomLineView[]>> {
    const rows = await db
      .select({
        line: bomLines,
        component: itemCols,
        hasBom: sql<boolean>`exists (select 1 from ${bomHeaders} c where c.item_id = ${bomLines.componentItemId} and c.bom_type = ${bomType} and c.status = 'released')`,
      })
      .from(bomLines)
      .innerJoin(items, eq(items.id, bomLines.componentItemId))
      .where(inArray(bomLines.bomId, bomIds))
      .orderBy(asc(bomLines.lineNo));
    const out = new Map<string, BomLineView[]>();
    for (const { line, component, hasBom } of rows) {
      const list = out.get(line.bomId) ?? [];
      out.set(line.bomId, list);
      list.push({
        id: line.id,
        lineNo: line.lineNo,
        component: toItemRef(component),
        qty: line.qty,
        uom: line.uom,
        scrapPct: line.scrapPct,
        procurement: line.procurement,
        procurementLabel: PROCUREMENT_LABELS[line.procurement],
        position: line.position,
        remark: line.remark,
        hasBom,
      });
    }
    return out;
  }

  /**
   * The released BOMs below a BOM at every level, keyed by component item, so the view opens a
   * line in place without another request. One entry per item however often it is used. Stops
   * after the level that passes `maxLines`; the view asks for anything missing when it is opened.
   */
  async subBoms(bom: BomDetail, maxLines = 3000): Promise<Record<string, SubBom>> {
    const { bomType } = bom.header;
    const out: Record<string, SubBom> = {};
    let total = 0;
    let level = bom.lines;
    while (total < maxLines) {
      const itemIds = [
        ...new Set(level.filter((l) => l.hasBom && !out[l.component.id]).map((l) => l.component.id)),
      ];
      if (!itemIds.length) break;
      const headers = await this.db
        .select()
        .from(bomHeaders)
        .where(
          and(
            inArray(bomHeaders.itemId, itemIds),
            eq(bomHeaders.bomType, bomType),
            eq(bomHeaders.status, 'released'),
          ),
        );
      if (!headers.length) break;
      const lines = await this.linesOf(
        headers.map((h) => h.id),
        bomType,
      );
      level = [];
      for (const h of headers) {
        const own = lines.get(h.id) ?? [];
        out[h.itemId] = { bomId: h.id, revision: h.revision, baseQty: h.baseQty, lines: own };
        level.push(...own);
        total += own.length;
      }
    }
    return out;
  }

  // ---------- authoring ----------

  async create(input: BomCreateInput, actor: Actor): Promise<BomDetail> {
    try {
      return await this.db.transaction(async (tx) => {
        const parent = await this.resolveItem(input, tx);
        if (!PARENT_TYPES.includes(parent.itemType)) {
          throw new DomainError(
            'VALIDATION',
            t`${parent.itemTypeLabel} 품목(${parent.code})에는 BOM을 만들 수 없습니다. 완제품·반제품·부품만 가능합니다.`,
          );
        }
        const [h] = await tx
          .insert(bomHeaders)
          .values({
            itemId: parent.id,
            bomType: input.bomType,
            revision: input.revision,
            baseQty: input.baseQty,
            description: input.description,
            createdBy: actor.userId,
          })
          .returning();
        const lines = await this.prepareLines(tx, parent.id, input.lines, []);
        await tx.insert(bomLines).values(lines.map((l) => ({ ...l, bomId: h!.id })));
        await this.assertNoCycle(
          tx,
          parent.id,
          input.bomType,
          lines.map((l) => l.componentItemId),
        );
        await appendAudit(tx, {
          ...actor.audit,
          action: 'bom.create',
          entityType: 'bom',
          entityId: h!.id,
          summary: t`BOM 작성: ${parent.code} ${parent.name} 리비전 ${input.revision} (${lines.length}개 라인)`,
          data: { itemId: parent.id, bomType: input.bomType, revision: input.revision },
        });
        return this.detail(h!.id, tx);
      });
    } catch (err) {
      if (isUniqueViolation(err, 'bom_headers_item_type_rev_uq'))
        throw conflict(
          t`이미 같은 리비전(${input.revision})의 BOM이 있습니다. 새 리비전은 bom_revise로 만드세요.`,
        );
      throw err;
    }
  }

  /** Resolves components, assigns line numbers and validates units. */
  private async prepareLines(
    tx: DbOrTx,
    parentItemId: string,
    input: BomLineInput[],
    existingLineNos: number[],
  ) {
    const used = new Set(existingLineNos);
    let next = Math.max(0, ...existingLineNos);
    const out: Array<
      Omit<typeof bomLines.$inferInsert, 'bomId'> & { componentItemId: string; lineNo: number }
    > = [];
    for (const l of input) {
      const component = await this.resolveItem(l, tx);
      if (component.id === parentItemId) {
        throw new DomainError(
          'VALIDATION',
          t`모품목(${component.code})을 자기 자신의 구성품으로 넣을 수 없습니다.`,
        );
      }
      const lineNo = l.lineNo ?? Math.ceil((next + 1) / 10) * 10;
      if (used.has(lineNo)) throw new DomainError('VALIDATION', t`라인 번호 ${lineNo}가 중복됩니다.`);
      used.add(lineNo);
      next = Math.max(next, lineNo);
      const uom = l.uom ?? component.uom;
      const [u] = await tx.select({ code: uoms.code }).from(uoms).where(eq(uoms.code, uom)).limit(1);
      if (!u) throw new DomainError('VALIDATION', t`등록되지 않은 단위입니다: ${uom}`);
      out.push({
        lineNo,
        componentItemId: component.id,
        qty: l.qty,
        uom,
        scrapPct: l.scrapPct,
        procurement: l.procurement,
        position: l.position,
        remark: l.remark,
      });
    }
    return out;
  }

  /**
   * Rejects a structure in which the parent appears below one of the given components,
   * following released BOMs of the same type (the graph explosion uses).
   */
  private async assertNoCycle(tx: DbOrTx, parentItemId: string, bomType: BomType, componentIds: string[]) {
    if (!componentIds.length) return;
    const rows = await tx.execute<{ item_id: string }>(sql`
      with recursive down(item_id, depth) as (
        select unnest(array[${sql.join(
          componentIds.map((id) => sql`${id}`),
          sql`, `,
        )}]::uuid[]), 0
        union
        select l.component_item_id, d.depth + 1
        from down d
        join ${bomHeaders} h on h.item_id = d.item_id and h.bom_type = ${bomType} and h.status = 'released'
        join ${bomLines} l on l.bom_id = h.id
        where d.depth < 50
      )
      select item_id from down where item_id = ${parentItemId} limit 1`);
    if (rows.length) {
      const parent = await this.resolveItem({ itemId: parentItemId }, tx);
      throw new DomainError(
        'VALIDATION',
        t`순환 구조입니다: ${parent.code}이(가) 구성품의 하위 BOM에 이미 포함되어 있습니다.`,
      );
    }
  }

  private async lockDraft(tx: DbOrTx, bomId: string) {
    const [h] = await tx.select().from(bomHeaders).where(eq(bomHeaders.id, bomId)).for('update').limit(1);
    if (!h) throw notFound('BOM', bomId);
    if (h.status !== 'draft') {
      throw invalidState(
        t`${BOM_STATUS_LABELS[h.status]} 상태의 BOM은 수정할 수 없습니다. bom_revise로 새 리비전을 만드세요.`,
        { status: h.status },
      );
    }
    return h;
  }

  async editLines(input: BomEditLinesInput, actor: Actor): Promise<BomDetail> {
    return this.db.transaction(async (tx) => {
      const h = await this.lockDraft(tx, input.bomId);
      const current = await tx.select().from(bomLines).where(eq(bomLines.bomId, h.id));
      const byNo = new Map(current.map((l) => [l.lineNo, l]));
      const added: string[] = [];
      const summary: string[] = [];
      for (const e of input.edits) {
        if (e.op === 'add') {
          const [line] = await this.prepareLines(tx, h.itemId, [e.line], [...byNo.keys()]);
          const [row] = await tx
            .insert(bomLines)
            .values({ ...line!, bomId: h.id })
            .returning();
          byNo.set(row!.lineNo, row!);
          added.push(row!.componentItemId);
          summary.push(`+${row!.lineNo}`);
        } else {
          const line = byNo.get(e.lineNo);
          if (!line) throw new DomainError('VALIDATION', t`라인 ${e.lineNo}이(가) 없습니다.`);
          if (e.op === 'remove') {
            await tx.delete(bomLines).where(eq(bomLines.id, line.id));
            byNo.delete(e.lineNo);
            summary.push(`-${e.lineNo}`);
          } else {
            const { op: _op, lineNo: _no, ...changes } = e;
            const set = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
            if (Object.keys(set).length) await tx.update(bomLines).set(set).where(eq(bomLines.id, line.id));
            summary.push(`~${e.lineNo}`);
          }
        }
      }
      if (byNo.size === 0) throw new DomainError('VALIDATION', t`BOM에는 최소 1개 라인이 있어야 합니다.`);
      await this.assertNoCycle(tx, h.itemId, h.bomType, added);
      await tx.update(bomHeaders).set({ updatedAt: new Date() }).where(eq(bomHeaders.id, h.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'bom.edit',
        entityType: 'bom',
        entityId: h.id,
        summary: t`BOM 라인 수정 (리비전 ${h.revision}): ${summary.join(' ')}`,
        data: { edits: input.edits },
      });
      return this.detail(h.id, tx);
    });
  }

  /**
   * Replaces every line of a draft (bulk import of a corrected sheet). Header fields other than
   * the base quantity and description stay as they are.
   */
  async replaceDraftLines(
    bomId: string,
    input: { lines: BomLineInput[]; baseQty?: number; description?: string },
    actor: Actor,
  ): Promise<BomDetail> {
    if (!input.lines.length) throw new DomainError('VALIDATION', t`BOM에는 최소 1개 라인이 있어야 합니다.`);
    return this.db.transaction(async (tx) => {
      const h = await this.lockDraft(tx, bomId);
      await tx.delete(bomLines).where(eq(bomLines.bomId, h.id));
      const lines = await this.prepareLines(tx, h.itemId, input.lines, []);
      await tx.insert(bomLines).values(lines.map((l) => ({ ...l, bomId: h.id })));
      await this.assertNoCycle(
        tx,
        h.itemId,
        h.bomType,
        lines.map((l) => l.componentItemId),
      );
      await tx
        .update(bomHeaders)
        .set({
          updatedAt: new Date(),
          ...(input.baseQty !== undefined ? { baseQty: input.baseQty } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        })
        .where(eq(bomHeaders.id, h.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'bom.replace_lines',
        entityType: 'bom',
        entityId: h.id,
        summary: t`BOM 구성 교체 (리비전 ${h.revision}): ${lines.length}개 라인`,
        data: { lines: lines.length },
      });
      return this.detail(h.id, tx);
    });
  }

  async revise(input: BomReviseInput, actor: Actor): Promise<BomDetail> {
    try {
      return await this.db.transaction(async (tx) => {
        const [src] = await tx.select().from(bomHeaders).where(eq(bomHeaders.id, input.fromBomId)).limit(1);
        if (!src) throw notFound('BOM', input.fromBomId);
        const [openDraft] = await tx
          .select({ revision: bomHeaders.revision })
          .from(bomHeaders)
          .where(
            and(
              eq(bomHeaders.itemId, src.itemId),
              eq(bomHeaders.bomType, src.bomType),
              eq(bomHeaders.status, 'draft'),
            ),
          )
          .limit(1);
        if (openDraft) {
          throw invalidState(
            t`작성중인 리비전(${openDraft.revision})이 이미 있습니다. 그 리비전을 수정하거나 확정한 뒤 새로 만드세요.`,
          );
        }
        const [h] = await tx
          .insert(bomHeaders)
          .values({
            itemId: src.itemId,
            bomType: src.bomType,
            revision: input.revision,
            baseQty: src.baseQty,
            description: src.description,
            ecoNo: input.ecoNo,
            changeReason: input.changeReason,
            createdBy: actor.userId,
          })
          .returning();
        const lines = await tx.select().from(bomLines).where(eq(bomLines.bomId, src.id));
        if (lines.length) {
          await tx.insert(bomLines).values(
            lines.map(({ id: _id, bomId: _b, createdAt: _c, updatedAt: _u, ...l }) => ({
              ...l,
              bomId: h!.id,
            })),
          );
        }
        await appendAudit(tx, {
          ...actor.audit,
          action: 'bom.revise',
          entityType: 'bom',
          entityId: h!.id,
          summary: t`BOM 리비전 생성: ${src.revision} → ${input.revision}${input.ecoNo ? ` (ECO ${input.ecoNo})` : ''}`,
          data: { ...input, fromRevision: src.revision },
        });
        return this.detail(h!.id, tx);
      });
    } catch (err) {
      if (isUniqueViolation(err, 'bom_headers_item_type_rev_uq'))
        throw conflict(t`리비전 ${input.revision}이(가) 이미 있습니다.`);
      throw err;
    }
  }

  /** Releases a draft; the previously released revision becomes obsolete the same day. */
  async release(bomId: string, reason: string, actor: Actor): Promise<BomDetail> {
    return this.db.transaction(async (tx) => {
      const h = await this.lockDraft(tx, bomId);
      // Serialize releases of the same item/type.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`bom:${h.itemId}:${h.bomType}`}))`);
      const lines = await tx.select().from(bomLines).where(eq(bomLines.bomId, h.id));
      if (!lines.length) throw invalidState(t`라인이 없는 BOM은 확정할 수 없습니다.`);
      await this.assertNoCycle(
        tx,
        h.itemId,
        h.bomType,
        lines.map((l) => l.componentItemId),
      );
      const day = today();
      const previous = await tx
        .update(bomHeaders)
        .set({ status: 'obsolete', effectiveTo: day })
        .where(
          and(
            eq(bomHeaders.itemId, h.itemId),
            eq(bomHeaders.bomType, h.bomType),
            eq(bomHeaders.status, 'released'),
            ne(bomHeaders.id, h.id),
          ),
        )
        .returning({ revision: bomHeaders.revision });
      await tx
        .update(bomHeaders)
        .set({
          status: 'released',
          releasedAt: new Date(),
          releasedBy: actor.userId,
          effectiveFrom: day,
          effectiveTo: null,
        })
        .where(eq(bomHeaders.id, h.id));
      const item = await this.resolveItem({ itemId: h.itemId }, tx);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'bom.release',
        entityType: 'bom',
        entityId: h.id,
        summary: t`BOM 확정: ${item.code} 리비전 ${h.revision}${previous.length ? t` (이전 ${previous.map((p) => p.revision).join(',')} 폐기)` : ''}`,
        data: { reason, obsoleted: previous.map((p) => p.revision) },
      });
      return this.detail(h.id, tx);
    });
  }

  async discardDraft(bomId: string, actor: Actor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const h = await this.lockDraft(tx, bomId);
      await tx.delete(bomHeaders).where(eq(bomHeaders.id, h.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'bom.discard',
        entityType: 'bom',
        entityId: h.id,
        summary: t`작성중 BOM 삭제: 리비전 ${h.revision}`,
      });
    });
  }

  // ---------- analysis ----------

  /** Multi-level explosion along released BOMs; only in-house (make) lines are exploded further. */
  async explode(input: BomExplodeInput): Promise<Explosion> {
    const h = await this.resolveHeader(input);
    const root = await this.headerView(h, this.db);
    const limit = 5000;
    const rows = await this.db.execute<{
      sort_key: string;
      depth: number;
      line_no: number;
      parent_item_id: string;
      component_item_id: string;
      qty_per: number;
      ext_qty: number;
      uom: string;
      scrap_pct: number;
      procurement: ProcurementType;
      expanded: boolean;
    }>(sql`
      with recursive tree as (
        select lpad(l.line_no::text, 5, '0') as sort_key, 1 as depth, l.line_no, h.item_id as parent_item_id,
               l.component_item_id, l.qty::float8 as qty_per,
               (${input.qty}::float8 * l.qty::float8 / h.base_qty::float8 * (1 + l.scrap_pct::float8 / 100)) as ext_qty,
               l.uom, l.scrap_pct::float8 as scrap_pct, l.procurement,
               array[h.item_id, l.component_item_id] as path
        from ${bomLines} l join ${bomHeaders} h on h.id = l.bom_id
        where h.id = ${h.id}
        union all
        select t.sort_key || '.' || lpad(l.line_no::text, 5, '0'), t.depth + 1, l.line_no, h.item_id,
               l.component_item_id, l.qty::float8,
               t.ext_qty * l.qty::float8 / h.base_qty::float8 * (1 + l.scrap_pct::float8 / 100),
               l.uom, l.scrap_pct::float8, l.procurement, t.path || l.component_item_id
        from tree t
        join ${bomHeaders} h on h.item_id = t.component_item_id and h.bom_type = ${h.bomType} and h.status = 'released'
        join ${bomLines} l on l.bom_id = h.id
        where t.procurement = 'make' and t.depth < ${input.maxDepth}
          and not (l.component_item_id = any(t.path))
      )
      select t.sort_key, t.depth, t.line_no, t.parent_item_id, t.component_item_id, t.qty_per, t.ext_qty,
             t.uom, t.scrap_pct, t.procurement,
             (t.procurement = 'make' and t.depth < ${input.maxDepth} and exists (
               select 1 from ${bomHeaders} c where c.item_id = t.component_item_id
                 and c.bom_type = ${h.bomType} and c.status = 'released')) as expanded
      from tree t order by t.sort_key limit ${limit + 1}`);
    const truncated = rows.length > limit;
    const list = rows.slice(0, limit);
    const ids = [...new Set(list.map((r) => r.component_item_id))];
    const itemRows = ids.length
      ? await this.db.select(itemCols).from(items).where(inArray(items.id, ids))
      : [];
    const byId = new Map(itemRows.map((r) => [r.id, toItemRef(r)]));
    const exploded: ExplodedRow[] = list.map((r) => ({
      path: r.sort_key,
      depth: r.depth,
      lineNo: r.line_no,
      parentItemId: r.parent_item_id,
      component: byId.get(r.component_item_id)!,
      qtyPer: Number(r.qty_per),
      extendedQty: round(Number(r.ext_qty)),
      uom: r.uom,
      scrapPct: Number(r.scrap_pct),
      procurement: r.procurement,
      procurementLabel: PROCUREMENT_LABELS[r.procurement],
      expanded: r.expanded,
      leaf: !r.expanded && r.procurement !== 'make',
    }));
    const totals = new Map<string, Explosion['materials'][number]>();
    for (const r of exploded) {
      if (!r.leaf) continue;
      const key = `${r.component.id}|${r.uom}`;
      const t = totals.get(key);
      if (t) {
        t.totalQty = round(t.totalQty + r.extendedQty);
        t.occurrences += 1;
      } else {
        totals.set(key, {
          component: r.component,
          totalQty: r.extendedQty,
          uom: r.uom,
          procurement: r.procurement,
          occurrences: 1,
        });
      }
    }
    return {
      root,
      qty: input.qty,
      rows: exploded,
      materials: [...totals.values()].sort((a, b) => a.component.code.localeCompare(b.component.code)),
      truncated,
    };
  }

  /**
   * Where-used: direct parents in every non-obsolete revision, plus higher levels through
   * released BOMs.
   */
  async whereUsed(ref: { itemId?: string | undefined; itemCode?: string | undefined }, maxDepth = 10) {
    const item = await this.resolveItem(ref);
    const rows = await this.db.execute<{
      depth: number;
      parent_item_id: string;
      bom_id: string;
      revision: string;
      status: BomStatus;
      bom_type: BomType;
      line_no: number;
      qty: number;
      uom: string;
      child_item_id: string;
    }>(sql`
      with recursive up as (
        select 1 as depth, h.item_id as parent_item_id, h.id as bom_id, h.revision, h.status, h.bom_type,
               l.line_no, l.qty::float8 as qty, l.uom, l.component_item_id as child_item_id,
               array[l.component_item_id, h.item_id] as path
        from ${bomLines} l join ${bomHeaders} h on h.id = l.bom_id
        where l.component_item_id = ${item.id} and h.status <> 'obsolete'
        union all
        select u.depth + 1, h.item_id, h.id, h.revision, h.status, h.bom_type, l.line_no, l.qty::float8, l.uom,
               l.component_item_id, u.path || h.item_id
        from up u
        join ${bomLines} l on l.component_item_id = u.parent_item_id
        join ${bomHeaders} h on h.id = l.bom_id and h.status = 'released' and h.bom_type = u.bom_type
        where u.status = 'released' and u.depth < ${maxDepth} and not (h.item_id = any(u.path))
      )
      select depth, parent_item_id, bom_id, revision, status, bom_type, line_no, qty, uom, child_item_id
      from up order by depth, revision limit 2000`);
    const ids = [...new Set(rows.flatMap((r) => [r.parent_item_id, r.child_item_id]))];
    const itemRows = ids.length
      ? await this.db.select(itemCols).from(items).where(inArray(items.id, ids))
      : [];
    const byId = new Map(itemRows.map((r) => [r.id, toItemRef(r)]));
    return {
      item,
      usages: rows.map((r) => ({
        depth: r.depth,
        parent: byId.get(r.parent_item_id)!,
        child: byId.get(r.child_item_id)!,
        bomId: r.bom_id,
        revision: r.revision,
        status: r.status,
        statusLabel: BOM_STATUS_LABELS[r.status],
        bomType: r.bom_type,
        lineNo: r.line_no,
        qty: Number(r.qty),
        uom: r.uom,
      })),
    };
  }

  /** Line differences between two revisions, keyed by component. */
  async compare(fromBomId: string, toBomId: string) {
    const [a, b] = await Promise.all([this.detail(fromBomId), this.detail(toBomId)]);
    if (a.header.item.id !== b.header.item.id) {
      throw new DomainError('VALIDATION', t`같은 모품목의 리비전끼리만 비교할 수 있습니다.`);
    }
    const key = (l: BomLineView) => `${l.component.id}|${l.position ?? ''}`;
    const before = new Map(a.lines.map((l) => [key(l), l]));
    const after = new Map(b.lines.map((l) => [key(l), l]));
    const added = b.lines.filter((l) => !before.has(key(l)));
    const removed = a.lines.filter((l) => !after.has(key(l)));
    const changed = b.lines
      .filter((l) => before.has(key(l)))
      .map((l) => {
        const o = before.get(key(l))!;
        const fields = (['qty', 'uom', 'scrapPct', 'procurement', 'lineNo'] as const).filter(
          (f) => o[f] !== l[f],
        );
        return fields.length
          ? {
              component: l.component,
              fields,
              before: Object.fromEntries(fields.map((f) => [f, o[f]])),
              after: Object.fromEntries(fields.map((f) => [f, l[f]])),
            }
          : null;
      })
      .filter((x) => x !== null);
    return {
      item: a.header.item,
      from: { id: a.header.id, revision: a.header.revision, status: a.header.statusLabel },
      to: { id: b.header.id, revision: b.header.revision, status: b.header.statusLabel },
      added,
      removed,
      changed,
      unchanged: b.lines.length - added.length - changed.length,
    };
  }
}

function round(n: number) {
  return Math.round(n * 1e6) / 1e6;
}
