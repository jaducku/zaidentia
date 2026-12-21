import {
  avlEntries,
  correctiveActions,
  type Db,
  type DbOrTx,
  files,
  goodsReceiptLines,
  goodsReceipts,
  type InspectionCharacteristic,
  type InspectionResult,
  inspectionLots,
  inspectionPlans,
  items,
  ncrAttachments,
  ncrs,
  poLines,
  ppapElements,
  ppapFiles,
  ppapReviews,
  ppapSubmissions,
  purchaseOrders,
  type SamplingPlan,
  suppliers,
  users,
} from '@zaidentia/db';
import {
  AVL_STATUS_LABELS,
  CAR_SEVERITY_LABELS,
  CAR_STATUS_LABELS,
  type CarSeverity,
  INSPECTION_LOT_STATUS_LABELS,
  INSPECTION_MODE_LABELS,
  type InspectionListInput,
  type InspectionPlanListInput,
  type InspectionPlanSaveInput,
  type InspectionRecordInput,
  NCR_DEFECT_TYPE_LABELS,
  NCR_DISPOSITION_LABELS,
  NCR_SOURCE_LABELS,
  NCR_STATUS_LABELS,
  type NcrCreateInput,
  type NcrDefectType,
  type NcrDisposition,
  type NcrDispositionInput,
  type NcrIssueInput,
  type NcrListInput,
  type NcrUpdateInput,
  type Page,
  PPAP_DEFAULT_DAYS,
  PPAP_ELEMENT_STATUS_LABELS,
  PPAP_ELEMENTS,
  PPAP_INTERIM_REMINDER_DAYS,
  PPAP_LEVEL_ELEMENTS,
  PPAP_LEVEL_LABELS,
  PPAP_PORTAL_STATUS_LABELS,
  PPAP_REASON_LABELS,
  PPAP_REMINDER_DAYS,
  PPAP_STATUS_LABELS,
  type PpapCreateInput,
  type PpapListInput,
  type PpapReviewInput,
  type PpapStatus,
  type PpapUpdateInput,
} from '@zaidentia/shared';
import { intlLocale, localized, t, tr } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { DOCUMENT_TYPES, type FileStore } from '../../platform/files.js';
import { type MailText, queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import { koDate } from '../contracts/render.js';
import type { CarService } from '../evaluation/car.service.js';
import { qualifyItemSource } from '../masterdata/avl.service.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';
import type { PoService, ReceiptInspection } from '../procurement/po.service.js';
import { aqlPlan, fixedPlan, fullPlan } from './sampling.js';

type PlanRow = typeof inspectionPlans.$inferSelect;
type LotRow = typeof inspectionLots.$inferSelect;
type NcrRow = typeof ncrs.$inferSelect;
type PpapRow = typeof ppapSubmissions.$inferSelect;
type Ref = { id: string; code: string; name: string };

const PPAP_OPEN: PpapStatus[] = ['requested', 'submitted', 'interim'];
const ATTACHMENT_TYPES = [
  ...DOCUMENT_TYPES,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;
/** Generic result key used when an inspection plan lists no characteristics. */
const GENERAL_KEY = 'GENERAL';

export interface InspectionPlanView {
  id: string;
  item: Ref & { uom: string };
  supplier: Ref | null;
  mode: PlanRow['mode'];
  modeLabel: string;
  aql: number | null;
  sampleSize: number | null;
  acceptNo: number | null;
  characteristics: InspectionCharacteristic[];
  note: string | null;
  active: boolean;
  revision: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface LotSummary {
  id: string;
  code: string;
  status: LotRow['status'];
  statusLabel: string;
  supplier: Ref;
  item: Ref & { uom: string };
  po: { id: string; code: string; lineNo: number };
  receiptCode: string;
  lotNo: string | null;
  lotQty: number;
  receivedOn: string;
  sampling: SamplingPlan;
  defects: number | null;
  inspectedAt: string | null;
  inspectedBy: string | null;
  /** Days since receipt while pending. */
  waitingDays: number | null;
  ncr: { id: string; code: string; status: NcrRow['status']; disposition: NcrDisposition | null } | null;
}

export interface LotDetail extends LotSummary {
  characteristics: InspectionCharacteristic[];
  results: InspectionResult[];
  note: string | null;
  plan: { id: string; revision: number | null; supplierSpecific: boolean } | null;
  can: { record: boolean };
}

export interface NcrSummary {
  id: string;
  code: string;
  source: NcrRow['source'];
  sourceLabel: string;
  status: NcrRow['status'];
  statusLabel: string;
  title: string;
  supplier: Ref;
  item: (Ref & { uom: string }) | null;
  severity: CarSeverity;
  severityLabel: string;
  defectType: NcrDefectType;
  defectTypeLabel: string;
  affectedQty: number | null;
  defectQty: number | null;
  disposition: NcrDisposition | null;
  dispositionLabel: string | null;
  owner: string | null;
  createdAt: string;
  issuedAt: string | null;
  ack: { at: string; by: string | null; comment: string | null; disputed: boolean } | null;
  car: { id: string; code: string; status: string; statusLabel: string } | null;
}

export interface NcrAttachmentView {
  id: string;
  fileId: string;
  name: string;
  size: number;
  contentType: string;
  createdAt: string;
}

export interface NcrDetail extends NcrSummary {
  description: string;
  lotNo: string | null;
  po: { id: string; code: string } | null;
  lot: {
    id: string;
    code: string;
    lotQty: number;
    sampling: SamplingPlan;
    defects: number | null;
    characteristics: InspectionCharacteristic[];
    results: InspectionResult[];
  } | null;
  rejectedQty: number | null;
  dispositionNote: string | null;
  dispositionedAt: string | null;
  dispositionedBy: string | null;
  claimAmount: number | null;
  claimCurrency: string | null;
  claimNote: string | null;
  attachments: NcrAttachmentView[];
  closedAt: string | null;
  closeComment: string | null;
  cancelReason: string | null;
  can: { edit: boolean; dispose: boolean; issue: boolean; close: boolean; cancel: boolean; attach: boolean };
}

export interface PpapFileView {
  id: string;
  fileId: string;
  name: string;
  size: number;
  round: number;
  createdAt: string;
}

export interface PpapElementView {
  element: number;
  name: string;
  physical: boolean;
  status: 'pending' | 'submitted' | 'accepted' | 'rejected';
  statusLabel: string;
  note: string | null;
  comment: string | null;
  submittedAt: string | null;
  files: PpapFileView[];
}

export interface PpapSummary {
  id: string;
  code: string;
  supplier: Ref;
  item: Ref;
  level: number;
  levelLabel: string;
  reason: PpapRow['reason'];
  reasonLabel: string;
  status: PpapStatus;
  statusLabel: string;
  round: number;
  dueDate: string | null;
  overdueDays: number | null;
  interimUntil: string | null;
  progress: { submitted: number; accepted: number; total: number };
  owner: string | null;
  requestedAt: string | null;
  submittedAt: string | null;
}

export interface PpapDetail extends PpapSummary {
  drawingRevision: string | null;
  requestNote: string | null;
  submitNote: string | null;
  decisionComment: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  cancelReason: string | null;
  elements: PpapElementView[];
  reviews: Array<{
    round: number;
    decision: 'approved' | 'interim' | 'rejected';
    decisionLabel: string;
    comment: string | null;
    elements: Array<{ element: number; status: 'accepted' | 'rejected'; comment: string | null }>;
    interimUntil: string | null;
    decidedBy: string | null;
    createdAt: string;
  }>;
  avl: { status: string; statusLabel: string; validTo: string | null } | null;
  can: { edit: boolean; request: boolean; review: boolean; cancel: boolean };
}

const DECISION_LABELS = localized({ approved: '승인', interim: '임시 승인', rejected: '반려' });

/**
 * Supplier quality (ADR-0015): incoming inspection with ISO 2859-1 sampling on goods receipts,
 * nonconformance reports with disposition and 8D requests, and PPAP part approval.
 */
export class QualityService {
  constructor(
    private readonly db: Db,
    private readonly store: FileStore,
    private readonly cars: CarService,
    private readonly orders: PoService,
    private readonly opts: { portalUrl: string; companyName: string },
  ) {
    orders.quality = {
      afterReceipt: (tx, receipt, actor) => this.openLots(tx, receipt, actor),
      holdsClose: (db, poId) => this.holdsClose(db, poId),
      receiptInspections: (db, ids) => this.receiptInspections(db, ids),
    };
  }

  // ================================================================ inspection plans

  async listPlans(input: InspectionPlanListInput, actor: Actor): Promise<Page<InspectionPlanView>> {
    requirePermission(actor, 'quality:read');
    const filters: SQL[] = [];
    if (input.item) filters.push(eq(inspectionPlans.itemId, (await this.itemRow(this.db, input.item)).id));
    if (input.supplier)
      filters.push(eq(inspectionPlans.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.q) {
      const like = `%${input.q}%`;
      filters.push(or(ilike(items.code, like), ilike(items.name, like))!);
    }
    const where = filters.length ? and(...filters) : undefined;
    const [{ total }] = (await this.db
      .select({ total: count() })
      .from(inspectionPlans)
      .innerJoin(items, eq(items.id, inspectionPlans.itemId))
      .where(where)) as [{ total: number }];
    const rows = await this.db
      .select({ p: inspectionPlans })
      .from(inspectionPlans)
      .innerJoin(items, eq(items.id, inspectionPlans.itemId))
      .where(where)
      .orderBy(asc(items.code), asc(inspectionPlans.supplierId), asc(inspectionPlans.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: await this.planViews(
        this.db,
        rows.map((r) => r.p),
      ),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(total),
    };
  }

  /** The plan that applies to an item (for one supplier, its own plan first). */
  async getPlan(input: { item: string; supplier?: string }, actor: Actor) {
    requirePermission(actor, 'quality:read');
    const item = await this.itemRow(this.db, input.item);
    const supplier = input.supplier ? await this.supplierRow(this.db, input.supplier) : null;
    const plan = await this.effectivePlan(this.db, item.id, supplier?.id ?? null);
    const others = await this.db.select().from(inspectionPlans).where(eq(inspectionPlans.itemId, item.id));
    return {
      item: { id: item.id, code: item.code, name: item.name, uom: item.uom },
      supplier: supplier ? { id: supplier.id, code: supplier.code, name: supplier.name } : null,
      plan: plan ? (await this.planViews(this.db, [plan]))[0]! : null,
      plans: await this.planViews(this.db, others),
    };
  }

  async savePlan(input: InspectionPlanSaveInput, actor: Actor): Promise<InspectionPlanView> {
    requirePermission(actor, 'quality:manage');
    return this.db.transaction(async (tx) => {
      const item = await this.itemRow(tx, input.item);
      const supplier = input.supplier ? await this.supplierRow(tx, input.supplier) : null;
      const [existing] = await tx
        .select()
        .from(inspectionPlans)
        .where(
          and(
            eq(inspectionPlans.itemId, item.id),
            supplier ? eq(inspectionPlans.supplierId, supplier.id) : isNull(inspectionPlans.supplierId),
          ),
        )
        .for('update');
      const characteristics = (input.characteristics ?? existing?.characteristics ?? []).map((c, i) => ({
        key: c.key ?? `C${i + 1}`,
        name: c.name,
        kind: c.kind,
        nominal: c.nominal ?? null,
        lsl: c.lsl ?? null,
        usl: c.usl ?? null,
        unit: c.unit ?? null,
        critical: c.critical ?? false,
        method: c.method ?? null,
      }));
      const keys = new Set<string>();
      for (const c of characteristics) {
        if (keys.has(c.key)) throw new DomainError('VALIDATION', t`검사 항목 키 ${c.key}가 두 번 있습니다.`);
        keys.add(c.key);
      }
      const values = {
        mode: input.mode,
        aql: input.mode === 'aql' ? input.aql! : null,
        sampleSize: input.mode === 'fixed' ? input.sampleSize! : null,
        acceptNo: input.mode === 'fixed' ? input.acceptNo! : null,
        characteristics,
        note: input.note === undefined ? (existing?.note ?? null) : input.note,
        active: input.active ?? existing?.active ?? true,
        updatedBy: actor.userId,
      };
      let row: PlanRow;
      if (existing) {
        [row] = (await tx
          .update(inspectionPlans)
          .set({ ...values, revision: existing.revision + 1, updatedAt: new Date() })
          .where(eq(inspectionPlans.id, existing.id))
          .returning()) as [PlanRow];
      } else {
        [row] = (await tx
          .insert(inspectionPlans)
          .values({ itemId: item.id, supplierId: supplier?.id ?? null, ...values })
          .returning()) as [PlanRow];
      }
      const planDetail = `${item.code} ${item.name}${supplier ? t` (${supplier.name} 전용)` : ''} — ${
        INSPECTION_MODE_LABELS[row.mode]
      }${row.aql ? ` AQL ${aqlText(row.aql)}` : ''}${t`, 항목 ${characteristics.length}개`}`;
      await appendAudit(tx, {
        ...actor.audit,
        action: existing ? 'inspection_plan.update' : 'inspection_plan.create',
        entityType: 'inspection_plan',
        entityId: row.id,
        summary: existing
          ? t`수입검사 기준 개정 ${row.revision}: ${planDetail}`
          : t`수입검사 기준 등록: ${planDetail}`,
      });
      return (await this.planViews(tx, [row]))[0]!;
    });
  }

  // ================================================================ inspection lots

  async listLots(input: InspectionListInput, actor: Actor): Promise<Page<LotSummary>> {
    requirePermission(actor, 'quality:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(inspectionLots.status, input.statuses));
    if (input.supplier)
      filters.push(eq(inspectionLots.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.item) filters.push(eq(inspectionLots.itemId, (await this.itemRow(this.db, input.item)).id));
    if (input.poId) filters.push(eq(inspectionLots.poId, input.poId));
    if (input.q) {
      const like = `%${input.q}%`;
      filters.push(
        or(
          ilike(inspectionLots.code, like),
          ilike(inspectionLots.lotNo, like),
          sql`exists (select 1 from ${suppliers} s where s.id = ${inspectionLots.supplierId} and (s.name ilike ${like} or s.code ilike ${like}))`,
          sql`exists (select 1 from ${items} i where i.id = ${inspectionLots.itemId} and (i.code ilike ${like} or i.name ilike ${like}))`,
        )!,
      );
    }
    if (input.from) filters.push(sql`${inspectionLots.receivedOn} >= ${input.from}`);
    if (input.to) filters.push(sql`${inspectionLots.receivedOn} <= ${input.to}`);
    const where = filters.length ? and(...filters) : undefined;
    const [{ total }] = (await this.db.select({ total: count() }).from(inspectionLots).where(where)) as [
      { total: number },
    ];
    const rows = await this.db
      .select()
      .from(inspectionLots)
      .where(where)
      // Pending first (oldest first), then the most recent decisions.
      .orderBy(
        sql`case when ${inspectionLots.status} = 'pending' then 0 else 1 end`,
        sql`case when ${inspectionLots.status} = 'pending' then ${inspectionLots.createdAt} end asc`,
        desc(inspectionLots.inspectedAt),
        desc(inspectionLots.id),
      )
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: await this.lotSummaries(this.db, rows),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(total),
    };
  }

  async getLot(lotId: string, actor: Actor, db: DbOrTx = this.db): Promise<LotDetail> {
    requirePermission(actor, 'quality:read');
    const lot = await this.lotRow(db, lotId);
    const [summary] = await this.lotSummaries(db, [lot]);
    const [plan] = lot.planId
      ? await db.select().from(inspectionPlans).where(eq(inspectionPlans.id, lot.planId))
      : [];
    return {
      ...summary!,
      characteristics: lot.characteristics,
      results: lot.results,
      note: lot.note,
      plan: plan
        ? { id: plan.id, revision: lot.planRevision, supplierSpecific: plan.supplierId !== null }
        : null,
      can: { record: lot.status === 'pending' && actor.permissions.has('quality:write') },
    };
  }

  /**
   * Records inspection results and judges the lot: a defect on a critical characteristic, or
   * defects reaching the reject number, reject it and open a nonconformance report.
   */
  async recordInspection(input: InspectionRecordInput, actor: Actor): Promise<LotDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const lot = await this.lockLot(tx, input.lotId);
      if (lot.status !== 'pending')
        throw invalidState(t`${lot.code}는 이미 ${INSPECTION_LOT_STATUS_LABELS[lot.status]} 판정되었습니다.`);
      const chars: InspectionCharacteristic[] = lot.characteristics.length
        ? lot.characteristics
        : [{ key: GENERAL_KEY, name: t`일반 검사 (외관·수량·라벨)`, kind: 'attribute' }];
      const given = new Map(input.results.map((r) => [r.key, r]));
      if (given.size !== input.results.length)
        throw new DomainError('VALIDATION', t`같은 검사 항목이 두 번 있습니다.`);
      for (const key of given.keys()) {
        if (!chars.some((c) => c.key === key))
          throw new DomainError('VALIDATION', t`검사 항목 ${key}가 기준에 없습니다.`);
      }
      const results: InspectionResult[] = [];
      let defects = 0;
      let critical: string | null = null;
      for (const c of chars) {
        const r = given.get(c.key);
        if (!r || r.inspected <= 0)
          throw new DomainError('VALIDATION', t`${c.name}: 검사 수량을 입력하세요.`);
        if (r.inspected > lot.lotQty + 1e-9)
          throw new DomainError('VALIDATION', t`${c.name}: 검사 수량이 로트 수량보다 많습니다.`);
        const values = r.values ?? [];
        if (values.length > r.inspected)
          throw new DomainError('VALIDATION', t`${c.name}: 측정값이 검사 수량보다 많습니다.`);
        const outOfSpec = values.filter(
          (v) => (c.lsl != null && v < c.lsl - 1e-12) || (c.usl != null && v > c.usl + 1e-12),
        ).length;
        const found = Math.max(r.defects, outOfSpec);
        if (found > r.inspected)
          throw new DomainError('VALIDATION', t`${c.name}: 불량 수가 검사 수량보다 많습니다.`);
        defects += found;
        if (c.critical && found > 0 && !critical) critical = c.name;
        results.push({ key: c.key, inspected: r.inspected, defects: found, values, note: r.note ?? null });
      }
      const rejected = critical !== null || defects >= lot.sampling.reject;
      const now = new Date();
      const [next] = (await tx
        .update(inspectionLots)
        .set({
          status: rejected ? 'rejected' : 'accepted',
          results,
          defects,
          note: input.note ?? null,
          inspectedBy: actor.userId,
          inspectedAt: now,
          updatedAt: now,
        })
        .where(eq(inspectionLots.id, lot.id))
        .returning()) as [LotRow];
      const item = await this.itemById(tx, lot.itemId);
      const supplier = await this.supplierById(tx, lot.supplierId);
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, lot.poId));
      let ncrCode: string | null = null;
      if (rejected) {
        const why = () =>
          critical
            ? t`치명 특성 "${critical}" 불량`
            : t`불량 ${defects}개 ≥ 불합격 판정 개수 ${lot.sampling.reject}`;
        const measureFail = results.some(
          (r) => r.defects > 0 && chars.find((c) => c.key === r.key)?.kind === 'measure',
        );
        const ncr = await this.insertNcr(
          tx,
          {
            source: 'incoming',
            title: t`${item.name} 수입검사 불합격 (${lot.code})`,
            description: t`${po?.code ?? ''} 입고분 ${fmt(lot.lotQty)} ${item.uom}${lot.lotNo ? ` (LOT ${lot.lotNo})` : ''} 수입검사 불합격: ${why()}.\n${samplingText(lot.sampling)}\n${results
              .map((r) => {
                const c = chars.find((x) => x.key === r.key)!;
                return t`- ${c.name}${specText(c)}: ${r.inspected}개 중 불량 ${r.defects}${
                  r.values.length
                    ? t` (측정 ${r.values.length}개, 범위 ${fmt(Math.min(...r.values))}~${fmt(Math.max(...r.values))})`
                    : ''
                }${r.note ? ` — ${r.note}` : ''}`;
              })
              .join('\n')}${input.note ? `\n\n${input.note}` : ''}`,
            defectType: measureFail ? 'dimension' : 'other',
            severity: critical ? 'critical' : 'major',
            supplierId: lot.supplierId,
            itemId: lot.itemId,
            poId: lot.poId,
            inspectionLotId: lot.id,
            lotNo: lot.lotNo,
            affectedQty: lot.lotQty,
            defectQty: defects,
          },
          actor,
        );
        ncrCode = ncr.code;
        await tx.update(inspectionLots).set({ ncrId: ncr.id }).where(eq(inspectionLots.id, lot.id));
        if (po?.ownerId && po.ownerId !== actor.userId) {
          await this.mailUser(
            tx,
            po.ownerId,
            () => t`[수입검사 불합격] ${supplier.name} ${item.name}`,
            () =>
              t`${lot.code} (${po.code}, ${supplier.name}, ${item.code} ${item.name} ${fmt(lot.lotQty)} ${item.uom}) 수입검사 불합격: ${why()}.\n부적합 보고서 ${ncr.code}가 열렸습니다. 처분(반품·선별·특채 등)이 정해질 때까지 발주는 완료되지 않습니다.`,
            'ncr',
            ncr.id,
          );
        }
      } else {
        await this.orders.completeIfDone(tx, lot.poId, t`전량 입고·수입검사 합격으로 발주 완료`);
      }
      const resultDetail = t`${supplier.name} ${item.code}, 불량 ${defects}/${lot.sampling.sampleSize} (Ac ${lot.sampling.accept})${ncrCode ? ` → ${ncrCode}` : ''}`;
      await appendAudit(tx, {
        ...actor.audit,
        action: 'inspection.record',
        entityType: 'inspection_lot',
        entityId: lot.id,
        summary: rejected
          ? t`수입검사 ${lot.code} 불합격: ${resultDetail}`
          : t`수입검사 ${lot.code} 합격: ${resultDetail}`,
        data: { defects, critical },
      });
      return this.getLot(next.id, actor, tx);
    });
  }

  /** Opens inspection lots for received lines whose item has an inspection plan. */
  private async openLots(
    tx: DbOrTx,
    receipt: Parameters<NonNullable<PoService['quality']>['afterReceipt']>[1],
    _actor: Actor,
  ): Promise<string[]> {
    const codes: string[] = [];
    for (const l of receipt.lines) {
      const plan = await this.effectivePlan(tx, l.itemId, receipt.po.supplierId);
      if (!plan?.active || plan.mode === 'skip') continue;
      const sampling =
        plan.mode === 'aql'
          ? aqlPlan(l.qty, plan.aql!)
          : plan.mode === 'fixed'
            ? fixedPlan(l.qty, plan.sampleSize!, plan.acceptNo!)
            : fullPlan(l.qty);
      const code = await nextNumber(tx, 'inspection_lot', {
        prefix: 'IL',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      await tx.insert(inspectionLots).values({
        code,
        receiptId: receipt.receiptId,
        receiptLineId: l.receiptLineId,
        poId: receipt.po.id,
        poLineId: l.poLineId,
        itemId: l.itemId,
        supplierId: receipt.po.supplierId,
        planId: plan.id,
        planRevision: plan.revision,
        lotNo: l.lotNo,
        lotQty: l.qty,
        receivedOn: receipt.receivedOn,
        sampling,
        characteristics: plan.characteristics,
      });
      codes.push(code);
    }
    return codes;
  }

  private async holdsClose(db: DbOrTx, poId: string): Promise<string | null> {
    const pending = await db
      .select({ code: inspectionLots.code })
      .from(inspectionLots)
      .where(and(eq(inspectionLots.poId, poId), eq(inspectionLots.status, 'pending')));
    if (pending.length) return t`수입검사 대기 로트가 있습니다: ${pending.map((p) => p.code).join(', ')}`;
    const open = await db
      .select({ code: ncrs.code })
      .from(inspectionLots)
      .innerJoin(ncrs, eq(ncrs.id, inspectionLots.ncrId))
      .where(
        and(
          eq(inspectionLots.poId, poId),
          eq(inspectionLots.status, 'rejected'),
          isNull(ncrs.disposition),
          ne(ncrs.status, 'cancelled'),
        ),
      );
    if (open.length)
      return t`수입검사 불합격 로트의 처분이 정해지지 않았습니다: ${open.map((p) => p.code).join(', ')}`;
    return null;
  }

  private async receiptInspections(db: DbOrTx, ids: string[]): Promise<Map<string, ReceiptInspection>> {
    if (!ids.length) return new Map();
    const rows = await db
      .select({ lot: inspectionLots, ncrCode: ncrs.code, disposition: ncrs.disposition })
      .from(inspectionLots)
      .leftJoin(ncrs, eq(ncrs.id, inspectionLots.ncrId))
      .where(inArray(inspectionLots.receiptLineId, ids));
    return new Map(
      rows.map((r) => [
        r.lot.receiptLineId,
        {
          lotId: r.lot.id,
          code: r.lot.code,
          status: r.lot.status,
          statusLabel: INSPECTION_LOT_STATUS_LABELS[r.lot.status],
          ncrCode: r.ncrCode ?? null,
          disposition: r.disposition ? NCR_DISPOSITION_LABELS[r.disposition] : null,
        },
      ]),
    );
  }

  // ================================================================ NCR

  async listNcrs(input: NcrListInput, actor: Actor): Promise<Page<NcrSummary>> {
    requirePermission(actor, 'quality:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(ncrs.status, input.statuses));
    if (input.open) filters.push(inArray(ncrs.status, ['open', 'issued']));
    const sources = [input.source ?? []].flat();
    if (sources.length) filters.push(inArray(ncrs.source, sources));
    if (input.supplier)
      filters.push(eq(ncrs.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.item) filters.push(eq(ncrs.itemId, (await this.itemRow(this.db, input.item)).id));
    const where = filters.length ? and(...filters) : undefined;
    const [{ total }] = (await this.db.select({ total: count() }).from(ncrs).where(where)) as [
      { total: number },
    ];
    const rows = await this.db
      .select()
      .from(ncrs)
      .where(where)
      .orderBy(desc(ncrs.createdAt), desc(ncrs.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: await this.ncrSummaries(this.db, rows),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(total),
    };
  }

  async getNcr(ncrId: string, actor: Actor, db: DbOrTx = this.db): Promise<NcrDetail> {
    requirePermission(actor, 'quality:read');
    return this.ncrDetail(db, await this.ncrRow(db, ncrId), actor);
  }

  async createNcr(input: NcrCreateInput, actor: Actor): Promise<NcrDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const supplier = await this.supplierRow(tx, input.supplier);
      const item = input.item ? await this.itemRow(tx, input.item) : null;
      if (input.poId) {
        const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, input.poId));
        if (!po) throw notFound(t`발주`, input.poId);
        if (po.supplierId !== supplier.id) throw new DomainError('VALIDATION', t`다른 협력사의 발주입니다.`);
      }
      const row = await this.insertNcr(
        tx,
        {
          source: input.source,
          title: input.title,
          description: input.description,
          defectType: input.defectType,
          severity: input.severity,
          supplierId: supplier.id,
          itemId: item?.id ?? null,
          poId: input.poId ?? null,
          inspectionLotId: null,
          lotNo: input.lotNo ?? null,
          affectedQty: input.affectedQty ?? null,
          defectQty: input.defectQty ?? null,
          claimAmount: input.claimAmount ?? null,
          claimCurrency: input.claimAmount != null ? (input.claimCurrency ?? 'KRW') : null,
          claimNote: input.claimNote ?? null,
        },
        actor,
      );
      return this.ncrDetail(tx, row, actor);
    });
  }

  async updateNcr(input: NcrUpdateInput, actor: Actor): Promise<NcrDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const ncr = await this.lockNcr(tx, input.ncrId);
      if (!['open', 'issued'].includes(ncr.status))
        throw invalidState(t`${NCR_STATUS_LABELS[ncr.status]} 부적합 보고서는 고칠 수 없습니다.`);
      const set: Partial<typeof ncrs.$inferInsert> = {};
      for (const k of ['title', 'description', 'defectType', 'severity', 'lotNo', 'claimNote'] as const) {
        if (input[k] !== undefined) (set as Record<string, unknown>)[k] = input[k];
      }
      if (input.affectedQty !== undefined && !ncr.inspectionLotId) set.affectedQty = input.affectedQty;
      if (input.defectQty !== undefined) set.defectQty = input.defectQty;
      if (input.claimAmount !== undefined) {
        set.claimAmount = input.claimAmount;
        set.claimCurrency =
          input.claimAmount === null ? null : (input.claimCurrency ?? ncr.claimCurrency ?? 'KRW');
      }
      if (!Object.keys(set).length) throw new DomainError('VALIDATION', t`바꿀 내용이 없습니다.`);
      const [next] = (await tx
        .update(ncrs)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(ncrs.id, ncr.id))
        .returning()) as [NcrRow];
      if (
        ncr.status === 'issued' &&
        input.claimAmount !== undefined &&
        input.claimAmount !== ncr.claimAmount
      ) {
        await this.mailSupplier(
          tx,
          next,
          () => t`[부적합 비용 청구 변경] ${next.code}`,
          () =>
            (next.claimAmount == null
              ? t`${next.code} "${next.title}"의 청구 금액이 취소되었습니다.`
              : t`${next.code} "${next.title}"의 청구 금액이 ${fmt(next.claimAmount)} ${next.claimCurrency}로 정해졌습니다.`) +
            `${next.claimNote ? t`\n내역: ${next.claimNote}` : ''}\n${this.link('ncr', next.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ncr.update',
        entityType: 'ncr',
        entityId: ncr.id,
        summary: t`부적합 보고서 수정 ${ncr.code}: ${Object.keys(set).join(', ')}`,
      });
      return this.ncrDetail(tx, next, actor);
    });
  }

  /**
   * Decides what happens to the nonconforming stock. For an inspection lot, return and scrap
   * reject the whole lot, sort rejects what the screening found, rework and use-as-is accept it.
   */
  async disposeNcr(input: NcrDispositionInput, actor: Actor): Promise<NcrDetail> {
    requirePermission(actor, 'quality:manage');
    return this.db.transaction(async (tx) => {
      const ncr = await this.lockNcr(tx, input.ncrId);
      if (!['open', 'issued'].includes(ncr.status))
        throw invalidState(t`${NCR_STATUS_LABELS[ncr.status]} 부적합 보고서입니다.`);
      if (ncr.disposition)
        throw invalidState(t`이미 ${NCR_DISPOSITION_LABELS[ncr.disposition]}(으)로 처분했습니다.`);
      let moved: number | null = null;
      if (ncr.inspectionLotId) {
        const lot = await this.lockLot(tx, ncr.inspectionLotId);
        const [rl] = await tx
          .select()
          .from(goodsReceiptLines)
          .where(eq(goodsReceiptLines.id, lot.receiptLineId));
        const available = rl?.acceptedQty ?? 0;
        if (input.disposition === 'sort') {
          if (input.rejectedQty === undefined)
            throw new DomainError('VALIDATION', t`선별에서 나온 불량 수량(rejectedQty)을 입력하세요.`);
          if (input.rejectedQty > available + 1e-9)
            throw new DomainError('VALIDATION', t`불량 수량이 로트 수량 ${fmt(available)}보다 많습니다.`);
          moved = input.rejectedQty;
        } else if (input.disposition === 'return' || input.disposition === 'scrap') {
          moved = available;
        } else {
          moved = 0;
        }
        if (moved > 0) {
          await this.orders.rejectReceived(
            tx,
            lot.receiptLineId,
            moved,
            `${ncr.code} ${NCR_DISPOSITION_LABELS[input.disposition]}`,
          );
        }
      } else if (input.rejectedQty !== undefined) {
        moved = input.rejectedQty;
      }
      const now = new Date();
      const [next] = (await tx
        .update(ncrs)
        .set({
          disposition: input.disposition,
          rejectedQty: moved,
          defectQty:
            input.disposition === 'sort' && input.rejectedQty !== undefined
              ? Math.max(ncr.defectQty ?? 0, input.rejectedQty)
              : ncr.defectQty,
          dispositionNote: input.note,
          dispositionedAt: now,
          dispositionedBy: actor.userId,
          updatedAt: now,
        })
        .where(eq(ncrs.id, ncr.id))
        .returning()) as [NcrRow];
      if (ncr.poId) await this.orders.completeIfDone(tx, ncr.poId, t`수입검사 처분 후 발주 완료`);
      if (ncr.status === 'issued') {
        await this.mailSupplier(
          tx,
          next,
          () => t`[부적합 처분] ${next.code} ${NCR_DISPOSITION_LABELS[input.disposition]}`,
          () =>
            t`${next.code} "${next.title}" 처분: ${NCR_DISPOSITION_LABELS[input.disposition]}${
              moved ? t` (반품·폐기 수량 ${fmt(moved)})` : ''
            }\n${input.note}${dispositionGuide(input.disposition)}\n${this.link('ncr', next.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ncr.dispose',
        entityType: 'ncr',
        entityId: ncr.id,
        summary: t`부적합 처분 ${ncr.code}: ${NCR_DISPOSITION_LABELS[input.disposition]}${
          moved ? t`, 불합격 처리 ${fmt(moved)}` : ''
        }`,
        data: { note: input.note },
      });
      return this.ncrDetail(tx, next, actor);
    });
  }

  /** Notifies the supplier; with `request8d` also issues an 8D corrective action request. */
  async issueNcr(input: NcrIssueInput, actor: Actor): Promise<NcrDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const ncr = await this.lockNcr(tx, input.ncrId);
      if (ncr.status !== 'open') throw invalidState(t`${NCR_STATUS_LABELS[ncr.status]} 상태입니다.`);
      const supplier = await this.supplierById(tx, ncr.supplierId);
      if (!(await this.supplierRecipients(tx, ncr.supplierId)).length) {
        throw new DomainError(
          'VALIDATION',
          t`${supplier.name}에 활성 포털 계정이 없어 통보할 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.`,
        );
      }
      let carId: string | null = ncr.carId;
      let carCode: string | null = null;
      if (input.request8d && !ncr.carId) {
        const item = ncr.itemId ? await this.itemById(tx, ncr.itemId) : null;
        const draft = await this.cars.draftForNcr(
          tx,
          {
            supplierId: ncr.supplierId,
            title: `[8D] ${ncr.title}`,
            description: t`부적합 보고서 ${ncr.code}에 대한 8D 회신을 요청합니다.\n\n${ncr.description}${
              input.message ? `\n\n${input.message}` : ''
            }`,
            findings: [
              {
                title: t`${NCR_DEFECT_TYPE_LABELS[ncr.defectType]} 불량${item ? ` — ${item.code} ${item.name}` : ''}`,
                detail:
                  [
                    ncr.lotNo ? `LOT ${ncr.lotNo}` : null,
                    ncr.defectQty != null ? t`불량 ${fmt(ncr.defectQty)}` : null,
                    ncr.affectedQty != null ? t`대상 ${fmt(ncr.affectedQty)}` : null,
                  ]
                    .filter(Boolean)
                    .join(', ') || null,
                criterionKey: null,
              },
              { title: t`D3 긴급 조치: 재고·공정품·출하품 봉쇄 및 선별`, detail: null, criterionKey: null },
              { title: t`D4 근본 원인: 발생 원인과 유출 원인`, detail: null, criterionKey: null },
            ],
            severity: ncr.severity,
            ownerId: ncr.ownerId,
          },
          actor,
        );
        const issued = await this.cars.issueRow(
          tx,
          draft,
          { responseDueDate: input.responseDueDate ?? addDays(today(), 7), reason: t`${ncr.code} 8D 요청` },
          actor,
        );
        carId = issued.id;
        carCode = issued.code;
      }
      const now = new Date();
      const [next] = (await tx
        .update(ncrs)
        .set({ status: 'issued', issuedAt: now, carId, updatedAt: now })
        .where(eq(ncrs.id, ncr.id))
        .returning()) as [NcrRow];
      const item = ncr.itemId ? await this.itemById(tx, ncr.itemId) : null;
      await this.mailSupplier(
        tx,
        next,
        () => t`[부적합 통보] ${next.title}`,
        () =>
          t`${this.opts.companyName}에서 부적합 보고서 ${next.code}를 보냈습니다.\n\n${
            item ? t`품목: ${item.code} ${item.name}\n` : ''
          }${next.lotNo ? `LOT: ${next.lotNo}\n` : ''}${
            next.defectQty != null ? t`불량 수량: ${fmt(next.defectQty)}\n` : ''
          }구분: ${NCR_DEFECT_TYPE_LABELS[next.defectType]} · ${CAR_SEVERITY_LABELS[next.severity]}\n\n${next.description}${
            next.disposition
              ? t`\n\n처분: ${NCR_DISPOSITION_LABELS[next.disposition]}${dispositionGuide(next.disposition)}`
              : ''
          }${
            next.claimAmount != null
              ? t`\n\n비용 청구: ${fmt(next.claimAmount)} ${next.claimCurrency}${next.claimNote ? ` (${next.claimNote})` : ''}`
              : ''
          }${input.message ? `\n\n${input.message}` : ''}${
            carCode
              ? t`\n\n8D 시정조치 요구 ${carCode}도 함께 발행했습니다. 포털의 시정조치 메뉴에서 회신해 주세요.`
              : ''
          }\n\n포털에서 내용을 확인해 주세요.\n${this.link('ncr', next.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ncr.issue',
        entityType: 'ncr',
        entityId: ncr.id,
        summary: t`부적합 통보 ${ncr.code} → ${supplier.name}${carCode ? ` (8D ${carCode})` : ''}`,
      });
      return this.ncrDetail(tx, next, actor);
    });
  }

  async closeNcr(input: { ncrId: string; comment: string }, actor: Actor): Promise<NcrDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const ncr = await this.lockNcr(tx, input.ncrId);
      if (!['open', 'issued'].includes(ncr.status))
        throw invalidState(t`${NCR_STATUS_LABELS[ncr.status]} 상태입니다.`);
      if (ncr.inspectionLotId && !ncr.disposition) throw invalidState(t`처분을 먼저 정하세요.`);
      const car = await this.carState(tx, ncr.carId);
      if (car && !['closed', 'cancelled'].includes(car.status))
        throw invalidState(
          t`8D 시정조치 ${car.code}가 ${CAR_STATUS_LABELS[car.status as never]} 상태입니다. 종결 후에 닫을 수 있습니다.`,
        );
      const now = new Date();
      const [next] = (await tx
        .update(ncrs)
        .set({ status: 'closed', closedAt: now, closeComment: input.comment, updatedAt: now })
        .where(eq(ncrs.id, ncr.id))
        .returning()) as [NcrRow];
      if (ncr.status === 'issued') {
        await this.mailSupplier(
          tx,
          next,
          () => t`[부적합 종결] ${next.code}`,
          () =>
            t`${next.code} "${next.title}"을(를) 종결했습니다.\n${input.comment}\n${this.link('ncr', next.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ncr.close',
        entityType: 'ncr',
        entityId: ncr.id,
        summary: t`부적합 종결 ${ncr.code}: ${input.comment}`,
      });
      return this.ncrDetail(tx, next, actor);
    });
  }

  async cancelNcr(input: { ncrId: string; reason: string }, actor: Actor): Promise<NcrDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const ncr = await this.lockNcr(tx, input.ncrId);
      if (!['open', 'issued'].includes(ncr.status))
        throw invalidState(t`${NCR_STATUS_LABELS[ncr.status]} 상태입니다.`);
      if (ncr.inspectionLotId)
        throw invalidState(
          t`수입검사 불합격으로 열린 보고서는 취소할 수 없습니다. 특채(그대로 사용)로 처분하고 종결하세요.`,
        );
      const car = await this.carState(tx, ncr.carId);
      if (car && !['closed', 'cancelled'].includes(car.status))
        throw invalidState(t`8D 시정조치 ${car.code}를 먼저 취소하세요.`);
      const now = new Date();
      const [next] = (await tx
        .update(ncrs)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: input.reason, updatedAt: now })
        .where(eq(ncrs.id, ncr.id))
        .returning()) as [NcrRow];
      if (ncr.status === 'issued') {
        await this.mailSupplier(
          tx,
          next,
          () => t`[부적합 취소] ${next.code}`,
          () => t`${next.code} "${next.title}"을(를) 취소했습니다.\n사유: ${input.reason}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ncr.cancel',
        entityType: 'ncr',
        entityId: ncr.id,
        summary: t`부적합 취소 ${ncr.code}: ${input.reason}`,
      });
      return this.ncrDetail(tx, next, actor);
    });
  }

  async addNcrAttachment(
    input: { ncrId: string; fileName: string; contentBase64: string },
    actor: Actor,
  ): Promise<NcrDetail> {
    requirePermission(actor, 'quality:write');
    const data = Buffer.from(input.contentBase64, 'base64');
    if (!data.length) throw new DomainError('VALIDATION', t`빈 파일입니다.`);
    return this.db.transaction(async (tx) => {
      const ncr = await this.lockNcr(tx, input.ncrId);
      if (!['open', 'issued'].includes(ncr.status))
        throw invalidState(t`${NCR_STATUS_LABELS[ncr.status]} 상태입니다.`);
      const stored = await this.store.put(tx, {
        data,
        name: input.fileName,
        uploadedBy: actor.userId,
        allowed: ATTACHMENT_TYPES,
      });
      await tx.insert(ncrAttachments).values({ ncrId: ncr.id, fileId: stored.id, uploadedBy: actor.userId });
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ncr.attach',
        entityType: 'ncr',
        entityId: ncr.id,
        summary: t`부적합 첨부 ${ncr.code}: ${stored.originalName}`,
      });
      return this.ncrDetail(tx, ncr, actor);
    });
  }

  async ncrFile(ncrId: string, fileId: string, actor: Actor) {
    requirePermission(actor, 'quality:read');
    return this.ncrAttachmentFile(ncrId, fileId);
  }

  private async ncrAttachmentFile(ncrId: string, fileId: string) {
    const [row] = await this.db
      .select({ f: files })
      .from(ncrAttachments)
      .innerJoin(files, eq(files.id, ncrAttachments.fileId))
      .where(and(eq(ncrAttachments.ncrId, ncrId), eq(ncrAttachments.fileId, fileId)));
    if (!row) throw notFound(t`첨부 파일`, fileId);
    return row.f;
  }

  // ================================================================ PPAP

  async listPpap(input: PpapListInput, actor: Actor): Promise<Page<PpapSummary>> {
    requirePermission(actor, 'quality:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(ppapSubmissions.status, input.statuses));
    if (input.open) filters.push(inArray(ppapSubmissions.status, ['draft', ...PPAP_OPEN]));
    if (input.supplier)
      filters.push(eq(ppapSubmissions.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.item) filters.push(eq(ppapSubmissions.itemId, (await this.itemRow(this.db, input.item)).id));
    const where = filters.length ? and(...filters) : undefined;
    const [{ total }] = (await this.db.select({ total: count() }).from(ppapSubmissions).where(where)) as [
      { total: number },
    ];
    const rows = await this.db
      .select()
      .from(ppapSubmissions)
      .where(where)
      .orderBy(
        sql`case ${ppapSubmissions.status} when 'submitted' then 0 when 'requested' then 1 when 'draft' then 2 when 'interim' then 3 else 4 end`,
        desc(ppapSubmissions.updatedAt),
        desc(ppapSubmissions.id),
      )
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: await this.ppapSummaries(this.db, rows),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(total),
    };
  }

  async getPpap(ppapId: string, actor: Actor, db: DbOrTx = this.db): Promise<PpapDetail> {
    requirePermission(actor, 'quality:read');
    return this.ppapDetail(db, await this.ppapRow(db, ppapId), actor);
  }

  async createPpap(input: PpapCreateInput, actor: Actor): Promise<PpapDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const supplier = await this.supplierRow(tx, input.supplier);
      if (supplier.status === 'blocked') throw invalidState(t`거래불가 협력사(${supplier.name})입니다.`);
      const item = await this.itemRow(tx, input.item);
      const [dup] = await tx
        .select({ code: ppapSubmissions.code })
        .from(ppapSubmissions)
        .where(
          and(
            eq(ppapSubmissions.supplierId, supplier.id),
            eq(ppapSubmissions.itemId, item.id),
            inArray(ppapSubmissions.status, ['draft', 'requested', 'submitted']),
          ),
        );
      if (dup) throw invalidState(t`${supplier.name} ${item.code}의 진행 중인 PPAP ${dup.code}가 있습니다.`);
      if (input.dueDate && input.dueDate < today())
        throw new DomainError('VALIDATION', t`제출 기한이 지났습니다.`);
      const elements = normElements(input.elements ?? PPAP_LEVEL_ELEMENTS[input.level]!);
      const code = await nextNumber(tx, 'ppap', {
        prefix: 'PPAP',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const [row] = (await tx
        .insert(ppapSubmissions)
        .values({
          code,
          supplierId: supplier.id,
          itemId: item.id,
          level: input.level,
          reason: input.reason,
          drawingRevision: input.drawingRevision ?? null,
          requestNote: input.requestNote ?? null,
          dueDate: input.dueDate ?? null,
          ownerId: actor.userId,
        })
        .returning()) as [PpapRow];
      await tx.insert(ppapElements).values(elements.map((element) => ({ ppapId: row.id, element })));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ppap.create',
        entityType: 'ppap',
        entityId: row.id,
        summary: t`PPAP 작성 ${code}: ${supplier.name} ${item.code} ${item.name}, ${input.level}수준, 요소 ${elements.length}개`,
      });
      return this.ppapDetail(tx, row, actor);
    });
  }

  async updatePpap(input: PpapUpdateInput, actor: Actor): Promise<PpapDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const p = await this.lockPpap(tx, input.ppapId);
      if (p.status !== 'draft' && p.status !== 'requested')
        throw invalidState(t`${PPAP_STATUS_LABELS[p.status]} 상태에서는 고칠 수 없습니다.`);
      if (p.status === 'requested' && (input.level !== undefined || input.elements !== undefined))
        throw invalidState(
          t`요청을 보낸 뒤에는 수준과 제출 요소를 바꿀 수 없습니다. 취소하고 다시 요청하세요.`,
        );
      if (input.dueDate && input.dueDate < today())
        throw new DomainError('VALIDATION', t`제출 기한이 지났습니다.`);
      const set: Partial<typeof ppapSubmissions.$inferInsert> = {};
      if (input.level !== undefined) set.level = input.level;
      if (input.dueDate !== undefined) set.dueDate = input.dueDate;
      if (input.drawingRevision !== undefined) set.drawingRevision = input.drawingRevision;
      if (input.requestNote !== undefined) set.requestNote = input.requestNote;
      if (input.elements !== undefined || input.level !== undefined) {
        const elements = normElements(input.elements ?? PPAP_LEVEL_ELEMENTS[input.level ?? p.level]!);
        await tx.delete(ppapElements).where(eq(ppapElements.ppapId, p.id));
        await tx.insert(ppapElements).values(elements.map((element) => ({ ppapId: p.id, element })));
      }
      const [next] = (await tx
        .update(ppapSubmissions)
        .set({ ...set, reminderStage: input.dueDate ? null : p.reminderStage, updatedAt: new Date() })
        .where(eq(ppapSubmissions.id, p.id))
        .returning()) as [PpapRow];
      if (p.status === 'requested' && input.dueDate && input.dueDate !== p.dueDate) {
        const due = input.dueDate;
        await this.mailPpapSupplier(
          tx,
          next,
          () => t`[PPAP 기한 변경] ${next.code}`,
          () => t`${next.code} 제출 기한이 ${koDate(due)}(으)로 바뀌었습니다.\n${this.link('ppap', next.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ppap.update',
        entityType: 'ppap',
        entityId: p.id,
        summary: t`PPAP 수정 ${p.code}`,
        data: { ...input },
      });
      return this.ppapDetail(tx, next, actor);
    });
  }

  async requestPpap(input: { ppapId: string; dueDate?: string }, actor: Actor): Promise<PpapDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const p = await this.lockPpap(tx, input.ppapId);
      if (p.status !== 'draft') throw invalidState(t`${PPAP_STATUS_LABELS[p.status]} 상태입니다.`);
      const due = input.dueDate ?? p.dueDate ?? addDays(today(), PPAP_DEFAULT_DAYS);
      if (due < today()) throw new DomainError('VALIDATION', t`제출 기한이 지났습니다.`);
      const supplier = await this.supplierById(tx, p.supplierId);
      if (!(await this.supplierRecipients(tx, p.supplierId)).length) {
        throw new DomainError(
          'VALIDATION',
          t`${supplier.name}에 활성 포털 계정이 없어 PPAP를 요청할 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.`,
        );
      }
      const now = new Date();
      const [next] = (await tx
        .update(ppapSubmissions)
        .set({
          status: 'requested',
          round: 1,
          dueDate: due,
          requestedAt: now,
          reminderStage: null,
          updatedAt: now,
        })
        .where(eq(ppapSubmissions.id, p.id))
        .returning()) as [PpapRow];
      const item = await this.itemById(tx, p.itemId);
      const els = await tx
        .select()
        .from(ppapElements)
        .where(eq(ppapElements.ppapId, p.id))
        .orderBy(asc(ppapElements.element));
      await this.mailPpapSupplier(
        tx,
        next,
        () => t`[PPAP 요청] ${item.code} ${item.name}`,
        () =>
          t`${this.opts.companyName}에서 초도품 승인(PPAP) ${next.code}을 요청합니다.\n\n품목: ${item.code} ${item.name}${
            next.drawingRevision ? t` (도면 Rev. ${next.drawingRevision})` : ''
          }\n사유: ${PPAP_REASON_LABELS[next.reason]}\n제출 수준: ${PPAP_LEVEL_LABELS[next.level]}\n제출 기한: ${koDate(due)}\n\n제출 요소:\n${els
            .map((e) => `${e.element}. ${tr(PPAP_ELEMENTS[e.element]?.name)}`)
            .join(
              '\n',
            )}${next.requestNote ? t`\n\n요구사항: ${next.requestNote}` : ''}\n\n포털에서 요소별 자료를 올리고 제출해 주세요.\n${this.link('ppap', next.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ppap.request',
        entityType: 'ppap',
        entityId: p.id,
        summary: t`PPAP 요청 ${p.code} → ${supplier.name} (기한 ${due})`,
      });
      return this.ppapDetail(tx, next, actor);
    });
  }

  /**
   * Decides a submitted round. Approval needs every element accepted and qualifies the supplier
   * on the item's AVL; an interim approval qualifies it conditionally until a date; a rejection
   * returns the rejected elements to the supplier for another round.
   */
  async reviewPpap(input: PpapReviewInput, actor: Actor): Promise<PpapDetail> {
    requirePermission(actor, 'quality:manage');
    return this.db.transaction(async (tx) => {
      const p = await this.lockPpap(tx, input.ppapId);
      if (p.status !== 'submitted')
        throw invalidState(t`${PPAP_STATUS_LABELS[p.status]} 상태에서는 판정할 수 없습니다.`);
      const els = await tx.select().from(ppapElements).where(eq(ppapElements.ppapId, p.id));
      const verdicts = new Map(input.elements.map((e) => [e.element, e]));
      const toJudge = els.filter((e) => e.status === 'submitted');
      for (const e of toJudge) {
        if (!verdicts.has(e.element))
          throw new DomainError(
            'VALIDATION',
            t`요소 ${e.element} ${tr(PPAP_ELEMENTS[e.element]?.name)}의 판정이 없습니다.`,
          );
      }
      for (const v of input.elements) {
        const e = els.find((x) => x.element === v.element);
        if (!e)
          throw new DomainError('VALIDATION', t`요소 ${v.element}은(는) 이 PPAP의 제출 요소가 아닙니다.`);
        if (v.status === 'rejected' && !v.comment)
          throw new DomainError('VALIDATION', t`요소 ${v.element}: 보완 요청 사유를 적어 주세요.`);
      }
      const after = els.map((e) => ({
        element: e.element,
        status: verdicts.get(e.element)?.status ?? e.status,
      }));
      const rejectedEls = after.filter((e) => e.status === 'rejected').map((e) => e.element);
      const pendingEls = after.filter((e) => e.status !== 'accepted' && e.status !== 'rejected');
      if (pendingEls.length)
        throw new DomainError(
          'VALIDATION',
          t`판정되지 않은 요소가 있습니다: ${pendingEls.map((e) => e.element).join(', ')}`,
        );
      if (input.decision === 'approved' && rejectedEls.length)
        throw new DomainError(
          'VALIDATION',
          t`보완 필요 요소(${rejectedEls.join(', ')})가 있어 승인할 수 없습니다.`,
        );
      if (input.decision === 'rejected' && !rejectedEls.length)
        throw new DomainError('VALIDATION', t`반려하려면 보완이 필요한 요소를 하나 이상 지정하세요.`);
      if (input.decision === 'interim') {
        if (!input.interimUntil)
          throw new DomainError('VALIDATION', t`임시 승인 만료일(interimUntil)을 정하세요.`);
        if (input.interimUntil <= today())
          throw new DomainError('VALIDATION', t`임시 승인 만료일은 오늘 이후여야 합니다.`);
        if (input.interimUntil > addDays(today(), 365))
          throw new DomainError('VALIDATION', t`임시 승인은 최대 1년입니다.`);
      }
      if (input.decision !== 'approved' && !input.comment)
        throw new DomainError('VALIDATION', t`판정 의견(comment)을 적어 주세요.`);
      const now = new Date();
      for (const v of input.elements) {
        await tx
          .update(ppapElements)
          .set({ status: v.status, comment: v.comment ?? null, reviewedAt: now })
          .where(and(eq(ppapElements.ppapId, p.id), eq(ppapElements.element, v.element)));
      }
      await tx.insert(ppapReviews).values({
        ppapId: p.id,
        round: p.round,
        decision: input.decision,
        comment: input.comment ?? null,
        elements: input.elements.map((e) => ({
          element: e.element,
          status: e.status,
          comment: e.comment ?? null,
        })),
        interimUntil: input.decision === 'interim' ? input.interimUntil! : null,
        decidedBy: actor.userId,
      });
      const item = await this.itemById(tx, p.itemId);
      const supplier = await this.supplierById(tx, p.supplierId);
      let avlNote = '';
      let next: PpapRow;
      if (input.decision === 'rejected') {
        const due = input.dueDate ?? addDays(today(), 14);
        if (due < today()) throw new DomainError('VALIDATION', t`보완 제출 기한이 지났습니다.`);
        [next] = (await tx
          .update(ppapSubmissions)
          .set({
            status: 'requested',
            round: p.round + 1,
            dueDate: due,
            decidedAt: now,
            decidedBy: actor.userId,
            decisionComment: input.comment ?? null,
            reminderStage: null,
            updatedAt: now,
          })
          .where(eq(ppapSubmissions.id, p.id))
          .returning()) as [PpapRow];
      } else {
        const status = input.decision === 'approved' ? 'approved' : 'interim';
        [next] = (await tx
          .update(ppapSubmissions)
          .set({
            status,
            round: status === 'interim' ? p.round + 1 : p.round,
            interimUntil: status === 'interim' ? input.interimUntil! : null,
            decidedAt: now,
            decidedBy: actor.userId,
            decisionComment: input.comment ?? null,
            reminderStage: null,
            updatedAt: now,
          })
          .where(eq(ppapSubmissions.id, p.id))
          .returning()) as [PpapRow];
        const outcome = await qualifyItemSource(tx, {
          supplierId: p.supplierId,
          itemId: p.itemId,
          status: status === 'approved' ? 'approved' : 'conditional',
          validTo: status === 'interim' ? input.interimUntil! : null,
          reason: `${p.code} PPAP ${DECISION_LABELS[input.decision]}`,
          userId: actor.userId,
        });
        avlNote = {
          added:
            status === 'approved'
              ? t` AVL에 승인 협력사로 등록했습니다.`
              : t` AVL에 조건부 협력사로 등록했습니다.`,
          updated: status === 'approved' ? t` AVL을 승인으로 바꿨습니다.` : t` AVL을 조건부으로 바꿨습니다.`,
          unchanged: '',
          suspended: t` AVL이 거래 중지 상태라 바꾸지 않았습니다.`,
          share: t` AVL 배분 비율 합계가 100%를 넘어 AVL 상태는 바꾸지 않았습니다.`,
        }[outcome];
      }
      const guide = () =>
        input.decision === 'approved'
          ? t`양산 납품을 시작할 수 있습니다.`
          : input.decision === 'interim'
            ? t`${koDate(input.interimUntil!)}까지 조건부로 납품할 수 있습니다. 그 전에 보완 요소를 다시 제출해 주세요.`
            : t`${koDate(next.dueDate!)}까지 보완 요소를 다시 제출해 주세요.`;
      await this.mailPpapSupplier(
        tx,
        next,
        () => `[PPAP ${DECISION_LABELS[input.decision]}] ${item.code} ${item.name}`,
        () =>
          t`${next.code} (${item.code} ${item.name}) 판정: ${DECISION_LABELS[input.decision]}\n${guide()}${
            input.comment ? t`\n\n의견: ${input.comment}` : ''
          }${
            rejectedEls.length
              ? t`\n\n보완 필요 요소:\n${input.elements
                  .filter((e) => e.status === 'rejected')
                  .map((e) => `${e.element}. ${tr(PPAP_ELEMENTS[e.element]?.name)} — ${e.comment}`)
                  .join('\n')}`
              : ''
          }\n${this.link('ppap', next.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ppap.review',
        entityType: 'ppap',
        entityId: p.id,
        summary: t`PPAP ${DECISION_LABELS[input.decision]} ${p.code} (${p.round}차): ${supplier.name} ${item.code}${avlNote}`,
        data: { rejected: rejectedEls, interimUntil: input.interimUntil ?? null },
      });
      const detail = await this.ppapDetail(tx, next, actor);
      return { ...detail, notice: avlNote.trim() || null } as PpapDetail;
    });
  }

  async cancelPpap(input: { ppapId: string; reason: string }, actor: Actor): Promise<PpapDetail> {
    requirePermission(actor, 'quality:write');
    return this.db.transaction(async (tx) => {
      const p = await this.lockPpap(tx, input.ppapId);
      if (p.status === 'approved' || p.status === 'cancelled')
        throw invalidState(t`${PPAP_STATUS_LABELS[p.status]} PPAP입니다.`);
      const now = new Date();
      const [next] = (await tx
        .update(ppapSubmissions)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: input.reason, updatedAt: now })
        .where(eq(ppapSubmissions.id, p.id))
        .returning()) as [PpapRow];
      if (p.status !== 'draft') {
        await this.mailPpapSupplier(
          tx,
          next,
          () => t`[PPAP 취소] ${next.code}`,
          () => t`${next.code} 요청을 취소했습니다.\n사유: ${input.reason}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ppap.cancel',
        entityType: 'ppap',
        entityId: p.id,
        summary: t`PPAP 취소 ${p.code}: ${input.reason}`,
      });
      return this.ppapDetail(tx, next, actor);
    });
  }

  async ppapFile(ppapId: string, fileId: string, actor: Actor) {
    requirePermission(actor, 'quality:read');
    return this.ppapFileRow(this.db, ppapId, fileId);
  }

  private async ppapFileRow(db: DbOrTx, ppapId: string, fileId: string) {
    const [row] = await db
      .select({ f: files })
      .from(ppapFiles)
      .innerJoin(files, eq(files.id, ppapFiles.fileId))
      .where(and(eq(ppapFiles.ppapId, ppapId), eq(ppapFiles.fileId, fileId)));
    if (!row) throw notFound(t`PPAP 파일`, fileId);
    return row.f;
  }

  // ================================================================ clock

  /** Hourly: PPAP due and interim-expiry reminders. */
  async tick(day = today()): Promise<{ reminded: number }> {
    let reminded = 0;
    const rows = await this.db
      .select({ id: ppapSubmissions.id })
      .from(ppapSubmissions)
      .where(inArray(ppapSubmissions.status, ['requested', 'interim']));
    for (const { id } of rows) {
      await this.db.transaction(async (tx) => {
        const p = await this.lockPpap(tx, id);
        const item = await this.itemById(tx, p.itemId);
        if (p.status === 'requested' && p.dueDate) {
          const left = daysBetween(day, p.dueDate);
          const stage = left < 0 ? 'due:0' : left <= PPAP_REMINDER_DAYS ? `due:${PPAP_REMINDER_DAYS}` : null;
          if (!stage || p.reminderStage === stage || p.reminderStage === 'due:0') return;
          await tx.update(ppapSubmissions).set({ reminderStage: stage }).where(eq(ppapSubmissions.id, p.id));
          const due = p.dueDate;
          const link = this.link('ppap', p.id);
          await this.mailPpapSupplier(
            tx,
            p,
            () =>
              left < 0
                ? t`[PPAP 기한 초과] ${item.code} ${item.name}`
                : t`[PPAP 기한 ${left}일 전] ${item.code} ${item.name}`,
            () =>
              left < 0
                ? t`${p.code} 제출 기한(${koDate(due)})이 ${-left}일 지났습니다. 즉시 제출해 주세요.\n${link}`
                : t`${p.code} 제출 기한은 ${koDate(due)}입니다.\n${link}`,
          );
          if (left < 0 && p.ownerId) {
            await this.mailUser(
              tx,
              p.ownerId,
              () => t`[PPAP 기한 초과] ${item.code} ${item.name}`,
              () => t`${p.code}: 협력사 제출이 기한(${koDate(due)})을 ${-left}일 넘겼습니다.`,
              'ppap',
              p.id,
            );
          }
          reminded++;
        } else if (p.status === 'interim' && p.interimUntil) {
          const left = daysBetween(day, p.interimUntil);
          const stage =
            left < 0
              ? 'interim:0'
              : left <= PPAP_INTERIM_REMINDER_DAYS
                ? `interim:${PPAP_INTERIM_REMINDER_DAYS}`
                : null;
          if (!stage || p.reminderStage === stage || p.reminderStage === 'interim:0') return;
          await tx.update(ppapSubmissions).set({ reminderStage: stage }).where(eq(ppapSubmissions.id, p.id));
          const until = p.interimUntil;
          const text = () =>
            left < 0
              ? t`${p.code} (${item.code} ${item.name})의 임시 승인이 ${koDate(until)}에 만료되었습니다.`
              : t`${p.code} (${item.code} ${item.name})의 임시 승인이 ${koDate(until)}에 만료됩니다. 보완 요소를 제출해 주세요.`;
          await this.mailPpapSupplier(
            tx,
            p,
            () =>
              left < 0 ? t`[PPAP 임시 승인 만료] ${item.code}` : t`[PPAP 임시 승인 만료 예정] ${item.code}`,
            () => `${text()}\n${this.link('ppap', p.id)}`,
          );
          if (p.ownerId)
            await this.mailUser(
              tx,
              p.ownerId,
              () =>
                left < 0 ? t`[PPAP 임시 승인 만료] ${item.code}` : t`[PPAP 임시 승인 만료 예정] ${item.code}`,
              () => text(),
              'ppap',
              p.id,
            );
          reminded++;
        }
      });
    }
    return { reminded };
  }

  // ================================================================ supplier (portal)

  async portalNcrList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select()
      .from(ncrs)
      .where(and(eq(ncrs.supplierId, supplierId), inArray(ncrs.status, ['issued', 'closed'])))
      .orderBy(desc(ncrs.issuedAt))
      .limit(200);
    const sums = await this.ncrSummaries(this.db, rows);
    return sums.map((s) => ({
      id: s.id,
      code: s.code,
      title: s.title,
      status: s.status,
      statusLabel: s.status === 'issued' ? (s.ack ? t`확인함` : t`확인 필요`) : s.statusLabel,
      item: s.item,
      severity: s.severity,
      severityLabel: s.severityLabel,
      defectTypeLabel: s.defectTypeLabel,
      defectQty: s.defectQty,
      dispositionLabel: s.dispositionLabel,
      issuedAt: s.issuedAt,
      actionNeeded: s.status === 'issued' && !s.ack,
      car: s.car,
    }));
  }

  async portalNcrGet(ncrId: string, actor: Actor, db: DbOrTx = this.db) {
    const supplierId = requireSupplier(actor);
    const ncr = await this.ncrRow(db, ncrId);
    if (ncr.supplierId !== supplierId || !['issued', 'closed'].includes(ncr.status))
      throw notFound(t`부적합 보고서`, ncrId);
    const d = await this.ncrDetail(db, ncr, null);
    return {
      id: d.id,
      code: d.code,
      buyerName: this.opts.companyName,
      title: d.title,
      description: d.description,
      status: d.status,
      statusLabel: d.statusLabel,
      sourceLabel: d.sourceLabel,
      severity: d.severity,
      severityLabel: d.severityLabel,
      defectTypeLabel: d.defectTypeLabel,
      item: d.item,
      po: d.po,
      lotNo: d.lotNo,
      affectedQty: d.affectedQty,
      defectQty: d.defectQty,
      lot: d.lot,
      disposition: d.disposition,
      dispositionLabel: d.dispositionLabel,
      dispositionNote: d.dispositionNote,
      rejectedQty: d.rejectedQty,
      claimAmount: d.claimAmount,
      claimCurrency: d.claimCurrency,
      claimNote: d.claimNote,
      attachments: d.attachments,
      issuedAt: d.issuedAt,
      ack: d.ack,
      car: d.car,
      closedAt: d.closedAt,
      closeComment: d.closeComment,
      canAck: d.status === 'issued' && !d.ack,
    };
  }

  async portalNcrAck(ncrId: string, input: { comment?: string; disputed: boolean }, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const ncr = await this.lockNcr(tx, ncrId);
      if (ncr.supplierId !== supplierId || !['issued', 'closed'].includes(ncr.status))
        throw notFound(t`부적합 보고서`, ncrId);
      if (ncr.status !== 'issued') throw invalidState(t`종결된 부적합 보고서입니다.`);
      if (ncr.ackAt) throw invalidState(t`이미 확인했습니다.`);
      if (input.disputed && (input.comment ?? '').trim().length < 5)
        throw new DomainError('VALIDATION', t`이의를 제기하려면 사유를 5자 이상 적어 주세요.`);
      const now = new Date();
      await tx
        .update(ncrs)
        .set({
          ackAt: now,
          ackBy: actor.userId,
          ackComment: input.comment ?? null,
          disputed: input.disputed,
          updatedAt: now,
        })
        .where(eq(ncrs.id, ncr.id));
      const supplier = await this.supplierById(tx, supplierId);
      if (ncr.ownerId) {
        const comment = input.comment ? `\n\n${input.comment}` : '';
        await this.mailUser(
          tx,
          ncr.ownerId,
          () =>
            input.disputed
              ? t`[부적합 이의] ${supplier.name} ${ncr.code}`
              : t`[부적합 확인] ${supplier.name} ${ncr.code}`,
          () =>
            input.disputed
              ? t`${supplier.name}이(가) ${ncr.code} "${ncr.title}"을(를) 확인하고 이의를 제기했습니다.${comment}`
              : t`${supplier.name}이(가) ${ncr.code} "${ncr.title}"을(를) 확인했습니다.${comment}`,
          'ncr',
          ncr.id,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: input.disputed ? 'ncr.dispute' : 'ncr.ack',
        entityType: 'ncr',
        entityId: ncr.id,
        summary: input.disputed
          ? t`부적합 이의 제기 ${ncr.code} (${supplier.name})`
          : t`부적합 확인 ${ncr.code} (${supplier.name})`,
        data: { comment: input.comment ?? null },
      });
      return this.portalNcrGet(ncr.id, actor, tx);
    });
  }

  async portalNcrFile(ncrId: string, fileId: string, actor: Actor) {
    await this.portalNcrGet(ncrId, actor);
    return this.ncrAttachmentFile(ncrId, fileId);
  }

  /** Content of an NCR attachment for the supplier (issued or closed reports only). */
  async portalNcrOpen(ncrId: string, fileId: string, actor: Actor) {
    const f = await this.portalNcrFile(ncrId, fileId, actor);
    return this.store.read(this.db, f.id);
  }

  async portalPpapList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select()
      .from(ppapSubmissions)
      .where(and(eq(ppapSubmissions.supplierId, supplierId), ne(ppapSubmissions.status, 'draft')))
      .orderBy(desc(ppapSubmissions.requestedAt))
      .limit(200);
    const sums = await this.ppapSummaries(this.db, rows);
    return sums.map((s) => ({
      ...s,
      owner: null,
      statusLabel: PPAP_PORTAL_STATUS_LABELS[s.status],
      actionNeeded:
        s.status === 'requested' || (s.status === 'interim' && s.progress.accepted < s.progress.total),
    }));
  }

  async portalPpapGet(ppapId: string, actor: Actor, db: DbOrTx = this.db) {
    const supplierId = requireSupplier(actor);
    const p = await this.ppapRow(db, ppapId);
    if (p.supplierId !== supplierId || p.status === 'draft') throw notFound('PPAP', ppapId);
    const d = await this.ppapDetail(db, p, null);
    const open = p.status === 'requested' || p.status === 'interim';
    return {
      ...d,
      buyerName: this.opts.companyName,
      owner: null,
      decidedBy: null,
      avl: null,
      statusLabel: PPAP_PORTAL_STATUS_LABELS[p.status],
      reviews: d.reviews.map((r) => ({ ...r, decidedBy: null })),
      can: undefined,
      canEdit: open,
      canSubmit: open && d.elements.some((e) => e.status === 'pending' || e.status === 'rejected'),
    };
  }

  async portalPpapUpload(
    ppapId: string,
    element: number,
    file: { data: Buffer; name: string },
    actor: Actor,
  ) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const p = await this.portalPpapRow(tx, ppapId, supplierId);
      const el = await this.editableElement(tx, p, element);
      const stored = await this.store.put(tx, {
        data: file.data,
        name: file.name,
        uploadedBy: actor.userId,
        allowed: ATTACHMENT_TYPES,
      });
      await tx.insert(ppapFiles).values({
        ppapId: p.id,
        element: el.element,
        fileId: stored.id,
        round: p.round,
        uploadedBy: actor.userId,
      });
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ppap.upload',
        entityType: 'ppap',
        entityId: p.id,
        summary: t`PPAP 자료 업로드 ${p.code} 요소 ${element}: ${stored.originalName}`,
      });
      return this.portalPpapGet(p.id, actor, tx);
    });
  }

  async portalPpapRemoveFile(ppapId: string, fileId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const p = await this.portalPpapRow(tx, ppapId, supplierId);
      const [f] = await tx
        .select()
        .from(ppapFiles)
        .where(and(eq(ppapFiles.ppapId, p.id), eq(ppapFiles.fileId, fileId)));
      if (!f) throw notFound(t`PPAP 파일`, fileId);
      if (f.round !== p.round) throw invalidState(t`이전 차수에 제출한 파일은 지울 수 없습니다.`);
      await this.editableElement(tx, p, f.element);
      await tx.delete(ppapFiles).where(eq(ppapFiles.id, f.id));
      return this.portalPpapGet(p.id, actor, tx);
    });
  }

  async portalPpapNote(ppapId: string, element: number, note: string | null, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const p = await this.portalPpapRow(tx, ppapId, supplierId);
      const el = await this.editableElement(tx, p, element);
      await tx
        .update(ppapElements)
        .set({ note: note || null })
        .where(eq(ppapElements.id, el.id));
      return this.portalPpapGet(p.id, actor, tx);
    });
  }

  /** Submits the open elements: each needs a file of this round, or a note for physical items. */
  async portalPpapSubmit(ppapId: string, input: { note?: string }, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const p = await this.portalPpapRow(tx, ppapId, supplierId);
      const els = await tx.select().from(ppapElements).where(eq(ppapElements.ppapId, p.id));
      const open = els.filter((e) => e.status === 'pending' || e.status === 'rejected');
      if (!open.length) throw invalidState(t`제출할 요소가 없습니다.`);
      const fileRows = await tx
        .select({ element: ppapFiles.element })
        .from(ppapFiles)
        .where(and(eq(ppapFiles.ppapId, p.id), eq(ppapFiles.round, p.round)));
      const withFile = new Set(fileRows.map((f) => f.element));
      const missing = open.filter(
        (e) => !withFile.has(e.element) && !(PPAP_ELEMENTS[e.element]?.physical && e.note),
      );
      if (missing.length) {
        throw new DomainError(
          'VALIDATION',
          t`자료가 없는 요소가 있습니다: ${missing
            .map(
              (e) =>
                t`${e.element}. ${tr(PPAP_ELEMENTS[e.element]?.name)}${PPAP_ELEMENTS[e.element]?.physical ? t` (실물은 발송 내역 메모)` : ''}`,
            )
            .join(', ')}`,
        );
      }
      const now = new Date();
      await tx
        .update(ppapElements)
        .set({ status: 'submitted', submittedAt: now })
        .where(
          and(
            eq(ppapElements.ppapId, p.id),
            inArray(
              ppapElements.id,
              open.map((e) => e.id),
            ),
          ),
        );
      const [next] = (await tx
        .update(ppapSubmissions)
        .set({
          status: 'submitted',
          submittedAt: now,
          submittedBy: actor.userId,
          submitNote: input.note ?? null,
          reminderStage: null,
          updatedAt: now,
        })
        .where(eq(ppapSubmissions.id, p.id))
        .returning()) as [PpapRow];
      const supplier = await this.supplierById(tx, supplierId);
      const item = await this.itemById(tx, p.itemId);
      if (p.ownerId) {
        await this.mailUser(
          tx,
          p.ownerId,
          () => t`[PPAP 제출] ${supplier.name} ${item.code} ${item.name}`,
          () =>
            t`${supplier.name}이(가) ${p.code} ${p.round}차 자료 ${open.length}개 요소를 제출했습니다. 품질 화면에서 검토해 주세요.${
              input.note ? `\n\n${input.note}` : ''
            }`,
          'ppap',
          p.id,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'ppap.submit',
        entityType: 'ppap',
        entityId: p.id,
        summary: t`PPAP 제출 ${p.code} ${p.round}차 (${supplier.name}): 요소 ${open.map((e) => e.element).join(', ')}`,
      });
      return this.portalPpapGet(next.id, actor, tx);
    });
  }

  async portalPpapOpen(ppapId: string, fileId: string, actor: Actor) {
    await this.portalPpapGet(ppapId, actor);
    const f = await this.ppapFileRow(this.db, ppapId, fileId);
    return this.store.read(this.db, f.id);
  }

  // ================================================================ internals: views

  private async planViews(db: DbOrTx, rows: PlanRow[]): Promise<InspectionPlanView[]> {
    if (!rows.length) return [];
    const itemMap = await this.itemMap(
      db,
      rows.map((r) => r.itemId),
    );
    const supMap = await this.supplierMap(
      db,
      rows.flatMap((r) => (r.supplierId ? [r.supplierId] : [])),
    );
    const userMap = await this.userNames(
      db,
      rows.flatMap((r) => (r.updatedBy ? [r.updatedBy] : [])),
    );
    return rows.map((r) => ({
      id: r.id,
      item: itemMap.get(r.itemId)!,
      supplier: r.supplierId ? (supMap.get(r.supplierId) ?? null) : null,
      mode: r.mode,
      modeLabel: INSPECTION_MODE_LABELS[r.mode],
      aql: r.aql,
      sampleSize: r.sampleSize,
      acceptNo: r.acceptNo,
      characteristics: r.characteristics,
      note: r.note,
      active: r.active,
      revision: r.revision,
      updatedBy: r.updatedBy ? (userMap.get(r.updatedBy) ?? null) : null,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  private async lotSummaries(db: DbOrTx, rows: LotRow[]): Promise<LotSummary[]> {
    if (!rows.length) return [];
    const itemMap = await this.itemMap(
      db,
      rows.map((r) => r.itemId),
    );
    const supMap = await this.supplierMap(
      db,
      rows.map((r) => r.supplierId),
    );
    const userMap = await this.userNames(
      db,
      rows.flatMap((r) => (r.inspectedBy ? [r.inspectedBy] : [])),
    );
    const pos = await db
      .select({ id: purchaseOrders.id, code: purchaseOrders.code })
      .from(purchaseOrders)
      .where(inArray(purchaseOrders.id, [...new Set(rows.map((r) => r.poId))]));
    const lines = await db
      .select({ id: poLines.id, lineNo: poLines.lineNo })
      .from(poLines)
      .where(inArray(poLines.id, [...new Set(rows.map((r) => r.poLineId))]));
    const receipts = await db
      .select({ id: goodsReceipts.id, code: goodsReceipts.code })
      .from(goodsReceipts)
      .where(inArray(goodsReceipts.id, [...new Set(rows.map((r) => r.receiptId))]));
    const ncrIds = rows.flatMap((r) => (r.ncrId ? [r.ncrId] : []));
    const ncrRows = ncrIds.length
      ? await db
          .select({ id: ncrs.id, code: ncrs.code, status: ncrs.status, disposition: ncrs.disposition })
          .from(ncrs)
          .where(inArray(ncrs.id, ncrIds))
      : [];
    const day = today();
    return rows.map((r) => {
      const n = ncrRows.find((x) => x.id === r.ncrId);
      return {
        id: r.id,
        code: r.code,
        status: r.status,
        statusLabel: INSPECTION_LOT_STATUS_LABELS[r.status],
        supplier: supMap.get(r.supplierId)!,
        item: itemMap.get(r.itemId)!,
        po: {
          id: r.poId,
          code: pos.find((p) => p.id === r.poId)?.code ?? '',
          lineNo: lines.find((l) => l.id === r.poLineId)?.lineNo ?? 0,
        },
        receiptCode: receipts.find((g) => g.id === r.receiptId)?.code ?? '',
        lotNo: r.lotNo,
        lotQty: r.lotQty,
        receivedOn: r.receivedOn,
        sampling: r.sampling,
        defects: r.defects,
        inspectedAt: r.inspectedAt?.toISOString() ?? null,
        inspectedBy: r.inspectedBy ? (userMap.get(r.inspectedBy) ?? null) : null,
        waitingDays: r.status === 'pending' ? Math.max(0, daysBetween(r.receivedOn, day)) : null,
        ncr: n ? { id: n.id, code: n.code, status: n.status, disposition: n.disposition } : null,
      };
    });
  }

  private async ncrSummaries(db: DbOrTx, rows: NcrRow[]): Promise<NcrSummary[]> {
    if (!rows.length) return [];
    const itemMap = await this.itemMap(
      db,
      rows.flatMap((r) => (r.itemId ? [r.itemId] : [])),
    );
    const supMap = await this.supplierMap(
      db,
      rows.map((r) => r.supplierId),
    );
    const userMap = await this.userNames(
      db,
      rows.flatMap((r) => [r.ownerId, r.ackBy].filter((x): x is string => !!x)),
    );
    const carIds = rows.flatMap((r) => (r.carId ? [r.carId] : []));
    const carRows = carIds.length ? await this.carStates(db, carIds) : [];
    return rows.map((r) => {
      const car = carRows.find((c) => c.id === r.carId);
      return {
        id: r.id,
        code: r.code,
        source: r.source,
        sourceLabel: NCR_SOURCE_LABELS[r.source],
        status: r.status,
        statusLabel: NCR_STATUS_LABELS[r.status],
        title: r.title,
        supplier: supMap.get(r.supplierId)!,
        item: r.itemId ? (itemMap.get(r.itemId) ?? null) : null,
        severity: r.severity,
        severityLabel: CAR_SEVERITY_LABELS[r.severity],
        defectType: r.defectType,
        defectTypeLabel: NCR_DEFECT_TYPE_LABELS[r.defectType],
        affectedQty: r.affectedQty,
        defectQty: r.defectQty,
        disposition: r.disposition,
        dispositionLabel: r.disposition ? NCR_DISPOSITION_LABELS[r.disposition] : null,
        owner: r.ownerId ? (userMap.get(r.ownerId) ?? null) : null,
        createdAt: r.createdAt.toISOString(),
        issuedAt: r.issuedAt?.toISOString() ?? null,
        ack: r.ackAt
          ? {
              at: r.ackAt.toISOString(),
              by: r.ackBy ? (userMap.get(r.ackBy) ?? null) : null,
              comment: r.ackComment,
              disputed: r.disputed,
            }
          : null,
        car: car
          ? {
              id: car.id,
              code: car.code,
              status: car.status,
              statusLabel: CAR_STATUS_LABELS[car.status as never],
            }
          : null,
      };
    });
  }

  private async ncrDetail(db: DbOrTx, r: NcrRow, actor: Actor | null): Promise<NcrDetail> {
    const [s] = await this.ncrSummaries(db, [r]);
    const [po] = r.poId
      ? await db
          .select({ id: purchaseOrders.id, code: purchaseOrders.code })
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, r.poId))
      : [];
    const [lot] = r.inspectionLotId
      ? await db.select().from(inspectionLots).where(eq(inspectionLots.id, r.inspectionLotId))
      : [];
    const atts = await db
      .select({ a: ncrAttachments, f: files })
      .from(ncrAttachments)
      .innerJoin(files, eq(files.id, ncrAttachments.fileId))
      .where(eq(ncrAttachments.ncrId, r.id))
      .orderBy(asc(ncrAttachments.createdAt));
    const [by] = r.dispositionedBy
      ? await db.select({ name: users.name }).from(users).where(eq(users.id, r.dispositionedBy))
      : [];
    const live = r.status === 'open' || r.status === 'issued';
    const perms = actor?.permissions;
    return {
      ...s!,
      description: r.description,
      lotNo: r.lotNo,
      po: po ?? null,
      lot: lot
        ? {
            id: lot.id,
            code: lot.code,
            lotQty: lot.lotQty,
            sampling: lot.sampling,
            defects: lot.defects,
            characteristics: lot.characteristics,
            results: lot.results,
          }
        : null,
      rejectedQty: r.rejectedQty,
      dispositionNote: r.dispositionNote,
      dispositionedAt: r.dispositionedAt?.toISOString() ?? null,
      dispositionedBy: by?.name ?? null,
      claimAmount: r.claimAmount,
      claimCurrency: r.claimCurrency,
      claimNote: r.claimNote,
      attachments: atts.map(({ a, f }) => ({
        id: a.id,
        fileId: f.id,
        name: f.originalName,
        size: f.size,
        contentType: f.contentType,
        createdAt: a.createdAt.toISOString(),
      })),
      closedAt: r.closedAt?.toISOString() ?? null,
      closeComment: r.closeComment,
      cancelReason: r.cancelReason,
      can: {
        edit: live && !!perms?.has('quality:write'),
        dispose: live && !r.disposition && !!perms?.has('quality:manage'),
        issue: r.status === 'open' && !!perms?.has('quality:write'),
        close:
          live &&
          !!perms?.has('quality:write') &&
          (!r.inspectionLotId || !!r.disposition) &&
          (!s!.car || ['closed', 'cancelled'].includes(s!.car.status)),
        cancel: live && !r.inspectionLotId && !!perms?.has('quality:write'),
        attach: live && !!perms?.has('quality:write'),
      },
    };
  }

  private async ppapSummaries(db: DbOrTx, rows: PpapRow[]): Promise<PpapSummary[]> {
    if (!rows.length) return [];
    const itemMap = await this.itemMap(
      db,
      rows.map((r) => r.itemId),
    );
    const supMap = await this.supplierMap(
      db,
      rows.map((r) => r.supplierId),
    );
    const userMap = await this.userNames(
      db,
      rows.flatMap((r) => (r.ownerId ? [r.ownerId] : [])),
    );
    const els = await db
      .select({ ppapId: ppapElements.ppapId, status: ppapElements.status })
      .from(ppapElements)
      .where(
        inArray(
          ppapElements.ppapId,
          rows.map((r) => r.id),
        ),
      );
    const day = today();
    return rows.map((r) => {
      const mine = els.filter((e) => e.ppapId === r.id);
      const late = r.status === 'requested' && r.dueDate ? daysBetween(r.dueDate, day) : 0;
      const it = itemMap.get(r.itemId)!;
      return {
        id: r.id,
        code: r.code,
        supplier: supMap.get(r.supplierId)!,
        item: { id: it.id, code: it.code, name: it.name },
        level: r.level,
        levelLabel: PPAP_LEVEL_LABELS[r.level] ?? t`${r.level}수준`,
        reason: r.reason,
        reasonLabel: PPAP_REASON_LABELS[r.reason],
        status: r.status,
        statusLabel: PPAP_STATUS_LABELS[r.status],
        round: r.round,
        dueDate: r.dueDate,
        overdueDays: late > 0 ? late : null,
        interimUntil: r.interimUntil,
        progress: {
          submitted: mine.filter((e) => e.status !== 'pending').length,
          accepted: mine.filter((e) => e.status === 'accepted').length,
          total: mine.length,
        },
        owner: r.ownerId ? (userMap.get(r.ownerId) ?? null) : null,
        requestedAt: r.requestedAt?.toISOString() ?? null,
        submittedAt: r.submittedAt?.toISOString() ?? null,
      };
    });
  }

  private async ppapDetail(db: DbOrTx, r: PpapRow, actor: Actor | null): Promise<PpapDetail> {
    const [s] = await this.ppapSummaries(db, [r]);
    const els = await db
      .select()
      .from(ppapElements)
      .where(eq(ppapElements.ppapId, r.id))
      .orderBy(asc(ppapElements.element));
    const fileRows = await db
      .select({ pf: ppapFiles, f: files })
      .from(ppapFiles)
      .innerJoin(files, eq(files.id, ppapFiles.fileId))
      .where(eq(ppapFiles.ppapId, r.id))
      .orderBy(asc(ppapFiles.createdAt));
    const reviews = await db
      .select({ rv: ppapReviews, by: users.name })
      .from(ppapReviews)
      .leftJoin(users, eq(users.id, ppapReviews.decidedBy))
      .where(eq(ppapReviews.ppapId, r.id))
      .orderBy(asc(ppapReviews.createdAt));
    const [decider] = r.decidedBy
      ? await db.select({ name: users.name }).from(users).where(eq(users.id, r.decidedBy))
      : [];
    const [avl] = await db
      .select({ status: avlEntries.status, validTo: avlEntries.validTo })
      .from(avlEntries)
      .where(and(eq(avlEntries.itemId, r.itemId), eq(avlEntries.supplierId, r.supplierId)));
    const perms = actor?.permissions;
    return {
      ...s!,
      drawingRevision: r.drawingRevision,
      requestNote: r.requestNote,
      submitNote: r.submitNote,
      decisionComment: r.decisionComment,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decidedBy: decider?.name ?? null,
      cancelReason: r.cancelReason,
      elements: els.map((e) => ({
        element: e.element,
        name: tr(PPAP_ELEMENTS[e.element]?.name) ?? t`요소 ${e.element}`,
        physical: !!PPAP_ELEMENTS[e.element]?.physical,
        status: e.status,
        statusLabel: PPAP_ELEMENT_STATUS_LABELS[e.status],
        note: e.note,
        comment: e.comment,
        submittedAt: e.submittedAt?.toISOString() ?? null,
        files: fileRows
          .filter((x) => x.pf.element === e.element)
          .map(({ pf, f }) => ({
            id: pf.id,
            fileId: f.id,
            name: f.originalName,
            size: f.size,
            round: pf.round,
            createdAt: pf.createdAt.toISOString(),
          })),
      })),
      reviews: reviews.map(({ rv, by }) => ({
        round: rv.round,
        decision: rv.decision,
        decisionLabel: DECISION_LABELS[rv.decision],
        comment: rv.comment,
        elements: rv.elements,
        interimUntil: rv.interimUntil,
        decidedBy: by ?? null,
        createdAt: rv.createdAt.toISOString(),
      })),
      avl: avl
        ? { status: avl.status, statusLabel: AVL_STATUS_LABELS[avl.status], validTo: avl.validTo }
        : null,
      can: {
        edit: (r.status === 'draft' || r.status === 'requested') && !!perms?.has('quality:write'),
        request: r.status === 'draft' && !!perms?.has('quality:write'),
        review: r.status === 'submitted' && !!perms?.has('quality:manage'),
        cancel: r.status !== 'approved' && r.status !== 'cancelled' && !!perms?.has('quality:write'),
      },
    };
  }

  // ================================================================ internals: rows

  private async insertNcr(
    tx: DbOrTx,
    v: Omit<typeof ncrs.$inferInsert, 'id' | 'code' | 'ownerId'>,
    actor: Actor,
  ): Promise<NcrRow> {
    const code = await nextNumber(tx, 'ncr', {
      prefix: 'NCR',
      period: String(new Date().getFullYear()),
      pad: 5,
    });
    const [row] = (await tx
      .insert(ncrs)
      .values({ ...v, code, ownerId: actor.userId })
      .returning()) as [NcrRow];
    await appendAudit(tx, {
      ...actor.audit,
      action: 'ncr.create',
      entityType: 'ncr',
      entityId: row.id,
      summary: t`부적합 보고서 ${code} (${NCR_SOURCE_LABELS[row.source]}): ${row.title}`,
    });
    return row;
  }

  private async effectivePlan(
    db: DbOrTx,
    itemId: string,
    supplierId: string | null,
  ): Promise<PlanRow | null> {
    const rows = await db
      .select()
      .from(inspectionPlans)
      .where(
        and(
          eq(inspectionPlans.itemId, itemId),
          supplierId
            ? or(isNull(inspectionPlans.supplierId), eq(inspectionPlans.supplierId, supplierId))
            : isNull(inspectionPlans.supplierId),
        ),
      );
    return rows.find((r) => r.supplierId !== null) ?? rows.find((r) => r.supplierId === null) ?? null;
  }

  private async editableElement(tx: DbOrTx, p: PpapRow, element: number) {
    if (p.status !== 'requested' && p.status !== 'interim')
      throw invalidState(t`${PPAP_PORTAL_STATUS_LABELS[p.status]} 상태에서는 자료를 고칠 수 없습니다.`);
    const [el] = await tx
      .select()
      .from(ppapElements)
      .where(and(eq(ppapElements.ppapId, p.id), eq(ppapElements.element, element)));
    if (!el) throw notFound(t`PPAP 요소`, String(element));
    if (el.status !== 'pending' && el.status !== 'rejected')
      throw invalidState(t`요소 ${element}은(는) ${PPAP_ELEMENT_STATUS_LABELS[el.status]} 상태입니다.`);
    return el;
  }

  private async portalPpapRow(tx: DbOrTx, id: string, supplierId: string) {
    const p = await this.lockPpap(tx, id);
    if (p.supplierId !== supplierId || p.status === 'draft') throw notFound('PPAP', id);
    return p;
  }

  private async carState(db: DbOrTx, carId: string | null) {
    if (!carId) return null;
    return (await this.carStates(db, [carId]))[0] ?? null;
  }

  private async carStates(db: DbOrTx, ids: string[]) {
    return db
      .select({ id: correctiveActions.id, code: correctiveActions.code, status: correctiveActions.status })
      .from(correctiveActions)
      .where(inArray(correctiveActions.id, ids));
  }

  /** Looks a lot up by id or by its code (IL-2026-00001). */
  private async lotRow(db: DbOrTx, ref: string) {
    const [r] = await db
      .select()
      .from(inspectionLots)
      .where(
        /^[0-9a-f-]{36}$/i.test(ref)
          ? eq(inspectionLots.id, ref)
          : eq(inspectionLots.code, ref.toUpperCase()),
      )
      .limit(1);
    if (!r) throw notFound(t`검사 로트`, ref);
    return r;
  }

  private async lockLot(db: DbOrTx, id: string) {
    const [r] = await db
      .select()
      .from(inspectionLots)
      .where(eq(inspectionLots.id, id))
      .for('update')
      .limit(1);
    if (!r) throw notFound(t`검사 로트`, id);
    return r;
  }

  private async ncrRow(db: DbOrTx, id: string) {
    const [r] = await db.select().from(ncrs).where(eq(ncrs.id, id)).limit(1);
    if (!r) throw notFound(t`부적합 보고서`, id);
    return r;
  }

  private async lockNcr(db: DbOrTx, id: string) {
    const [r] = await db.select().from(ncrs).where(eq(ncrs.id, id)).for('update').limit(1);
    if (!r) throw notFound(t`부적합 보고서`, id);
    return r;
  }

  private async ppapRow(db: DbOrTx, id: string) {
    const [r] = await db.select().from(ppapSubmissions).where(eq(ppapSubmissions.id, id)).limit(1);
    if (!r) throw notFound('PPAP', id);
    return r;
  }

  private async lockPpap(db: DbOrTx, id: string) {
    const [r] = await db
      .select()
      .from(ppapSubmissions)
      .where(eq(ppapSubmissions.id, id))
      .for('update')
      .limit(1);
    if (!r) throw notFound('PPAP', id);
    return r;
  }

  private async itemRow(db: DbOrTx, ref: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const [i] = await db
      .select()
      .from(items)
      .where(isUuid ? eq(items.id, ref) : eq(items.code, ref.toUpperCase()))
      .limit(1);
    if (!i) throw notFound(t`품목`, ref);
    return i;
  }

  private async itemById(db: DbOrTx, id: string) {
    const [i] = await db.select().from(items).where(eq(items.id, id)).limit(1);
    if (!i) throw notFound(t`품목`, id);
    return i;
  }

  private async supplierRow(db: DbOrTx, ref: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const [s] = await db
      .select()
      .from(suppliers)
      .where(isUuid ? eq(suppliers.id, ref) : eq(suppliers.code, ref.toUpperCase()))
      .limit(1);
    if (!s) throw notFound(t`협력사`, ref);
    return s;
  }

  private async supplierById(db: DbOrTx, id: string) {
    const [s] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!s) throw notFound(t`협력사`, id);
    return s;
  }

  private async itemMap(db: DbOrTx, ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map<string, Ref & { uom: string }>();
    const rows = await db
      .select({ id: items.id, code: items.code, name: items.name, uom: items.uom })
      .from(items)
      .where(inArray(items.id, uniq));
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async supplierMap(db: DbOrTx, ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map<string, Ref>();
    const rows = await db
      .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
      .from(suppliers)
      .where(inArray(suppliers.id, uniq));
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async userNames(db: DbOrTx, ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map<string, string>();
    const rows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, uniq));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  // ================================================================ internals: mail

  private link(kind: 'ncr' | 'ppap', id: string) {
    return `${this.opts.portalUrl}/portal/?${kind}=${id}`;
  }

  private async supplierRecipients(db: DbOrTx, supplierId: string) {
    const rows = await db
      .select({ email: users.email })
      .from(users)
      .where(
        and(eq(users.supplierId, supplierId), eq(users.status, 'active'), ne(users.userType, 'internal')),
      );
    return rows.map((r) => r.email);
  }

  private async mailSupplier(tx: DbOrTx, ncr: NcrRow, subject: MailText, body: MailText) {
    for (const to of await this.supplierRecipients(tx, ncr.supplierId)) {
      await queueMail(tx, { to, subject, body, relatedType: 'ncr', relatedId: ncr.id });
    }
  }

  private async mailPpapSupplier(tx: DbOrTx, p: PpapRow, subject: MailText, body: MailText) {
    for (const to of await this.supplierRecipients(tx, p.supplierId)) {
      await queueMail(tx, { to, subject, body, relatedType: 'ppap', relatedId: p.id });
    }
  }

  private async mailUser(
    tx: DbOrTx,
    userId: string,
    subject: MailText,
    body: MailText,
    relatedType: string,
    relatedId: string,
  ) {
    const [u] = await tx
      .select({ email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    if (u?.status !== 'active') return;
    await queueMail(tx, { to: u.email, subject, body, relatedType, relatedId });
  }
}

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}

function normElements(list: number[]): number[] {
  const set = new Set(list);
  set.add(18); // The part submission warrant is always required.
  return [...set].filter((e) => PPAP_ELEMENTS[e]).sort((a, b) => a - b);
}

function fmt(n: number) {
  return n.toLocaleString(intlLocale(), { maximumFractionDigits: 6 });
}

export const aqlText = (a: number | null) =>
  a === null ? '-' : Number.isInteger(a) ? a.toFixed(1) : String(a);

export function samplingText(s: SamplingPlan): string {
  if (s.mode === 'full') return t`전수 검사 ${fmt(s.sampleSize)}개`;
  return s.mode === 'aql'
    ? t`AQL ${aqlText(s.aql)} (${s.codeLetter}) 샘플 ${fmt(s.sampleSize)}개, 합격 판정 ${s.accept} / 불합격 판정 ${s.reject}`
    : t`고정 샘플 샘플 ${fmt(s.sampleSize)}개, 합격 판정 ${s.accept} / 불합격 판정 ${s.reject}`;
}

function specText(c: InspectionCharacteristic) {
  if (c.kind !== 'measure') return '';
  const unit = c.unit ? ` ${c.unit}` : '';
  if (c.lsl != null && c.usl != null) return ` [${fmt(c.lsl)}~${fmt(c.usl)}${unit}]`;
  if (c.lsl != null) return ` [≥ ${fmt(c.lsl)}${unit}]`;
  return ` [≤ ${fmt(c.usl!)}${unit}]`;
}

function dispositionGuide(d: NcrDisposition): string {
  return {
    return: t`\n불합격 로트 전량을 회수하고 대체품을 납품해 주세요.`,
    sort: t`\n선별에서 나온 불량품을 회수하고 같은 수량을 대체 납품해 주세요.`,
    rework: t`\n수리·재작업 후 사용합니다. 비용은 별도로 청구될 수 있습니다.`,
    use_as_is: t`\n이번에 한해 그대로 사용합니다(특채). 재발하지 않도록 조치해 주세요.`,
    scrap: t`\n불합격 로트는 폐기합니다. 같은 수량을 대체 납품해 주세요.`,
  }[d];
}
