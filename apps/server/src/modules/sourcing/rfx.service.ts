import { createHash } from 'node:crypto';
import {
  bomHeaders,
  costBreakdowns,
  type Db,
  type DbOrTx,
  items,
  rfxAwards,
  rfxEvents,
  rfxLines,
  rfxMessages,
  rfxQuoteLines,
  rfxQuotes,
  rfxRounds,
  rfxSuppliers,
  suppliers,
  uoms,
  users,
} from '@zaidentia/db';
import {
  APPROVAL_STATUS_LABELS,
  type CostCategory,
  type Page,
  type PortalQuoteInput,
  RFX_CODE_PREFIX,
  RFX_COST_MODE_LABELS,
  RFX_PORTAL_STATUS_LABELS,
  RFX_STATUS_LABELS,
  RFX_SUPPLIER_STATUS_LABELS,
  RFX_TYPE_LABELS,
  type RfxAwardProposalInput,
  type RfxCostMode,
  type RfxCreateInput,
  type RfxLineInput,
  type RfxListInput,
  type RfxStatus,
  type RfxSupplierStatus,
  type RfxType,
  type RfxUpdateInput,
  type SupplierStatus,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, ilike, inArray, lte, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { type MailText, queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import type { ApprovalRequestRow, ApprovalService } from '../approvals/approval.service.js';
import type { AvlService } from '../masterdata/avl.service.js';
import type { BomService } from '../masterdata/bom.service.js';
import { escapeLike } from '../masterdata/suppliers.service.js';
import { checkAgainstPrice, pctDiff, summarize } from '../pricing/cost.js';
import type { PriceService } from '../pricing/price.service.js';

type RfxRow = typeof rfxEvents.$inferSelect;

export const RFX_AWARD = 'rfx_award';

/** Supplier states that may be invited: approved suppliers only, except for an RFI. */
const ELIGIBLE: Record<RfxType, SupplierStatus[]> = {
  rfi: ['prospect', 'pending', 'approved'],
  rfq: ['approved'],
  rfp: ['approved'],
};

export interface RfxSummary {
  id: string;
  code: string;
  rfxType: RfxType;
  typeLabel: string;
  title: string;
  status: RfxStatus;
  statusLabel: string;
  currency: string;
  currentRound: number;
  dueAt: string | null;
  lineCount: number;
  supplierCount: number;
  respondedCount: number;
  owner: string | null;
  createdAt: string;
}

export interface RfxLineView {
  id: string;
  lineNo: number;
  item: { id: string; code: string; name: string; spec: string | null };
  qty: number;
  uom: string;
  needBy: string | null;
  targetPrice: number | null;
  note: string | null;
}

export interface RfxDetail extends RfxSummary {
  description: string | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  sealed: boolean;
  costBreakdown: RfxCostMode;
  costBreakdownLabel: string;
  sourceBom: { id: string; itemCode: string; revision: string } | null;
  lines: RfxLineView[];
  rounds: Array<{
    round: number;
    dueAt: string;
    message: string | null;
    closedAt: string | null;
    openedAt: string | null;
    openedBy: string | null;
  }>;
  suppliers: Array<{
    supplier: { id: string; code: string; name: string; status: SupplierStatus };
    status: RfxSupplierStatus;
    statusLabel: string;
    source: 'avl' | 'manual';
    activeRound: number;
    inCurrentRound: boolean;
    declineReason: string | null;
    /** Latest quote; amounts only once its round is opened (or the RFx is not sealed). */
    quote: { round: number; revision: number; submittedAt: string; totalAmount: number | null } | null;
  }>;
  messages: Array<{
    id: string;
    parentId: string | null;
    authorType: 'buyer' | 'supplier';
    supplier: { id: string; name: string } | null;
    authorName: string | null;
    body: string;
    isPublic: boolean;
    createdAt: string;
    answered: boolean;
  }>;
  awards: Array<{
    lineNo: number;
    itemCode: string;
    supplier: { id: string; name: string };
    qty: number;
    unitPrice: number;
    amount: number;
    status: 'proposed' | 'awarded' | 'rejected';
  }>;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  /** Current round's quote contents are hidden from buyers. */
  sealedNow: boolean;
  canOpen: boolean;
  /** What the caller may do (the view hides the rest). */
  can: { write: boolean; open: boolean; award: boolean };
  unansweredQuestions: number;
}

export interface ComparisonCell {
  supplierId: string;
  round: number;
  noBid: boolean;
  unitPrice: number | null;
  amount: number | null;
  leadTimeDays: number | null;
  moq: number | null;
  toolingCost: number | null;
  /** unit price × max(qty, MOQ) + one-time cost: what the line really costs from this supplier. */
  tco: number | null;
  rank: number | null;
  vsTargetPct: number | null;
  prevRoundPrice: number | null;
  remark: string | null;
  quoteLineId: string | null;
  /** Difference of the unit price to the internal should-cost. */
  vsShouldCostPct: number | null;
  hasCostBreakdown: boolean;
}

export interface Comparison {
  rfx: RfxSummary;
  openedRounds: number[];
  suppliers: Array<{
    supplierId: string;
    code: string;
    name: string;
    round: number;
    submittedAt: string;
    validUntil: string | null;
    paymentTerms: string | null;
    note: string | null;
    total: number;
    tco: number;
    linesBid: number;
    avgLeadTimeDays: number | null;
  }>;
  lines: Array<{
    lineId: string;
    lineNo: number;
    item: { id: string; code: string; name: string };
    qty: number;
    uom: string;
    targetPrice: number | null;
    /** Lowest current price in the price master (any supplier). */
    currentPrice: { unitPrice: number; supplierName: string } | null;
    shouldCost: number | null;
    cells: ComparisonCell[];
  }>;
  recommendation: {
    perLine: Array<{ lineId: string; lineNo: number; supplierId: string; unitPrice: number; tco: number }>;
    perLineTotal: number;
    singleSupplier: { supplierId: string; name: string; tco: number } | null;
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * RFI/RFQ/RFP (ADR-0009): draft → published → closed (deadline) → opened → [next round]* →
 * awarding (approval) → awarded. Quotes of a sealed RFx are invisible to buyers until the round
 * is opened by someone with rfx:open; suppliers never see each other or the target price.
 */
export class RfxService {
  constructor(
    private readonly db: Db,
    private readonly approvals: ApprovalService,
    private readonly avl: AvlService,
    private readonly bom: BomService,
    private readonly prices: PriceService,
    private readonly opts: { portalUrl: string },
  ) {
    approvals.register(RFX_AWARD, {
      onApproved: (tx, req, actor) => this.finalizeAward(tx, req, actor),
      onClosed: (tx, req, outcome, actor) => this.reopenAfterAward(tx, req, outcome, actor),
    });
  }

  // ================================================================ buyer side: drafting

  async create(input: RfxCreateInput, actor: Actor): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:write');
    const dueAt = futureDate(input.dueAt);
    return this.db.transaction(async (tx) => {
      const lines = [...input.lines];
      let sourceBomId: string | null = null;
      if (input.fromBom) {
        const ex = await this.bom.explode({
          ...(input.fromBom.bomId ? { bomId: input.fromBom.bomId } : { itemCode: input.fromBom.itemCode! }),
          bomType: 'manufacturing',
          qty: input.fromBom.qty,
          maxDepth: 10,
        });
        sourceBomId = ex.root.id;
        const only = input.fromBom.componentCodes?.length ? new Set(input.fromBom.componentCodes) : null;
        for (const m of ex.materials) {
          if (m.procurement !== 'buy' || (only && !only.has(m.component.code))) continue;
          lines.push({ itemId: m.component.id, qty: round6(m.totalQty), uom: m.uom });
        }
        if (!lines.length) throw new DomainError('VALIDATION', t`BOM에서 구매(buy) 자재를 찾지 못했습니다.`);
      }
      const resolved = await this.resolveLines(tx, lines);
      const code = await nextNumber(tx, `rfx:${input.rfxType}`, {
        prefix: RFX_CODE_PREFIX[input.rfxType],
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const [rfx] = await tx
        .insert(rfxEvents)
        .values({
          code,
          rfxType: input.rfxType,
          title: input.title,
          description: input.description,
          currency: input.currency.toUpperCase(),
          paymentTerms: input.paymentTerms,
          deliveryTerms: input.deliveryTerms,
          sealed: input.sealed ?? input.rfxType !== 'rfi',
          costBreakdown: input.costBreakdown,
          sourceBomId,
          ownerId: actor.userId,
        })
        .returning();
      await tx.insert(rfxRounds).values({ rfxId: rfx!.id, round: 1, dueAt });
      await tx
        .insert(rfxLines)
        .values(resolved.map((l, i) => ({ ...l, rfxId: rfx!.id, lineNo: (i + 1) * 10 })));

      const manual = await this.resolveSuppliers(tx, input.rfxType, input.supplierIds, input.supplierCodes);
      const avlIds = input.inviteAvl
        ? await this.avlSuppliers(
            resolved.map((l) => l.itemId),
            input.rfxType,
            tx,
          )
        : [];
      const invite = new Map<string, 'avl' | 'manual'>();
      for (const id of avlIds) invite.set(id, 'avl');
      for (const s of manual) invite.set(s.id, 'manual');
      if (invite.size) {
        await tx
          .insert(rfxSuppliers)
          .values([...invite].map(([supplierId, source]) => ({ rfxId: rfx!.id, supplierId, source })));
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.create',
        entityType: 'rfx',
        entityId: rfx!.id,
        summary: t`${RFX_TYPE_LABELS[input.rfxType]} 작성 ${code}: ${input.title} (${resolved.length}개 라인, 협력사 ${invite.size}곳)`,
        data: { lines: resolved.length, suppliers: invite.size, fromBom: !!input.fromBom },
      });
      return this.detail(rfx!.id, actor, tx);
    });
  }

  async update(input: RfxUpdateInput, actor: Actor): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:write');
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, input.rfxId);
      if (rfx.status !== 'draft')
        throw invalidState(t`작성중인 RFx만 수정할 수 있습니다. 발송 후에는 마감 연장과 Q&A를 이용하세요.`);
      const set: Partial<typeof rfxEvents.$inferInsert> = { updatedAt: new Date() };
      if (input.title !== undefined) set.title = input.title;
      if (input.costBreakdown !== undefined) set.costBreakdown = input.costBreakdown;
      if (input.description !== undefined) set.description = input.description;
      if (input.paymentTerms !== undefined) set.paymentTerms = input.paymentTerms;
      if (input.deliveryTerms !== undefined) set.deliveryTerms = input.deliveryTerms;
      await tx.update(rfxEvents).set(set).where(eq(rfxEvents.id, rfx.id));
      if (input.dueAt) {
        await tx
          .update(rfxRounds)
          .set({ dueAt: futureDate(input.dueAt) })
          .where(and(eq(rfxRounds.rfxId, rfx.id), eq(rfxRounds.round, 1)));
      }
      if (input.lines) {
        const resolved = await this.resolveLines(tx, input.lines);
        await tx.delete(rfxLines).where(eq(rfxLines.rfxId, rfx.id));
        await tx
          .insert(rfxLines)
          .values(resolved.map((l, i) => ({ ...l, rfxId: rfx.id, lineNo: (i + 1) * 10 })));
      }
      if (input.removeSupplierIds.length) {
        await tx
          .delete(rfxSuppliers)
          .where(
            and(eq(rfxSuppliers.rfxId, rfx.id), inArray(rfxSuppliers.supplierId, input.removeSupplierIds)),
          );
      }
      const add = await this.resolveSuppliers(tx, rfx.rfxType, input.addSupplierIds, input.addSupplierCodes);
      if (add.length) {
        await tx
          .insert(rfxSuppliers)
          .values(add.map((s) => ({ rfxId: rfx.id, supplierId: s.id })))
          .onConflictDoNothing();
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.update',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`RFx 수정 ${rfx.code}`,
        data: { fields: Object.keys(input).filter((k) => k !== 'rfxId') },
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  async publish(rfxId: string, actor: Actor): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:write');
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, rfxId);
      if (rfx.status !== 'draft') throw invalidState(t`이미 ${RFX_STATUS_LABELS[rfx.status]} 상태입니다.`);
      const round = await this.round(tx, rfx.id, 1);
      if (round.dueAt.getTime() <= Date.now())
        throw new DomainError('VALIDATION', t`마감 일시가 지났습니다. 마감 일시를 바꾼 뒤 발송하세요.`);
      const [{ n: lineCount } = { n: 0 }] = await tx
        .select({ n: count() })
        .from(rfxLines)
        .where(eq(rfxLines.rfxId, rfx.id));
      if (!lineCount) throw new DomainError('VALIDATION', t`라인이 없습니다.`);
      const invited = await this.invitedSuppliers(tx, rfx.id);
      if (!invited.length) throw new DomainError('VALIDATION', t`초대할 협력사가 없습니다.`);
      const ineligible = invited.filter((s) => !ELIGIBLE[rfx.rfxType].includes(s.status));
      if (ineligible.length) {
        throw new DomainError(
          'VALIDATION',
          t`초대할 수 없는 상태의 협력사가 있습니다: ${ineligible.map((s) => s.name).join(', ')}`,
        );
      }
      const now = new Date();
      await tx
        .update(rfxEvents)
        .set({ status: 'published', publishedAt: now, updatedAt: now })
        .where(eq(rfxEvents.id, rfx.id));
      await tx.update(rfxRounds).set({ startedAt: now }).where(eq(rfxRounds.id, round.id));
      for (const s of invited) {
        await this.mailSupplier(
          tx,
          s.id,
          rfx,
          () => `[${RFX_TYPE_LABELS[rfx.rfxType]}] ${rfx.title}`,
          () =>
            t`${s.name} 담당자님,\n\n${rfx.code} "${rfx.title}" 견적 요청에 초대되었습니다.\n마감: ${fmtDateTime(round.dueAt)}\n\n협력사 포털에서 요청 내용을 확인하고 견적을 제출해 주세요.\n${this.portalLink(rfx.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.publish',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`RFx 발송 ${rfx.code}: 협력사 ${invited.length}곳, 마감 ${fmtDateTime(round.dueAt)}`,
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  async extend(input: { rfxId: string; dueAt: string; reason: string }, actor: Actor): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:write');
    const dueAt = futureDate(input.dueAt);
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, input.rfxId);
      if (rfx.status !== 'published' && rfx.status !== 'closed') {
        throw invalidState(t`견적 접수중이거나 개찰 전 마감된 RFx만 마감을 연장할 수 있습니다.`);
      }
      const round = await this.round(tx, rfx.id, rfx.currentRound);
      if (round.openedAt) throw invalidState(t`이미 개찰한 차수는 연장할 수 없습니다.`);
      await tx.update(rfxRounds).set({ dueAt, closedAt: null }).where(eq(rfxRounds.id, round.id));
      await tx
        .update(rfxEvents)
        .set({ status: 'published', updatedAt: new Date() })
        .where(eq(rfxEvents.id, rfx.id));
      for (const s of await this.invitedSuppliers(tx, rfx.id, rfx.currentRound)) {
        await this.mailSupplier(
          tx,
          s.id,
          rfx,
          () => t`[마감 변경] ${rfx.title}`,
          () =>
            t`${rfx.code} "${rfx.title}"의 견적 마감이 ${fmtDateTime(dueAt)}(으)로 변경되었습니다.\n사유: ${input.reason}\n${this.portalLink(rfx.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.extend',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`RFx 마감 변경 ${rfx.code} ${rfx.currentRound}차: ${fmtDateTime(round.dueAt)} → ${fmtDateTime(dueAt)}`,
        data: { reason: input.reason },
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  async cancel(input: { rfxId: string; reason: string }, actor: Actor): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:write');
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, input.rfxId);
      if (rfx.status === 'awarded' || rfx.status === 'cancelled')
        throw invalidState(t`이미 ${RFX_STATUS_LABELS[rfx.status]} 상태입니다.`);
      if (rfx.status === 'awarding')
        throw invalidState(t`낙찰 결재가 진행중입니다. 결재를 회수한 뒤 취소하세요.`);
      await tx
        .update(rfxEvents)
        .set({ status: 'cancelled', cancelReason: input.reason, updatedAt: new Date() })
        .where(eq(rfxEvents.id, rfx.id));
      if (rfx.status !== 'draft') {
        for (const s of await this.invitedSuppliers(tx, rfx.id)) {
          await this.mailSupplier(
            tx,
            s.id,
            rfx,
            () => t`[취소] ${rfx.title}`,
            () =>
              t`${rfx.code} "${rfx.title}" 견적 요청이 취소되었습니다.\n사유: ${input.reason}\n참여해 주셔서 감사합니다.`,
          );
        }
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.cancel',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`RFx 취소 ${rfx.code}`,
        data: { reason: input.reason },
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  /** Worker: close rounds whose deadline passed, and tell the owner the RFx can be opened. */
  async closeDue(now = new Date()): Promise<{ closed: number }> {
    const due = await this.db
      .select({ id: rfxEvents.id })
      .from(rfxEvents)
      .innerJoin(
        rfxRounds,
        and(eq(rfxRounds.rfxId, rfxEvents.id), eq(rfxRounds.round, rfxEvents.currentRound)),
      )
      .where(and(eq(rfxEvents.status, 'published'), lte(rfxRounds.dueAt, now)));
    let closed = 0;
    for (const { id } of due) {
      await this.db.transaction(async (tx) => {
        const rfx = await this.lock(tx, id);
        const round = await this.round(tx, id, rfx.currentRound);
        if (rfx.status !== 'published' || round.dueAt > now) return;
        await tx.update(rfxEvents).set({ status: 'closed', updatedAt: now }).where(eq(rfxEvents.id, id));
        await tx.update(rfxRounds).set({ closedAt: now }).where(eq(rfxRounds.id, round.id));
        const responded = await this.respondedCount(tx, id, rfx.currentRound);
        const owner = rfx.ownerId
          ? (await tx.select({ email: users.email }).from(users).where(eq(users.id, rfx.ownerId)))[0]
          : undefined;
        if (owner) {
          await queueMail(tx, {
            to: owner.email,
            subject: () => t`[마감] ${rfx.code} ${rfx.title}`,
            body: () =>
              t`${rfx.code} "${rfx.title}" ${rfx.currentRound}차 견적이 마감되었습니다 (견적 ${responded.quoted}건, 불참 ${responded.declined}건).\n개찰 권한자가 개찰하면 비교표를 볼 수 있습니다.`,
            relatedType: 'rfx',
            relatedId: id,
          });
        }
        await appendAudit(tx, {
          channel: 'system',
          actorType: 'system',
          action: 'rfx.close',
          entityType: 'rfx',
          entityId: id,
          summary: t`RFx 마감 ${rfx.code} ${rfx.currentRound}차 (견적 ${responded.quoted}건)`,
        });
        closed++;
      });
    }
    return { closed };
  }

  // ================================================================ buyer side: Q&A, opening, rounds

  async answer(
    input: { rfxId: string; questionId?: string | undefined; body: string; public: boolean },
    actor: Actor,
  ): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:write');
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, input.rfxId);
      if (rfx.status === 'draft' || rfx.status === 'cancelled')
        throw invalidState(t`발송된 RFx에서만 답변할 수 있습니다.`);
      let askerSupplierId: string | null = null;
      if (input.questionId) {
        const [q] = await tx
          .select()
          .from(rfxMessages)
          .where(and(eq(rfxMessages.id, input.questionId), eq(rfxMessages.rfxId, rfx.id)));
        if (q?.authorType !== 'supplier') throw notFound(t`질문`, input.questionId);
        askerSupplierId = q.supplierId;
      }
      await tx.insert(rfxMessages).values({
        rfxId: rfx.id,
        parentId: input.questionId ?? null,
        supplierId: input.public ? null : askerSupplierId,
        authorType: 'buyer',
        authorUserId: actor.userId,
        body: input.body,
        isPublic: input.public || !input.questionId,
      });
      const targets =
        input.public || !askerSupplierId
          ? (await this.invitedSuppliers(tx, rfx.id)).map((s) => s.id)
          : [askerSupplierId];
      for (const supplierId of targets) {
        await this.mailSupplier(
          tx,
          supplierId,
          rfx,
          () => `[Q&A] ${rfx.title}`,
          () =>
            input.questionId
              ? t`${rfx.code} "${rfx.title}"에 질문 답변이 등록되었습니다.\n\n${input.body}\n\n${this.portalLink(rfx.id)}`
              : t`${rfx.code} "${rfx.title}"에 공지이 등록되었습니다.\n\n${input.body}\n\n${this.portalLink(rfx.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.answer',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`RFx ${input.questionId ? t`질문 답변` : t`공지`} ${rfx.code} (${input.public || !input.questionId ? t`전체 공개` : t`질문 협력사에게만`})`,
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  async open(rfxId: string, actor: Actor): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:open');
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, rfxId);
      const round = await this.round(tx, rfx.id, rfx.currentRound);
      if (round.openedAt) throw invalidState(t`이미 개찰한 차수입니다.`);
      const responded = await this.respondedCount(tx, rfx.id, rfx.currentRound);
      const early = rfx.status === 'published' && responded.pending === 0;
      if (rfx.status !== 'closed' && !early) {
        throw invalidState(
          rfx.status === 'published'
            ? t`마감 전입니다 (${fmtDateTime(round.dueAt)}). 모든 협력사가 응답하면 마감 전에도 개찰할 수 있습니다 (미응답 ${responded.pending}곳).`
            : t`${RFX_STATUS_LABELS[rfx.status]} 상태에서는 개찰할 수 없습니다.`,
        );
      }
      if (responded.quoted === 0)
        throw invalidState(t`제출된 견적이 없습니다. 마감을 연장하거나 RFx를 취소하세요.`);
      const now = new Date();
      await tx
        .update(rfxRounds)
        .set({ openedAt: now, openedBy: actor.userId, closedAt: round.closedAt ?? now })
        .where(eq(rfxRounds.id, round.id));
      await tx.update(rfxEvents).set({ status: 'opened', updatedAt: now }).where(eq(rfxEvents.id, rfx.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.open',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`개찰 ${rfx.code} ${rfx.currentRound}차: 견적 ${responded.quoted}건, 불참 ${responded.declined}건${early ? t` (전원 응답으로 조기 개찰)` : ''}`,
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  async newRound(
    input: { rfxId: string; supplierIds: string[]; dueAt: string; message: string },
    actor: Actor,
  ): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:write');
    const dueAt = futureDate(input.dueAt);
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, input.rfxId);
      if (rfx.status !== 'opened') throw invalidState(t`개찰 후에만 다음 차수(재견적)를 요청할 수 있습니다.`);
      const invited = await tx
        .select()
        .from(rfxSuppliers)
        .where(and(eq(rfxSuppliers.rfxId, rfx.id), inArray(rfxSuppliers.supplierId, input.supplierIds)));
      if (invited.length !== new Set(input.supplierIds).size) {
        throw new DomainError('VALIDATION', t`이 RFx에 초대되지 않은 협력사가 있습니다.`);
      }
      const declined = invited.filter((s) => s.status === 'declined');
      if (declined.length)
        throw new DomainError('VALIDATION', t`불참한 협력사는 다음 차수에 부를 수 없습니다.`);
      const next = rfx.currentRound + 1;
      const now = new Date();
      await tx
        .insert(rfxRounds)
        .values({ rfxId: rfx.id, round: next, dueAt, message: input.message, startedAt: now });
      await tx
        .update(rfxSuppliers)
        .set({ activeRound: next, status: 'invited', updatedAt: now })
        .where(and(eq(rfxSuppliers.rfxId, rfx.id), inArray(rfxSuppliers.supplierId, input.supplierIds)));
      await tx
        .update(rfxEvents)
        .set({ status: 'published', currentRound: next, updatedAt: now })
        .where(eq(rfxEvents.id, rfx.id));
      for (const s of input.supplierIds) {
        await this.mailSupplier(
          tx,
          s,
          rfx,
          () => t`[${next}차 견적 요청] ${rfx.title}`,
          () =>
            t`${rfx.code} "${rfx.title}" ${next}차 견적을 요청드립니다.\n\n${input.message}\n\n마감: ${fmtDateTime(dueAt)}\n${this.portalLink(rfx.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.new_round',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`RFx ${next}차 요청 ${rfx.code}: 협력사 ${input.supplierIds.length}곳, 마감 ${fmtDateTime(dueAt)}`,
        data: { message: input.message },
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  // ================================================================ comparison and award

  async compare(rfxId: string, actor: Actor, db: DbOrTx = this.db): Promise<Comparison> {
    requirePermission(actor, 'rfx:read');
    const rfx = await this.row(db, rfxId);
    const rounds = await db
      .select()
      .from(rfxRounds)
      .where(eq(rfxRounds.rfxId, rfx.id))
      .orderBy(asc(rfxRounds.round));
    const visible = rounds.filter((r) => !rfx.sealed || r.openedAt).map((r) => r.round);
    if (!visible.length || rfx.status === 'draft') {
      throw invalidState(t`개찰 전에는 견적 내용을 볼 수 없습니다 (밀봉 견적).`);
    }
    const quotes = await this.visibleQuotes(db, rfx.id, visible);
    const lines = await this.lineViews(db, rfx.id);
    const qLines = quotes.length
      ? await db
          .select()
          .from(rfxQuoteLines)
          .where(
            inArray(
              rfxQuoteLines.quoteId,
              quotes.map((q) => q.quote.id),
            ),
          )
      : [];
    const byQuoteLine = new Map(qLines.map((l) => [`${l.quoteId}:${l.rfxLineId}`, l]));
    // Latest visible quote per supplier, plus the one before it for the negotiation delta.
    const latest = new Map<string, (typeof quotes)[number]>();
    const previous = new Map<string, (typeof quotes)[number]>();
    for (const q of quotes) {
      const cur = latest.get(q.quote.supplierId);
      if (!cur || q.quote.round > cur.quote.round) {
        if (cur) previous.set(q.quote.supplierId, cur);
        latest.set(q.quote.supplierId, q);
      } else if (
        !previous.has(q.quote.supplierId) ||
        q.quote.round > previous.get(q.quote.supplierId)!.quote.round
      ) {
        previous.set(q.quote.supplierId, q);
      }
    }
    const itemIds = lines.map((l) => l.item.id);
    const [current, should, breakdowns] = await Promise.all([
      this.prices.currentLowest(db, itemIds, rfx.currency),
      this.prices.latestShouldCosts(db, itemIds, rfx.currency),
      qLines.length
        ? db
            .select({ quoteLineId: costBreakdowns.quoteLineId })
            .from(costBreakdowns)
            .where(
              inArray(
                costBreakdowns.quoteLineId,
                qLines.map((l) => l.id),
              ),
            )
        : Promise.resolve([]),
    ]);
    const withBreakdown = new Set(breakdowns.map((b) => b.quoteLineId));

    const outLines: Comparison['lines'] = lines.map((line) => {
      const shouldCost = should.get(line.item.id)?.total ?? null;
      const cells: ComparisonCell[] = [...latest.values()].map(({ quote }) => {
        const ql = byQuoteLine.get(`${quote.id}:${line.id}`);
        const prev = previous.get(quote.supplierId);
        const pl = prev ? byQuoteLine.get(`${prev.quote.id}:${line.id}`) : undefined;
        const price = ql && !ql.noBid ? ql.unitPrice : null;
        const billable = Math.max(line.qty, ql?.moq ?? 0);
        return {
          supplierId: quote.supplierId,
          round: quote.round,
          noBid: !ql || ql.noBid,
          unitPrice: price,
          amount: price !== null ? round2(price * line.qty) : null,
          leadTimeDays: ql?.leadTimeDays ?? null,
          moq: ql?.moq ?? null,
          toolingCost: ql?.toolingCost ?? null,
          tco: price !== null ? round2(price * billable + (ql?.toolingCost ?? 0)) : null,
          rank: null,
          vsTargetPct:
            price !== null && line.targetPrice
              ? round2(((price - line.targetPrice) / line.targetPrice) * 100)
              : null,
          prevRoundPrice: pl && !pl.noBid ? pl.unitPrice : null,
          remark: ql?.remark ?? null,
          quoteLineId: ql && !ql.noBid ? ql.id : null,
          vsShouldCostPct: price !== null ? pctDiff(price, shouldCost) : null,
          hasCostBreakdown: !!ql && withBreakdown.has(ql.id),
        };
      });
      const ranked = cells.filter((c) => c.tco !== null).sort((a, b) => a.tco! - b.tco!);
      ranked.forEach((c, i) => {
        c.rank = i + 1;
      });
      return {
        lineId: line.id,
        lineNo: line.lineNo,
        item: { id: line.item.id, code: line.item.code, name: line.item.name },
        qty: line.qty,
        uom: line.uom,
        targetPrice: line.targetPrice,
        currentPrice: current.has(line.item.id)
          ? {
              unitPrice: current.get(line.item.id)!.unitPrice,
              supplierName: current.get(line.item.id)!.supplierName,
            }
          : null,
        shouldCost,
        cells,
      };
    });

    const supplierRows: Comparison['suppliers'] = [...latest.values()].map(({ quote, supplier }) => {
      const cells = outLines.flatMap((l) =>
        l.cells.filter((c) => c.supplierId === quote.supplierId && c.unitPrice !== null),
      );
      const leads = cells.map((c) => c.leadTimeDays).filter((d): d is number => d !== null);
      return {
        supplierId: quote.supplierId,
        code: supplier.code,
        name: supplier.name,
        round: quote.round,
        submittedAt: quote.submittedAt.toISOString(),
        validUntil: quote.validUntil,
        paymentTerms: quote.paymentTerms,
        note: quote.note,
        total: round2(cells.reduce((s, c) => s + (c.amount ?? 0), 0)),
        tco: round2(cells.reduce((s, c) => s + (c.tco ?? 0), 0)),
        linesBid: cells.length,
        avgLeadTimeDays: leads.length ? round2(leads.reduce((a, b) => a + b, 0) / leads.length) : null,
      };
    });
    supplierRows.sort((a, b) => b.linesBid - a.linesBid || a.tco - b.tco);

    const perLine = outLines.flatMap((l) => {
      const best = l.cells.find((c) => c.rank === 1);
      return best
        ? [
            {
              lineId: l.lineId,
              lineNo: l.lineNo,
              supplierId: best.supplierId,
              unitPrice: best.unitPrice!,
              tco: best.tco!,
            },
          ]
        : [];
    });
    const full = supplierRows.filter((s) => s.linesBid === outLines.length).sort((a, b) => a.tco - b.tco)[0];
    return {
      rfx: await this.summary(db, rfx),
      openedRounds: visible,
      suppliers: supplierRows,
      lines: outLines,
      recommendation: {
        perLine,
        perLineTotal: round2(perLine.reduce((s, p) => s + p.tco, 0)),
        singleSupplier: full ? { supplierId: full.supplierId, name: full.name, tco: full.tco } : null,
      },
    };
  }

  /** Supplier cost breakdowns of one line next to the internal should-cost (opened quotes only). */
  async costDetail(rfxId: string, lineId: string, actor: Actor) {
    const cmp = await this.compare(rfxId, actor);
    const line = cmp.lines.find((l) => l.lineId === lineId);
    if (!line) throw notFound(t`RFx 라인`, lineId);
    const priced = line.cells.filter((c) => c.unitPrice !== null);
    const ids = priced.map((c) => c.quoteLineId).filter((v): v is string => !!v);
    const rows = ids.length
      ? await this.db.select().from(costBreakdowns).where(inArray(costBreakdowns.quoteLineId, ids))
      : [];
    const should =
      (await this.prices.latestShouldCosts(this.db, [line.item.id], cmp.rfx.currency)).get(line.item.id) ??
      null;
    const names = new Map(cmp.suppliers.map((x) => [x.supplierId, x.name]));
    const suppliersOut = priced
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
      .map((c) => {
        const b = rows.find((r) => r.quoteLineId === c.quoteLineId);
        return {
          supplierId: c.supplierId,
          name: names.get(c.supplierId) ?? '',
          unitPrice: c.unitPrice!,
          rank: c.rank,
          vsShouldCostPct: c.vsShouldCostPct,
          breakdown: b ? { total: b.total, totals: b.totals, lines: b.lines } : null,
          /** Per cost category: difference to the should-cost in percent. */
          categoryDiffPct:
            b && should
              ? Object.fromEntries(
                  Object.entries(b.totals).map(([k, v]) => [
                    k,
                    pctDiff(v ?? 0, should.totals[k as CostCategory]),
                  ]),
                )
              : {},
        };
      });
    return {
      rfx: cmp.rfx,
      line: {
        lineId: line.lineId,
        lineNo: line.lineNo,
        item: line.item,
        qty: line.qty,
        uom: line.uom,
        targetPrice: line.targetPrice,
        currentPrice: line.currentPrice,
      },
      shouldCost: should,
      suppliers: suppliersOut,
    };
  }

  async proposeAward(input: RfxAwardProposalInput, actor: Actor): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:award');
    return this.db.transaction(async (tx) => {
      const rfx = await this.lock(tx, input.rfxId);
      if (rfx.status !== 'opened')
        throw invalidState(
          t`${RFX_STATUS_LABELS[rfx.status]} 상태에서는 낙찰을 상신할 수 없습니다. 개찰 후에 하세요.`,
        );
      if (rfx.rfxType === 'rfi') throw invalidState(t`RFI(정보요청)는 낙찰 대상이 아닙니다.`);
      const cmp = await this.compare(rfx.id, actor, tx);
      const lineById = new Map(cmp.lines.map((l) => [l.lineId, l]));
      const supplierById = new Map(cmp.suppliers.map((s) => [s.supplierId, s]));
      const perLineQty = new Map<string, number>();
      const rows: Array<typeof rfxAwards.$inferInsert> = [];
      const snapshotLines: Array<Record<string, unknown>> = [];
      for (const a of input.awards) {
        const line = lineById.get(a.lineId);
        if (!line) throw new DomainError('VALIDATION', t`이 RFx의 라인이 아닙니다: ${a.lineId}`);
        const cell = line.cells.find((c) => c.supplierId === a.supplierId);
        const supplier = supplierById.get(a.supplierId);
        if (!cell || !supplier || cell.unitPrice === null || !cell.quoteLineId) {
          throw new DomainError(
            'VALIDATION',
            t`라인 ${line.lineNo}: ${supplier?.name ?? t`해당 협력사`}의 견적이 없습니다.`,
          );
        }
        const qty = a.qty ?? line.qty;
        const total = (perLineQty.get(line.lineId) ?? 0) + qty;
        if (total > line.qty * 1.000001) {
          throw new DomainError(
            'VALIDATION',
            t`라인 ${line.lineNo}: 낙찰 수량 합계(${total})가 요청 수량(${line.qty})을 넘습니다.`,
          );
        }
        perLineQty.set(line.lineId, total);
        rows.push({
          rfxId: rfx.id,
          rfxLineId: line.lineId,
          supplierId: a.supplierId,
          quoteLineId: cell.quoteLineId,
          qty,
          unitPrice: cell.unitPrice,
          currency: rfx.currency,
          leadTimeDays: cell.leadTimeDays,
        });
        const lowest = line.cells.find((c) => c.rank === 1);
        snapshotLines.push({
          lineNo: line.lineNo,
          item: `${line.item.code} ${line.item.name}`,
          supplier: supplier.name,
          qty,
          uom: line.uom,
          unitPrice: cell.unitPrice,
          amount: round2(cell.unitPrice * qty),
          rank: cell.rank,
          lowestUnitPrice: lowest?.unitPrice ?? null,
          targetPrice: line.targetPrice,
          currentPrice: line.currentPrice?.unitPrice ?? null,
          shouldCost: line.shouldCost,
        });
      }
      const amount = round2(rows.reduce((s, r) => s + (r.unitPrice as number) * (r.qty as number), 0));
      // A fresh proposal replaces earlier rejected/withdrawn ones.
      await tx
        .delete(rfxAwards)
        .where(and(eq(rfxAwards.rfxId, rfx.id), inArray(rfxAwards.status, ['proposed', 'rejected'])));
      const notLowest = snapshotLines.filter((l) => l.rank !== 1).length;
      const req = await this.approvals.submit(
        tx,
        {
          subjectType: RFX_AWARD,
          subjectId: rfx.id,
          title: t`${rfx.code} ${rfx.title} 낙찰`,
          snapshot: {
            rfxCode: rfx.code,
            rfxTitle: rfx.title,
            currency: rfx.currency,
            rounds: cmp.openedRounds,
            invitedSuppliers: (await this.invitedSuppliers(tx, rfx.id)).length,
            quotedSuppliers: cmp.suppliers.length,
            lines: snapshotLines,
            unawardedLines: cmp.lines.filter((l) => !perLineQty.has(l.lineId)).map((l) => l.lineNo),
            notLowestLines: notLowest,
          },
          amount,
          currency: rfx.currency,
          reason: input.reason,
        },
        actor,
      );
      await tx.insert(rfxAwards).values(rows.map((r) => ({ ...r, approvalRequestId: req.id })));
      await tx
        .update(rfxEvents)
        .set({ status: 'awarding', updatedAt: new Date() })
        .where(eq(rfxEvents.id, rfx.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.award_propose',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`낙찰 상신 ${rfx.code}: ${rows.length}건, ${amount.toLocaleString(intlLocale())} ${rfx.currency} (결재 ${req.code})`,
        data: { reason: input.reason, notLowestLines: notLowest },
      });
      return this.detail(rfx.id, actor, tx);
    });
  }

  private async finalizeAward(tx: DbOrTx, req: ApprovalRequestRow, actor: Actor) {
    const rfx = await this.lock(tx, req.subjectId);
    if (rfx.status !== 'awarding') throw invalidState(t`낙찰 결재 대기 상태가 아닙니다.`);
    const now = new Date();
    await tx.update(rfxAwards).set({ status: 'awarded' }).where(eq(rfxAwards.approvalRequestId, req.id));
    await tx
      .update(rfxEvents)
      .set({ status: 'awarded', awardedAt: now, updatedAt: now })
      .where(eq(rfxEvents.id, rfx.id));
    // Awarded prices become the agreed prices in the price master.
    await this.prices.recordFromAward(tx, rfx.id, req.id, actor);
    const awards = await tx
      .select({
        a: rfxAwards,
        lineNo: rfxLines.lineNo,
        code: items.code,
        name: items.name,
        uom: rfxLines.uom,
      })
      .from(rfxAwards)
      .innerJoin(rfxLines, eq(rfxLines.id, rfxAwards.rfxLineId))
      .innerJoin(items, eq(items.id, rfxLines.itemId))
      .where(eq(rfxAwards.approvalRequestId, req.id))
      .orderBy(asc(rfxLines.lineNo));
    const winners = new Set(awards.map((a) => a.a.supplierId));
    for (const s of await this.invitedSuppliers(tx, rfx.id)) {
      if (winners.has(s.id)) {
        const mine = awards.filter((a) => a.a.supplierId === s.id);
        await this.mailSupplier(
          tx,
          s.id,
          rfx,
          () => t`[낙찰 안내] ${rfx.title}`,
          () =>
            t`${s.name} 담당자님,\n\n${rfx.code} "${rfx.title}"에서 아래 품목이 낙찰되었습니다.\n\n${mine
              .map(
                (a) =>
                  `- ${a.code} ${a.name}: ${a.a.qty.toLocaleString(intlLocale())} ${a.uom} × ${a.a.unitPrice.toLocaleString(intlLocale())} ${a.a.currency}`,
              )
              .join('\n')}\n\n세부 내용은 협력사 포털에서 확인하세요.\n${this.portalLink(rfx.id)}`,
        );
      } else {
        await this.mailSupplier(
          tx,
          s.id,
          rfx,
          () => t`[결과 안내] ${rfx.title}`,
          () =>
            t`${s.name} 담당자님,\n\n${rfx.code} "${rfx.title}"에 참여해 주셔서 감사합니다. 아쉽게도 이번에는 선정되지 않았습니다.\n다음 기회에 다시 함께하길 바랍니다.`,
        );
      }
    }
    await appendAudit(tx, {
      ...actor.audit,
      action: 'rfx.award',
      entityType: 'rfx',
      entityId: rfx.id,
      summary: t`낙찰 확정 ${rfx.code}: ${awards.length}건 (${req.code} 승인)`,
    });
  }

  private async reopenAfterAward(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    outcome: 'rejected' | 'withdrawn',
    actor: Actor,
  ) {
    const rfx = await this.lock(tx, req.subjectId);
    await tx.update(rfxAwards).set({ status: 'rejected' }).where(eq(rfxAwards.approvalRequestId, req.id));
    if (rfx.status === 'awarding') {
      await tx
        .update(rfxEvents)
        .set({ status: 'opened', updatedAt: new Date() })
        .where(eq(rfxEvents.id, rfx.id));
    }
    await appendAudit(tx, {
      ...actor.audit,
      action: 'rfx.award_reopen',
      entityType: 'rfx',
      entityId: rfx.id,
      summary:
        outcome === 'rejected'
          ? t`낙찰 결재 반려 ${rfx.code}: 개찰 완료 상태로 되돌림`
          : t`낙찰 결재 회수 ${rfx.code}: 개찰 완료 상태로 되돌림`,
    });
  }

  // ================================================================ buyer side: reading

  async list(input: RfxListInput, actor: Actor): Promise<Page<RfxSummary>> {
    requirePermission(actor, 'rfx:read');
    const filters: SQL[] = [];
    if (input.status?.length) filters.push(inArray(rfxEvents.status, input.status));
    if (input.mine && actor.userId) filters.push(eq(rfxEvents.ownerId, actor.userId));
    const q = input.query?.trim();
    if (q) {
      const like = `%${escapeLike(q)}%`;
      filters.push(
        or(
          ilike(rfxEvents.code, like),
          ilike(rfxEvents.title, like),
          sql`exists (select 1 from ${rfxLines} l join ${items} i on i.id = l.item_id
            where l.rfx_id = ${rfxEvents.id} and (i.code ilike ${like} or i.name ilike ${like}))`,
        )!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(rfxEvents)
        .where(where)
        .orderBy(desc(rfxEvents.createdAt), desc(rfxEvents.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(rfxEvents).where(where),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.summary(this.db, r))),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  async detail(rfxId: string, actor: Actor, db: DbOrTx = this.db): Promise<RfxDetail> {
    requirePermission(actor, 'rfx:read');
    const rfx = await this.row(db, rfxId);
    const [summary, lines, rounds, sups, msgs, awards, approval, bom] = await Promise.all([
      this.summary(db, rfx),
      this.lineViews(db, rfx.id),
      db
        .select({ r: rfxRounds, openedBy: users.name })
        .from(rfxRounds)
        .leftJoin(users, eq(users.id, rfxRounds.openedBy))
        .where(eq(rfxRounds.rfxId, rfx.id))
        .orderBy(asc(rfxRounds.round)),
      db
        .select({
          rs: rfxSuppliers,
          s: { id: suppliers.id, code: suppliers.code, name: suppliers.name, status: suppliers.status },
        })
        .from(rfxSuppliers)
        .innerJoin(suppliers, eq(suppliers.id, rfxSuppliers.supplierId))
        .where(eq(rfxSuppliers.rfxId, rfx.id))
        .orderBy(asc(suppliers.name)),
      db
        .select({ m: rfxMessages, supplierName: suppliers.name, authorName: users.name })
        .from(rfxMessages)
        .leftJoin(suppliers, eq(suppliers.id, rfxMessages.supplierId))
        .leftJoin(users, eq(users.id, rfxMessages.authorUserId))
        .where(eq(rfxMessages.rfxId, rfx.id))
        .orderBy(asc(rfxMessages.createdAt)),
      db
        .select({ a: rfxAwards, lineNo: rfxLines.lineNo, itemCode: items.code, supplierName: suppliers.name })
        .from(rfxAwards)
        .innerJoin(rfxLines, eq(rfxLines.id, rfxAwards.rfxLineId))
        .innerJoin(items, eq(items.id, rfxLines.itemId))
        .innerJoin(suppliers, eq(suppliers.id, rfxAwards.supplierId))
        .where(and(eq(rfxAwards.rfxId, rfx.id), inArray(rfxAwards.status, ['proposed', 'awarded'])))
        .orderBy(asc(rfxLines.lineNo)),
      this.approvals.pendingFor(RFX_AWARD, rfx.id, db),
      rfx.sourceBomId
        ? db
            .select({ id: bomHeaders.id, itemCode: items.code, revision: bomHeaders.revision })
            .from(bomHeaders)
            .innerJoin(items, eq(items.id, bomHeaders.itemId))
            .where(eq(bomHeaders.id, rfx.sourceBomId))
        : Promise.resolve([]),
    ]);
    const openedRounds = new Set(rounds.filter((r) => !rfx.sealed || r.r.openedAt).map((r) => r.r.round));
    const quotes = await db
      .select()
      .from(rfxQuotes)
      .where(and(eq(rfxQuotes.rfxId, rfx.id), eq(rfxQuotes.status, 'submitted')))
      .orderBy(desc(rfxQuotes.round));
    const latestQuote = new Map<string, (typeof quotes)[number]>();
    for (const q of quotes) if (!latestQuote.has(q.supplierId)) latestQuote.set(q.supplierId, q);
    const answered = new Set(msgs.filter((m) => m.m.parentId).map((m) => m.m.parentId));
    const current = rounds.find((r) => r.r.round === rfx.currentRound)?.r;
    const responded = await this.respondedCount(db, rfx.id, rfx.currentRound);
    return {
      ...summary,
      description: rfx.description,
      paymentTerms: rfx.paymentTerms,
      deliveryTerms: rfx.deliveryTerms,
      sealed: rfx.sealed,
      costBreakdown: rfx.costBreakdown,
      costBreakdownLabel: RFX_COST_MODE_LABELS[rfx.costBreakdown],
      sourceBom: bom[0] ?? null,
      lines,
      rounds: rounds.map(({ r, openedBy }) => ({
        round: r.round,
        dueAt: r.dueAt.toISOString(),
        message: r.message,
        closedAt: r.closedAt?.toISOString() ?? null,
        openedAt: r.openedAt?.toISOString() ?? null,
        openedBy,
      })),
      suppliers: sups.map(({ rs, s }) => {
        const q = latestQuote.get(s.id);
        return {
          supplier: s,
          status: rs.status,
          statusLabel: RFX_SUPPLIER_STATUS_LABELS[rs.status],
          source: rs.source,
          activeRound: rs.activeRound,
          inCurrentRound: rs.activeRound === rfx.currentRound,
          declineReason: rs.declineReason,
          quote: q
            ? {
                round: q.round,
                revision: q.revision,
                submittedAt: q.submittedAt.toISOString(),
                totalAmount: openedRounds.has(q.round) ? q.totalAmount : null,
              }
            : null,
        };
      }),
      messages: msgs.map(({ m, supplierName, authorName }) => ({
        id: m.id,
        parentId: m.parentId,
        authorType: m.authorType,
        supplier: m.supplierId && supplierName ? { id: m.supplierId, name: supplierName } : null,
        authorName,
        body: m.body,
        isPublic: m.isPublic,
        createdAt: m.createdAt.toISOString(),
        answered: m.authorType === 'buyer' || answered.has(m.id),
      })),
      awards: awards.map(({ a, lineNo, itemCode, supplierName }) => ({
        lineNo,
        itemCode,
        supplier: { id: a.supplierId, name: supplierName },
        qty: a.qty,
        unitPrice: a.unitPrice,
        amount: round2(a.qty * a.unitPrice),
        status: a.status,
      })),
      approval: approval
        ? {
            id: approval.id,
            code: approval.code,
            status: approval.status,
            statusLabel: APPROVAL_STATUS_LABELS[approval.status],
          }
        : null,
      sealedNow: rfx.sealed && !!current && !current.openedAt,
      canOpen:
        actor.permissions.has('rfx:open') &&
        !!current &&
        !current.openedAt &&
        responded.quoted > 0 &&
        (rfx.status === 'closed' || (rfx.status === 'published' && responded.pending === 0)),
      can: {
        write: actor.permissions.has('rfx:write'),
        open: actor.permissions.has('rfx:open'),
        award: actor.permissions.has('rfx:award'),
      },
      unansweredQuestions: msgs.filter((m) => m.m.authorType === 'supplier' && !answered.has(m.m.id)).length,
    };
  }

  /** Usable AVL sources for the given items (suggestions before inviting). */
  async suggestSuppliers(input: { itemIds: string[]; itemCodes: string[]; rfxType: RfxType }, actor: Actor) {
    requirePermission(actor, 'rfx:read');
    const rfxType = input.rfxType;
    const itemIds = [...input.itemIds];
    if (input.itemCodes.length) {
      const found = await this.db
        .select({ id: items.id, code: items.code })
        .from(items)
        .where(inArray(items.code, input.itemCodes));
      const missing = input.itemCodes.filter((c) => !found.some((f) => f.code === c));
      if (missing.length) throw notFound(t`품목`, missing.join(', '));
      itemIds.push(...found.map((f) => f.id));
    }
    const coverage = await this.avl.coverage(itemIds);
    const bySupplier = new Map<
      string,
      { id: string; code: string; name: string; items: number; usable: boolean }
    >();
    for (const c of coverage.values()) {
      for (const s of c.suppliers) {
        const cur = bySupplier.get(s.id) ?? { id: s.id, code: s.code, name: s.name, items: 0, usable: false };
        cur.items++;
        cur.usable ||= s.usable;
        bySupplier.set(s.id, cur);
      }
    }
    const eligible = bySupplier.size
      ? await this.db
          .select({ id: suppliers.id, status: suppliers.status })
          .from(suppliers)
          .where(inArray(suppliers.id, [...bySupplier.keys()]))
      : [];
    const statusOf = new Map(eligible.map((e) => [e.id, e.status]));
    const list = [...bySupplier.values()]
      .map((s) => ({ ...s, eligible: ELIGIBLE[rfxType].includes(statusOf.get(s.id) ?? 'blocked') }))
      .sort(
        (a, b) =>
          Number(b.usable) - Number(a.usable) || b.items - a.items || a.name.localeCompare(b.name, 'ko'),
      );
    return { itemCount: itemIds.length, suppliers: list };
  }

  // ================================================================ supplier portal

  async portalList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select({ r: rfxEvents, rs: rfxSuppliers, dueAt: rfxRounds.dueAt })
      .from(rfxSuppliers)
      .innerJoin(rfxEvents, eq(rfxEvents.id, rfxSuppliers.rfxId))
      .leftJoin(
        rfxRounds,
        and(eq(rfxRounds.rfxId, rfxEvents.id), eq(rfxRounds.round, rfxSuppliers.activeRound)),
      )
      .where(and(eq(rfxSuppliers.supplierId, supplierId), sql`${rfxEvents.status} <> 'draft'`))
      .orderBy(desc(rfxEvents.publishedAt));
    const awarded = rows.length
      ? await this.db
          .select({ rfxId: rfxAwards.rfxId })
          .from(rfxAwards)
          .where(
            and(
              eq(rfxAwards.supplierId, supplierId),
              eq(rfxAwards.status, 'awarded'),
              inArray(
                rfxAwards.rfxId,
                rows.map((r) => r.r.id),
              ),
            ),
          )
      : [];
    const won = new Set(awarded.map((a) => a.rfxId));
    return rows.map(({ r, rs, dueAt }) => ({
      id: r.id,
      code: r.code,
      typeLabel: RFX_TYPE_LABELS[r.rfxType],
      title: r.title,
      statusLabel: RFX_PORTAL_STATUS_LABELS[r.status],
      round: rs.activeRound,
      dueAt: dueAt?.toISOString() ?? null,
      myStatus: rs.status,
      myStatusLabel: RFX_SUPPLIER_STATUS_LABELS[rs.status],
      canQuote: canQuote(r, rs, dueAt),
      result: r.status === 'awarded' ? (won.has(r.id) ? 'awarded' : 'not_awarded') : null,
    }));
  }

  async portalGet(rfxId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    const { rfx, rs } = await this.portalAccess(this.db, rfxId, supplierId);
    if (rs.status === 'invited' && rs.activeRound === rfx.currentRound) {
      await this.db
        .update(rfxSuppliers)
        .set({ status: 'viewed', viewedAt: new Date(), updatedAt: new Date() })
        .where(eq(rfxSuppliers.id, rs.id));
      rs.status = 'viewed';
    }
    const [round, lines, myQuotes, msgs, awards] = await Promise.all([
      this.round(this.db, rfx.id, rs.activeRound),
      this.lineViews(this.db, rfx.id),
      this.db
        .select()
        .from(rfxQuotes)
        .where(and(eq(rfxQuotes.rfxId, rfx.id), eq(rfxQuotes.supplierId, supplierId)))
        .orderBy(desc(rfxQuotes.round)),
      this.db
        .select()
        .from(rfxMessages)
        .where(
          and(
            eq(rfxMessages.rfxId, rfx.id),
            or(eq(rfxMessages.isPublic, true), eq(rfxMessages.supplierId, supplierId)),
          ),
        )
        .orderBy(asc(rfxMessages.createdAt)),
      rfx.status === 'awarded'
        ? this.db
            .select({ a: rfxAwards, lineNo: rfxLines.lineNo })
            .from(rfxAwards)
            .innerJoin(rfxLines, eq(rfxLines.id, rfxAwards.rfxLineId))
            .where(
              and(
                eq(rfxAwards.rfxId, rfx.id),
                eq(rfxAwards.supplierId, supplierId),
                eq(rfxAwards.status, 'awarded'),
              ),
            )
        : Promise.resolve([]),
    ]);
    const quoteLines = myQuotes.length
      ? await this.db
          .select()
          .from(rfxQuoteLines)
          .where(
            inArray(
              rfxQuoteLines.quoteId,
              myQuotes.map((q) => q.id),
            ),
          )
      : [];
    const myBreakdowns = quoteLines.length
      ? await this.db
          .select()
          .from(costBreakdowns)
          .where(
            inArray(
              costBreakdowns.quoteLineId,
              quoteLines.map((l) => l.id),
            ),
          )
      : [];
    const breakdownOf = new Map(myBreakdowns.map((b) => [b.quoteLineId, b]));
    // Public answers show the question they answer, without naming who asked.
    const byId = new Map(msgs.map((m) => [m.id, m]));
    const parentsOfPublic = msgs
      .filter((m) => m.isPublic && m.parentId && !byId.has(m.parentId))
      .map((m) => m.parentId!);
    const parents = parentsOfPublic.length
      ? await this.db.select().from(rfxMessages).where(inArray(rfxMessages.id, parentsOfPublic))
      : [];
    for (const p of parents) byId.set(p.id, p);
    return {
      id: rfx.id,
      code: rfx.code,
      rfxType: rfx.rfxType,
      typeLabel: RFX_TYPE_LABELS[rfx.rfxType],
      title: rfx.title,
      description: rfx.description,
      currency: rfx.currency,
      paymentTerms: rfx.paymentTerms,
      deliveryTerms: rfx.deliveryTerms,
      statusLabel: RFX_PORTAL_STATUS_LABELS[rfx.status],
      round: { round: rs.activeRound, dueAt: round.dueAt.toISOString(), message: round.message },
      costBreakdown: rfx.costBreakdown,
      myStatus: rs.status,
      declineReason: rs.declineReason,
      canQuote: canQuote(rfx, rs, round.dueAt),
      canAsk: rfx.status === 'published' && rs.status !== 'declined',
      lines: lines.map(({ targetPrice: _hidden, ...l }) => l),
      myQuotes: myQuotes.map((q) => ({
        round: q.round,
        revision: q.revision,
        submittedAt: q.submittedAt.toISOString(),
        validUntil: q.validUntil,
        paymentTerms: q.paymentTerms,
        note: q.note,
        totalAmount: q.totalAmount,
        lines: quoteLines
          .filter((l) => l.quoteId === q.id)
          .map((l) => ({
            lineId: l.rfxLineId,
            noBid: l.noBid,
            unitPrice: l.unitPrice,
            leadTimeDays: l.leadTimeDays,
            moq: l.moq,
            toolingCost: l.toolingCost,
            remark: l.remark,
            costBreakdown: breakdownOf.get(l.id)?.lines ?? null,
          })),
      })),
      messages: [...byId.values()]
        .filter(
          (m) =>
            m.isPublic || m.supplierId === supplierId || msgs.some((x) => x.parentId === m.id && x.isPublic),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((m) => ({
          id: m.id,
          parentId: m.parentId,
          from: m.authorType === 'buyer' ? 'buyer' : m.supplierId === supplierId ? 'me' : 'other',
          body: m.body,
          isPublic: m.isPublic,
          createdAt: m.createdAt.toISOString(),
        })),
      result:
        rfx.status === 'awarded'
          ? {
              awarded: awards.length > 0,
              lines: awards.map(({ a, lineNo }) => ({
                lineNo,
                qty: a.qty,
                unitPrice: a.unitPrice,
                currency: a.currency,
              })),
            }
          : null,
    };
  }

  async portalSubmitQuote(rfxId: string, input: PortalQuoteInput, actor: Actor) {
    const supplierId = requireSupplier(actor);
    await this.db.transaction(async (tx) => {
      const { rfx, rs } = await this.portalAccess(tx, rfxId, supplierId, true);
      const round = await this.round(tx, rfx.id, rs.activeRound);
      if (!canQuote(rfx, rs, round.dueAt)) {
        throw invalidState(
          round.dueAt.getTime() <= Date.now()
            ? t`견적 마감 시간이 지났습니다.`
            : t`지금은 견적을 제출할 수 없습니다.`,
        );
      }
      const lines = await tx.select().from(rfxLines).where(eq(rfxLines.rfxId, rfx.id));
      const given = new Map(input.lines.map((l) => [l.lineId, l]));
      if (given.size !== input.lines.length)
        throw new DomainError('VALIDATION', t`같은 라인이 두 번 들어 있습니다.`);
      for (const id of given.keys()) {
        if (!lines.some((l) => l.id === id))
          throw new DomainError('VALIDATION', t`요청에 없는 라인이 있습니다.`);
      }
      const missing = lines.filter((l) => !given.has(l.id));
      if (missing.length) {
        throw new DomainError(
          'VALIDATION',
          t`모든 라인에 단가를 입력하거나 미응찰로 표시하세요 (라인 ${missing.map((l) => l.lineNo).join(', ')}).`,
        );
      }
      if (rfx.rfxType !== 'rfi') {
        const blank = input.lines.filter((l) => !l.noBid && l.unitPrice === undefined);
        if (blank.length) throw new DomainError('VALIDATION', t`단가를 입력하거나 미응찰로 표시하세요.`);
      }
      if (input.lines.every((l) => l.noBid)) {
        throw new DomainError(
          'VALIDATION',
          t`모든 라인이 미응찰입니다. 참여하지 않으려면 불참으로 응답하세요.`,
        );
      }
      // Cost breakdowns: per priced line, adding up to its unit price.
      const breakdowns = new Map<string, ReturnType<typeof summarize>>();
      if (rfx.costBreakdown !== 'none') {
        for (const l of input.lines) {
          if (l.noBid || l.unitPrice === undefined) continue;
          const lineNo = lines.find((x) => x.id === l.lineId)!.lineNo;
          if (!l.costBreakdown) {
            if (rfx.costBreakdown === 'required') {
              throw new DomainError('VALIDATION', t`라인 ${lineNo}: 원가 내역을 입력하세요 (필수 제출).`);
            }
            continue;
          }
          const b = summarize(l.costBreakdown.lines);
          checkAgainstPrice(b, l.unitPrice, t`라인 ${lineNo}`);
          breakdowns.set(l.lineId, b);
        }
      }
      const total = round2(
        input.lines.reduce((s, l) => {
          const line = lines.find((x) => x.id === l.lineId)!;
          return s + (!l.noBid && l.unitPrice !== undefined ? l.unitPrice * line.qty : 0);
        }, 0),
      );
      const [existing] = await tx
        .select()
        .from(rfxQuotes)
        .where(
          and(
            eq(rfxQuotes.rfxId, rfx.id),
            eq(rfxQuotes.supplierId, supplierId),
            eq(rfxQuotes.round, rs.activeRound),
          ),
        )
        .for('update');
      const values = {
        currency: rfx.currency,
        validUntil: input.validUntil ?? null,
        paymentTerms: input.paymentTerms ?? null,
        note: input.note ?? null,
        totalAmount: total,
        submittedBy: actor.userId,
        submittedAt: new Date(),
        status: 'submitted' as const,
      };
      let quoteId: string;
      if (existing) {
        quoteId = existing.id;
        await tx
          .update(rfxQuotes)
          .set({ ...values, revision: existing.revision + 1 })
          .where(eq(rfxQuotes.id, existing.id));
        await tx.delete(rfxQuoteLines).where(eq(rfxQuoteLines.quoteId, existing.id));
      } else {
        const [q] = await tx
          .insert(rfxQuotes)
          .values({ ...values, rfxId: rfx.id, supplierId, round: rs.activeRound })
          .returning({ id: rfxQuotes.id });
        quoteId = q!.id;
      }
      const inserted = await tx
        .insert(rfxQuoteLines)
        .values(
          input.lines.map((l) => ({
            quoteId,
            rfxLineId: l.lineId,
            noBid: l.noBid,
            unitPrice: l.noBid ? null : (l.unitPrice ?? null),
            leadTimeDays: l.noBid ? null : (l.leadTimeDays ?? null),
            moq: l.noBid ? null : (l.moq ?? null),
            toolingCost: l.noBid ? null : (l.toolingCost ?? null),
            remark: l.remark ?? null,
          })),
        )
        .returning({ id: rfxQuoteLines.id, rfxLineId: rfxQuoteLines.rfxLineId });
      const toInsert = inserted.flatMap((q) => {
        const b = breakdowns.get(q.rfxLineId);
        return b
          ? [{ quoteLineId: q.id, currency: rfx.currency, total: b.total, totals: b.totals, lines: b.lines }]
          : [];
      });
      if (toInsert.length) await tx.insert(costBreakdowns).values(toInsert);
      await tx
        .update(rfxSuppliers)
        .set({ status: 'quoted', declineReason: null, updatedAt: new Date() })
        .where(eq(rfxSuppliers.id, rs.id));
      // The audit trail records a fingerprint of the sealed contents, not the prices themselves.
      const fingerprint = createHash('sha256')
        .update(JSON.stringify({ ...input, round: rs.activeRound }))
        .digest('hex');
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.quote_submit',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: existing
          ? t`견적 재제출 ${rfx.code} ${rs.activeRound}차`
          : t`견적 제출 ${rfx.code} ${rs.activeRound}차`,
        data: {
          supplierId,
          round: rs.activeRound,
          revision: (existing?.revision ?? 0) + 1,
          sha256: fingerprint,
        },
      });
    });
    return this.portalGet(rfxId, actor);
  }

  async portalDecline(rfxId: string, reason: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    await this.db.transaction(async (tx) => {
      const { rfx, rs } = await this.portalAccess(tx, rfxId, supplierId, true);
      if (rfx.status !== 'published' || rs.activeRound !== rfx.currentRound)
        throw invalidState(t`지금은 불참으로 응답할 수 없습니다.`);
      if (rs.status === 'quoted') throw invalidState(t`이미 견적을 제출했습니다.`);
      await tx
        .update(rfxSuppliers)
        .set({ status: 'declined', declineReason: reason, updatedAt: new Date() })
        .where(eq(rfxSuppliers.id, rs.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.decline',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`견적 불참 ${rfx.code}`,
        data: { supplierId, reason },
      });
    });
    return this.portalGet(rfxId, actor);
  }

  async portalAsk(rfxId: string, body: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    await this.db.transaction(async (tx) => {
      const { rfx, rs } = await this.portalAccess(tx, rfxId, supplierId, true);
      if (rfx.status !== 'published' || rs.status === 'declined')
        throw invalidState(t`견적 접수중에만 질문할 수 있습니다.`);
      await tx
        .insert(rfxMessages)
        .values({ rfxId: rfx.id, supplierId, authorType: 'supplier', authorUserId: actor.userId, body });
      if (rfx.ownerId) {
        const [owner] = await tx.select({ email: users.email }).from(users).where(eq(users.id, rfx.ownerId));
        const [s] = await tx
          .select({ name: suppliers.name })
          .from(suppliers)
          .where(eq(suppliers.id, supplierId));
        if (owner) {
          await queueMail(tx, {
            to: owner.email,
            subject: () => t`[RFx 질문] ${rfx.code} ${rfx.title}`,
            body: () =>
              t`${s?.name ?? t`협력사`}에서 질문을 등록했습니다.\n\n${body}\n\nClaude 또는 ChatGPT에서 "${rfx.code} 질문 보여줘"라고 요청해 답변하세요.`,
            relatedType: 'rfx',
            relatedId: rfx.id,
          });
        }
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'rfx.question',
        entityType: 'rfx',
        entityId: rfx.id,
        summary: t`RFx 질문 ${rfx.code}`,
        data: { supplierId },
      });
    });
    return this.portalGet(rfxId, actor);
  }

  // ================================================================ helpers

  private portalLink(rfxId: string) {
    return `${this.opts.portalUrl}/portal/?rfx=${rfxId}`;
  }

  private async portalAccess(db: DbOrTx, rfxId: string, supplierId: string, lock = false) {
    const rfx = lock ? await this.lock(db, rfxId) : await this.row(db, rfxId);
    const [rs] = await db
      .select()
      .from(rfxSuppliers)
      .where(and(eq(rfxSuppliers.rfxId, rfxId), eq(rfxSuppliers.supplierId, supplierId)));
    // Not invited (or still a draft) looks the same as not existing.
    if (!rs || rfx.status === 'draft') throw notFound(t`견적 요청`, rfxId);
    return { rfx, rs };
  }

  private async row(db: DbOrTx, rfxId: string): Promise<RfxRow> {
    const [r] = await db.select().from(rfxEvents).where(eq(rfxEvents.id, rfxId)).limit(1);
    if (!r) throw notFound('RFx', rfxId);
    return r;
  }

  private async lock(db: DbOrTx, rfxId: string): Promise<RfxRow> {
    const [r] = await db.select().from(rfxEvents).where(eq(rfxEvents.id, rfxId)).for('update').limit(1);
    if (!r) throw notFound('RFx', rfxId);
    return r;
  }

  private async round(db: DbOrTx, rfxId: string, round: number) {
    const [r] = await db
      .select()
      .from(rfxRounds)
      .where(and(eq(rfxRounds.rfxId, rfxId), eq(rfxRounds.round, round)));
    if (!r) throw notFound(t`RFx 차수`, `${round}`);
    return r;
  }

  private async summary(db: DbOrTx, r: RfxRow): Promise<RfxSummary> {
    const [[lineCount], sup, [round], [owner]] = await Promise.all([
      db.select({ n: count() }).from(rfxLines).where(eq(rfxLines.rfxId, r.id)),
      this.respondedCount(db, r.id, r.currentRound),
      db
        .select({ dueAt: rfxRounds.dueAt })
        .from(rfxRounds)
        .where(and(eq(rfxRounds.rfxId, r.id), eq(rfxRounds.round, r.currentRound))),
      r.ownerId
        ? db.select({ name: users.name }).from(users).where(eq(users.id, r.ownerId))
        : Promise.resolve([]),
    ]);
    return {
      id: r.id,
      code: r.code,
      rfxType: r.rfxType,
      typeLabel: RFX_TYPE_LABELS[r.rfxType],
      title: r.title,
      status: r.status,
      statusLabel: RFX_STATUS_LABELS[r.status],
      currency: r.currency,
      currentRound: r.currentRound,
      dueAt: round?.dueAt.toISOString() ?? null,
      lineCount: lineCount?.n ?? 0,
      supplierCount: sup.total,
      respondedCount: sup.quoted + sup.declined,
      owner: owner?.name ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  /** Invitation states of the suppliers in the given round. */
  private async respondedCount(db: DbOrTx, rfxId: string, round: number) {
    const rows = await db
      .select({ status: rfxSuppliers.status, activeRound: rfxSuppliers.activeRound })
      .from(rfxSuppliers)
      .where(eq(rfxSuppliers.rfxId, rfxId));
    const inRound = rows.filter((r) => r.activeRound === round);
    return {
      total: rows.length,
      quoted: inRound.filter((r) => r.status === 'quoted').length,
      declined: inRound.filter((r) => r.status === 'declined').length,
      pending: inRound.filter((r) => r.status === 'invited' || r.status === 'viewed').length,
    };
  }

  private async lineViews(db: DbOrTx, rfxId: string): Promise<RfxLineView[]> {
    const rows = await db
      .select({ l: rfxLines, i: { id: items.id, code: items.code, name: items.name, spec: items.spec } })
      .from(rfxLines)
      .innerJoin(items, eq(items.id, rfxLines.itemId))
      .where(eq(rfxLines.rfxId, rfxId))
      .orderBy(asc(rfxLines.lineNo));
    return rows.map(({ l, i }) => ({
      id: l.id,
      lineNo: l.lineNo,
      item: i,
      qty: l.qty,
      uom: l.uom,
      needBy: l.needBy,
      targetPrice: l.targetPrice,
      note: l.note,
    }));
  }

  private async visibleQuotes(db: DbOrTx, rfxId: string, rounds: number[]) {
    return db
      .select({ quote: rfxQuotes, supplier: { code: suppliers.code, name: suppliers.name } })
      .from(rfxQuotes)
      .innerJoin(suppliers, eq(suppliers.id, rfxQuotes.supplierId))
      .where(
        and(eq(rfxQuotes.rfxId, rfxId), eq(rfxQuotes.status, 'submitted'), inArray(rfxQuotes.round, rounds)),
      );
  }

  private resolveLines(tx: DbOrTx, lines: RfxLineInput[]) {
    return resolveItemLines(tx, lines);
  }

  private async resolveSuppliers(tx: DbOrTx, rfxType: RfxType, ids: string[], codes: string[]) {
    if (!ids.length && !codes.length) return [];
    const rows = await tx
      .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name, status: suppliers.status })
      .from(suppliers)
      .where(
        or(
          ids.length ? inArray(suppliers.id, ids) : sql`false`,
          codes.length ? inArray(suppliers.code, codes) : sql`false`,
        ),
      );
    const missing = [
      ...ids.filter((id) => !rows.some((r) => r.id === id)),
      ...codes.filter((c) => !rows.some((r) => r.code === c)),
    ];
    if (missing.length) throw notFound(t`협력사`, missing.join(', '));
    const bad = rows.filter((r) => !ELIGIBLE[rfxType].includes(r.status));
    if (bad.length) {
      throw new DomainError(
        'VALIDATION',
        rfxType === 'rfi'
          ? t`${RFX_TYPE_LABELS[rfxType]}에는 거래정지·거래불가가 아닌 협력사만 초대할 수 있습니다: ${bad.map((b) => b.name).join(', ')}`
          : t`${RFX_TYPE_LABELS[rfxType]}에는 승인된 협력사만 초대할 수 있습니다: ${bad.map((b) => b.name).join(', ')}`,
      );
    }
    return rows;
  }

  private async avlSuppliers(itemIds: string[], rfxType: RfxType, tx: DbOrTx) {
    const coverage = await this.avl.coverage(itemIds);
    const ids = new Set<string>();
    for (const c of coverage.values()) for (const s of c.suppliers) if (s.usable) ids.add(s.id);
    if (!ids.size) return [];
    const ok = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(inArray(suppliers.id, [...ids]), inArray(suppliers.status, ELIGIBLE[rfxType])));
    return ok.map((o) => o.id);
  }

  private async invitedSuppliers(db: DbOrTx, rfxId: string, round?: number) {
    const rows = await db
      .select({
        id: suppliers.id,
        name: suppliers.name,
        status: suppliers.status,
        activeRound: rfxSuppliers.activeRound,
        invite: rfxSuppliers.status,
      })
      .from(rfxSuppliers)
      .innerJoin(suppliers, eq(suppliers.id, rfxSuppliers.supplierId))
      .where(eq(rfxSuppliers.rfxId, rfxId));
    return rows.filter(
      (r) =>
        (round === undefined || r.activeRound === round) && (round === undefined || r.invite !== 'declined'),
    );
  }

  private async mailSupplier(tx: DbOrTx, supplierId: string, rfx: RfxRow, subject: MailText, body: MailText) {
    const recipients = await tx
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.supplierId, supplierId), eq(users.status, 'active')));
    for (const r of recipients) {
      await queueMail(tx, { to: r.email, subject, body, relatedType: 'rfx', relatedId: rfx.id });
    }
  }
}

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}

function canQuote(rfx: RfxRow, rs: typeof rfxSuppliers.$inferSelect, dueAt: Date | null | undefined) {
  return (
    rfx.status === 'published' &&
    rs.activeRound === rfx.currentRound &&
    rs.status !== 'declined' &&
    !!dueAt &&
    dueAt.getTime() > Date.now()
  );
}

function futureDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new DomainError('VALIDATION', t`마감 일시 형식이 올바르지 않습니다.`);
  if (d.getTime() <= Date.now() + 60_000)
    throw new DomainError('VALIDATION', t`마감 일시는 지금 이후여야 합니다.`);
  return d;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function fmtDateTime(d: Date) {
  return d.toLocaleString(intlLocale(), { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
}

/** Resolves item lines (by id or code), checking the item is active, unique and the unit exists. */
export async function resolveItemLines(tx: DbOrTx, lines: RfxLineInput[]) {
  const ids = lines.map((l) => l.itemId).filter((v): v is string => !!v);
  const codes = lines.map((l) => l.itemCode).filter((v): v is string => !!v);
  const found = await tx
    .select({ id: items.id, code: items.code, uom: items.uom, status: items.status })
    .from(items)
    .where(
      or(
        ids.length ? inArray(items.id, ids) : sql`false`,
        codes.length ? inArray(items.code, codes) : sql`false`,
      ),
    );
  const units = new Set((await tx.select({ code: uoms.code }).from(uoms)).map((u) => u.code));
  const seen = new Set<string>();
  return lines.map((l) => {
    const item = found.find((i) => (l.itemId ? i.id === l.itemId : i.code === l.itemCode));
    if (!item) throw notFound(t`품목`, l.itemId ?? l.itemCode ?? '');
    if (item.status !== 'active')
      throw new DomainError('VALIDATION', t`사용 중지된 품목입니다: ${item.code}`);
    if (seen.has(item.id))
      throw new DomainError('VALIDATION', t`같은 품목이 두 번 들어 있습니다: ${item.code}`);
    seen.add(item.id);
    const uom = l.uom ?? item.uom;
    if (!units.has(uom)) throw new DomainError('VALIDATION', t`등록되지 않은 단위입니다: ${uom}`);
    return {
      itemId: item.id,
      qty: l.qty,
      uom,
      needBy: l.needBy ?? null,
      targetPrice: l.targetPrice ?? null,
      note: l.note ?? null,
    };
  });
}
