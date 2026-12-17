import { createHash } from 'node:crypto';
import {
  auctionBids,
  auctionLines,
  auctionSuppliers,
  auctions,
  type Db,
  type DbOrTx,
  items,
  rfxEvents,
  suppliers,
  users,
} from '@zaidentia/db';
import {
  AUCTION_STATUS_LABELS,
  AUCTION_VISIBILITY_LABELS,
  type AuctionCreateInput,
  type AuctionDecrementType,
  type AuctionListInput,
  type AuctionStatus,
  type AuctionUpdateInput,
  type AuctionVisibility,
  type Page,
  type PortalBidInput,
  type RfxLineInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, lte, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { type MailText, queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import type { ApprovalRequestRow, ApprovalService } from '../approvals/approval.service.js';
import { escapeLike } from '../masterdata/suppliers.service.js';
import { type PriceService, today } from '../pricing/price.service.js';
import { type RfxService, resolveItemLines } from './rfx.service.js';

export const AUCTION_AWARD = 'auction_award';

type AuctionRow = typeof auctions.$inferSelect;

const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (part: number, whole: number | null) =>
  whole ? Math.round(((whole - part) / whole) * 10_000) / 100 : null;

export interface AuctionSummary {
  id: string;
  code: string;
  title: string;
  status: AuctionStatus;
  statusLabel: string;
  currency: string;
  visibility: AuctionVisibility;
  visibilityLabel: string;
  startsAt: string;
  endsAt: string;
  lineCount: number;
  supplierCount: number;
  bidderCount: number;
  bestTotal: number | null;
  owner: string | null;
  createdAt: string;
}

export interface RankingRow {
  supplierId: string;
  code: string;
  name: string;
  accepted: boolean;
  bidCount: number;
  bestTotal: number | null;
  lastBidAt: string | null;
  rank: number | null;
  /** Saving of the best bid against the baseline, in percent. */
  savingPct: number | null;
}

export interface AuctionDetail extends AuctionSummary {
  description: string | null;
  plannedEndsAt: string;
  extensionMinutes: number;
  maxExtensions: number;
  extensionCount: number;
  decrementType: AuctionDecrementType;
  decrementValue: number;
  ceilingTotal: number | null;
  baselineTotal: number | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  rfx: { id: string; code: string } | null;
  lines: Array<{
    id: string;
    lineNo: number;
    item: { id: string; code: string; name: string; spec: string | null };
    qty: number;
    uom: string;
    targetPrice: number | null;
    note: string | null;
    /** Unit price of the current leader. */
    leaderUnitPrice: number | null;
  }>;
  ranking: RankingRow[];
  /** Latest bids, newest first. */
  bids: Array<{ supplierName: string; total: number; at: string }>;
  savings: { vsBaselinePct: number | null; vsCeilingPct: number | null; amount: number | null };
  award: { supplierId: string; name: string; total: number } | null;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  serverTime: string;
  can: { write: boolean; award: boolean };
}

/**
 * Reverse auctions (ADR-0011): a lot of lines, live bidding from the portal, soft close and an
 * award that goes through the approval engine and writes the price master.
 */
export class AuctionService {
  constructor(
    private readonly db: Db,
    private readonly approvals: ApprovalService,
    private readonly rfx: RfxService,
    private readonly prices: PriceService,
    private readonly opts: { portalUrl: string },
  ) {
    approvals.register(AUCTION_AWARD, {
      onApproved: (tx, req, actor) => this.finalizeAward(tx, req, actor),
      onClosed: (tx, req, outcome, actor) => this.reopenAfterAward(tx, req, outcome, actor),
    });
  }

  // ================================================================ buyer side

  async create(input: AuctionCreateInput, actor: Actor): Promise<AuctionDetail> {
    requirePermission(actor, 'auction:manage');
    const startsAt = futureDate(input.startsAt);
    return this.db.transaction(async (tx) => {
      let lineInputs: RfxLineInput[] = [...input.lines];
      let supplierIds = [...input.supplierIds];
      let baseline: number | null = input.baselineTotal ?? null;
      let currency = input.currency.toUpperCase();
      let rfxId: string | null = null;
      if (input.fromRfxId) {
        const cmp = await this.rfx.compare(input.fromRfxId, actor, tx);
        if (cmp.rfx.status !== 'opened') {
          throw invalidState(
            t`개찰 완료된 RFx에서만 역경매를 만들 수 있습니다 (현재: ${cmp.rfx.statusLabel}).`,
          );
        }
        rfxId = cmp.rfx.id;
        currency = cmp.rfx.currency;
        if (!lineInputs.length) {
          lineInputs = cmp.lines.map((l) => ({
            itemId: l.item.id,
            qty: l.qty,
            uom: l.uom,
            targetPrice: l.targetPrice ?? undefined,
          }));
        }
        // Suppliers who priced every line can take part; the best of them is the baseline.
        const full = cmp.suppliers.filter((s) => s.linesBid === cmp.lines.length);
        if (!supplierIds.length && !input.supplierCodes.length) supplierIds = full.map((s) => s.supplierId);
        if (baseline === null && full.length) baseline = Math.min(...full.map((s) => s.total));
      }
      const lines = await resolveItemLines(tx, lineInputs);
      const invited = await this.resolveSuppliers(tx, supplierIds, input.supplierCodes);
      const code = await nextNumber(tx, 'auction', {
        prefix: 'AUC',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);
      const ceiling = input.ceilingTotal === undefined ? baseline : input.ceilingTotal;
      const [a] = await tx
        .insert(auctions)
        .values({
          code,
          title: input.title,
          description: input.description,
          currency,
          visibility: input.visibility,
          startsAt,
          endsAt,
          plannedEndsAt: endsAt,
          extensionMinutes: input.extensionMinutes,
          maxExtensions: input.maxExtensions,
          decrementType: input.decrementType,
          decrementValue: input.decrementValue,
          ceilingTotal: ceiling,
          baselineTotal: baseline,
          paymentTerms: input.paymentTerms,
          deliveryTerms: input.deliveryTerms,
          rfxId,
          ownerId: actor.userId,
        })
        .returning();
      await tx
        .insert(auctionLines)
        .values(lines.map((l, i) => ({ ...l, auctionId: a!.id, lineNo: (i + 1) * 10 })));
      if (invited.length) {
        await tx
          .insert(auctionSuppliers)
          .values(invited.map((s) => ({ auctionId: a!.id, supplierId: s.id })));
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'auction.create',
        entityType: 'auction',
        entityId: a!.id,
        summary: t`역경매 작성 ${code}: ${input.title} (${lines.length}개 라인, 협력사 ${invited.length}곳)`,
        data: { rfxId, ceiling, baseline },
      });
      return this.detail(a!.id, actor, tx);
    });
  }

  async update(input: AuctionUpdateInput, actor: Actor): Promise<AuctionDetail> {
    requirePermission(actor, 'auction:manage');
    return this.db.transaction(async (tx) => {
      const a = await this.lock(tx, input.auctionId);
      if (a.status !== 'draft') throw invalidState(t`작성중인 역경매만 고칠 수 있습니다.`);
      const set: Partial<typeof auctions.$inferInsert> = { updatedAt: new Date() };
      for (const k of [
        'title',
        'description',
        'visibility',
        'decrementType',
        'decrementValue',
        'extensionMinutes',
        'maxExtensions',
        'ceilingTotal',
        'baselineTotal',
      ] as const) {
        if (input[k] !== undefined) (set as Record<string, unknown>)[k] = input[k];
      }
      if (input.startsAt !== undefined || input.durationMinutes !== undefined) {
        const startsAt = input.startsAt ? futureDate(input.startsAt) : a.startsAt;
        const minutes =
          input.durationMinutes ?? Math.round((a.plannedEndsAt.getTime() - a.startsAt.getTime()) / 60_000);
        set.startsAt = startsAt;
        set.endsAt = set.plannedEndsAt = new Date(startsAt.getTime() + minutes * 60_000);
      }
      await tx.update(auctions).set(set).where(eq(auctions.id, a.id));
      if (input.lines) {
        const lines = await resolveItemLines(tx, input.lines);
        await tx.delete(auctionLines).where(eq(auctionLines.auctionId, a.id));
        await tx
          .insert(auctionLines)
          .values(lines.map((l, i) => ({ ...l, auctionId: a.id, lineNo: (i + 1) * 10 })));
      }
      if (input.supplierIds || input.supplierCodes) {
        const invited = await this.resolveSuppliers(tx, input.supplierIds ?? [], input.supplierCodes ?? []);
        await tx.delete(auctionSuppliers).where(eq(auctionSuppliers.auctionId, a.id));
        if (invited.length) {
          await tx
            .insert(auctionSuppliers)
            .values(invited.map((s) => ({ auctionId: a.id, supplierId: s.id })));
        }
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'auction.update',
        entityType: 'auction',
        entityId: a.id,
        summary: t`역경매 수정 ${a.code}`,
        data: { fields: Object.keys(input).filter((k) => k !== 'auctionId') },
      });
      return this.detail(a.id, actor, tx);
    });
  }

  async publish(auctionId: string, actor: Actor): Promise<AuctionDetail> {
    requirePermission(actor, 'auction:manage');
    return this.db.transaction(async (tx) => {
      const a = await this.lock(tx, auctionId);
      if (a.status !== 'draft') throw invalidState(t`이미 ${AUCTION_STATUS_LABELS[a.status]} 상태입니다.`);
      if (a.startsAt.getTime() <= Date.now()) {
        throw new DomainError('VALIDATION', t`시작 일시가 지났습니다. 시작 일시를 바꾼 뒤 공지하세요.`);
      }
      const [{ n } = { n: 0 }] = await tx
        .select({ n: count() })
        .from(auctionLines)
        .where(eq(auctionLines.auctionId, a.id));
      if (!n) throw new DomainError('VALIDATION', t`라인이 없습니다.`);
      const invited = await this.invited(tx, a.id);
      if (invited.length < 2)
        throw new DomainError('VALIDATION', t`역경매에는 협력사가 2곳 이상 필요합니다.`);
      const blocked = invited.filter((s) => s.status !== 'approved');
      if (blocked.length) {
        throw new DomainError(
          'VALIDATION',
          t`승인된 협력사만 참여할 수 있습니다: ${blocked.map((s) => s.name).join(', ')}`,
        );
      }
      const now = new Date();
      await tx
        .update(auctions)
        .set({ status: 'scheduled', publishedAt: now, updatedAt: now })
        .where(eq(auctions.id, a.id));
      for (const s of invited) {
        await this.mailSupplier(
          tx,
          s.id,
          a,
          () => t`[역경매 초대] ${a.title}`,
          () =>
            t`${s.name} 담당자님,\n\n${a.code} "${a.title}" 역경매에 초대되었습니다.\n시작: ${fmt(a.startsAt)}\n종료 예정: ${fmt(a.endsAt)} (마감 ${a.extensionMinutes}분 안에 입찰이 들어오면 연장)\n${a.ceilingTotal ? t`시작가(합계 상한): ${won(a.ceilingTotal)} ${a.currency}\n` : ''}\n입찰 전에 협력사 포털에서 입찰 규칙에 동의해 주세요.\n${this.portalLink(a.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'auction.publish',
        entityType: 'auction',
        entityId: a.id,
        summary: t`역경매 공지 ${a.code}: 협력사 ${invited.length}곳, ${fmt(a.startsAt)} 시작`,
      });
      return this.detail(a.id, actor, tx);
    });
  }

  async extend(input: { auctionId: string; minutes: number; reason: string }, actor: Actor) {
    requirePermission(actor, 'auction:manage');
    return this.db.transaction(async (tx) => {
      const a = await this.lock(tx, input.auctionId);
      const status = effectiveStatus(a);
      if (status !== 'scheduled' && status !== 'running') {
        throw invalidState(t`${AUCTION_STATUS_LABELS[status]} 상태에서는 연장할 수 없습니다.`);
      }
      const endsAt = new Date(a.endsAt.getTime() + input.minutes * 60_000);
      await tx.update(auctions).set({ endsAt, updatedAt: new Date() }).where(eq(auctions.id, a.id));
      for (const s of await this.invited(tx, a.id)) {
        await this.mailSupplier(
          tx,
          s.id,
          a,
          () => t`[역경매 연장] ${a.title}`,
          () =>
            t`${a.code} "${a.title}" 역경매 종료가 ${fmt(endsAt)}로 연장되었습니다.\n사유: ${input.reason}\n${this.portalLink(a.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'auction.extend',
        entityType: 'auction',
        entityId: a.id,
        summary: t`역경매 수동 연장 ${a.code}: ${input.minutes}분 → ${fmt(endsAt)}`,
        data: { reason: input.reason },
      });
      return this.detail(a.id, actor, tx);
    });
  }

  async cancel(input: { auctionId: string; reason: string }, actor: Actor): Promise<AuctionDetail> {
    requirePermission(actor, 'auction:manage');
    return this.db.transaction(async (tx) => {
      const a = await this.lock(tx, input.auctionId);
      if (['awarding', 'awarded', 'cancelled'].includes(a.status)) {
        throw invalidState(
          a.status === 'awarding'
            ? t`낙찰 결재가 진행 중입니다. 결재를 회수한 뒤 취소하세요.`
            : t`이미 ${AUCTION_STATUS_LABELS[a.status]} 상태입니다.`,
        );
      }
      const now = new Date();
      await tx
        .update(auctions)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: input.reason, updatedAt: now })
        .where(eq(auctions.id, a.id));
      if (a.status !== 'draft') {
        for (const s of await this.invited(tx, a.id)) {
          await this.mailSupplier(
            tx,
            s.id,
            a,
            () => t`[역경매 취소] ${a.title}`,
            () => t`${a.code} "${a.title}" 역경매가 취소되었습니다.\n사유: ${input.reason}`,
          );
        }
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'auction.cancel',
        entityType: 'auction',
        entityId: a.id,
        summary: t`역경매 취소 ${a.code}`,
        data: { reason: input.reason },
      });
      return this.detail(a.id, actor, tx);
    });
  }

  /** Moves auctions along the clock (worker): scheduled → running → closed. */
  async tick(now = new Date()): Promise<{ started: number; closed: number }> {
    const due = await this.db
      .select({ id: auctions.id })
      .from(auctions)
      .where(
        or(
          and(eq(auctions.status, 'scheduled'), lte(auctions.startsAt, now)),
          and(inArray(auctions.status, ['scheduled', 'running']), lte(auctions.endsAt, now)),
        ),
      );
    let started = 0;
    let closed = 0;
    for (const { id } of due) {
      await this.db.transaction(async (tx) => {
        const a = await this.lock(tx, id);
        const status = effectiveStatus(a, now);
        if (status === a.status) return;
        if (status === 'running') {
          await tx.update(auctions).set({ status, updatedAt: now }).where(eq(auctions.id, a.id));
          started++;
          return;
        }
        if (status !== 'closed') return;
        await tx.update(auctions).set({ status, closedAt: now, updatedAt: now }).where(eq(auctions.id, a.id));
        closed++;
        const ranking = await this.ranking(tx, a);
        const leader = ranking.find((r) => r.rank === 1);
        await appendAudit(tx, {
          channel: 'system',
          actorType: 'system',
          action: 'auction.close',
          entityType: 'auction',
          entityId: a.id,
          summary: t`역경매 종료 ${a.code}: 입찰 ${ranking.filter((r) => r.bidCount).length}개사${leader ? t`, 1위 ${leader.name} ${won(leader.bestTotal!)}` : ''}`,
        });
        if (a.ownerId) {
          const [owner] = await tx.select({ email: users.email }).from(users).where(eq(users.id, a.ownerId));
          if (owner) {
            await queueMail(tx, {
              to: owner.email,
              subject: () => t`[역경매 종료] ${a.title}`,
              body: () =>
                t`${a.code} "${a.title}" 역경매가 종료되었습니다.\n\n${
                  ranking
                    .filter((r) => r.bestTotal !== null)
                    .map(
                      (r) =>
                        t`${r.rank}위 ${r.name}: ${won(r.bestTotal!)} ${a.currency} (입찰 ${r.bidCount}회)`,
                    )
                    .join('\n') || t`입찰이 없었습니다.`
                }\n\n낙찰은 SRM에서 결재를 올려 확정하세요.`,
              relatedType: 'auction',
              relatedId: a.id,
            });
          }
        }
      });
    }
    return { started, closed };
  }

  async proposeAward(input: { auctionId: string; supplierId: string; reason: string }, actor: Actor) {
    requirePermission(actor, 'rfx:award');
    return this.db.transaction(async (tx) => {
      const a = await this.lock(tx, input.auctionId);
      if (effectiveStatus(a) !== 'closed') {
        throw invalidState(
          t`${AUCTION_STATUS_LABELS[effectiveStatus(a)]} 상태에서는 낙찰을 상신할 수 없습니다. 종료 후에 하세요.`,
        );
      }
      if (a.status !== 'closed') {
        await tx
          .update(auctions)
          .set({ status: 'closed', closedAt: new Date() })
          .where(eq(auctions.id, a.id));
      }
      const ranking = await this.ranking(tx, a);
      const winner = ranking.find((r) => r.supplierId === input.supplierId);
      if (!winner || winner.bestTotal === null) {
        throw new DomainError('VALIDATION', t`입찰하지 않은 협력사는 낙찰할 수 없습니다.`);
      }
      const bid = await this.bestBid(tx, a.id, winner.supplierId);
      const lines = await this.lineRows(tx, a.id);
      const req = await this.approvals.submit(
        tx,
        {
          subjectType: AUCTION_AWARD,
          subjectId: a.id,
          title: t`${a.code} ${a.title} 낙찰`,
          snapshot: {
            auctionCode: a.code,
            auctionTitle: a.title,
            currency: a.currency,
            winner: winner.name,
            winnerRank: winner.rank,
            total: winner.bestTotal,
            ceilingTotal: a.ceilingTotal,
            baselineTotal: a.baselineTotal,
            savingVsBaselinePct: pct(winner.bestTotal, a.baselineTotal),
            extensions: a.extensionCount,
            ranking: ranking
              .filter((r) => r.bestTotal !== null)
              .map((r) => ({ rank: r.rank, supplier: r.name, total: r.bestTotal, bids: r.bidCount })),
            lines: lines.map(({ l, i }) => {
              const unitPrice = bid!.lines.find((x) => x.lineId === l.id)?.unitPrice ?? 0;
              return {
                lineNo: l.lineNo,
                item: `${i.code} ${i.name}`,
                qty: l.qty,
                uom: l.uom,
                unitPrice,
                amount: round2(unitPrice * l.qty),
                targetPrice: l.targetPrice,
              };
            }),
          },
          amount: winner.bestTotal,
          currency: a.currency,
          reason: input.reason,
        },
        actor,
      );
      await tx
        .update(auctions)
        .set({
          status: 'awarding',
          awardSupplierId: winner.supplierId,
          awardTotal: winner.bestTotal,
          approvalRequestId: req.id,
          updatedAt: new Date(),
        })
        .where(eq(auctions.id, a.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'auction.award_propose',
        entityType: 'auction',
        entityId: a.id,
        summary: t`역경매 낙찰 상신 ${a.code}: ${winner.name} ${won(winner.bestTotal)} ${a.currency} (결재 ${req.code})`,
        data: { reason: input.reason, rank: winner.rank },
      });
      return this.detail(a.id, actor, tx);
    });
  }

  private async finalizeAward(tx: DbOrTx, req: ApprovalRequestRow, actor: Actor) {
    const a = await this.lock(tx, req.subjectId);
    if (a.status !== 'awarding' || !a.awardSupplierId) throw invalidState(t`낙찰 결재 대기 상태가 아닙니다.`);
    const now = new Date();
    await tx
      .update(auctions)
      .set({ status: 'awarded', awardedAt: now, updatedAt: now })
      .where(eq(auctions.id, a.id));
    const bid = await this.bestBid(tx, a.id, a.awardSupplierId);
    const lines = await this.lineRows(tx, a.id);
    const from = today();
    for (const { l } of lines) {
      const unitPrice = bid?.lines.find((x) => x.lineId === l.id)?.unitPrice;
      if (unitPrice === undefined) continue;
      await this.prices.apply(
        tx,
        {
          itemId: l.itemId,
          supplierId: a.awardSupplierId,
          currency: a.currency,
          unitPrice,
          uom: l.uom,
          minQty: 0,
          validFrom: from,
          validTo: null,
          paymentTerms: a.paymentTerms,
          deliveryTerms: a.deliveryTerms,
          source: 'auction',
          rfxId: a.rfxId,
          auctionId: a.id,
          reason: t`${a.code} 역경매 낙찰`,
        },
        actor,
      );
    }
    for (const s of await this.invited(tx, a.id)) {
      const won_ = s.id === a.awardSupplierId;
      await this.mailSupplier(
        tx,
        s.id,
        a,
        () => (won_ ? t`[낙찰 안내] ${a.title}` : t`[결과 안내] ${a.title}`),
        () =>
          won_
            ? t`${s.name} 담당자님,\n\n${a.code} "${a.title}" 역경매에서 낙찰되었습니다. 낙찰 합계 ${won(a.awardTotal!)} ${a.currency}.\n라인별 단가는 협력사 포털의 단가 메뉴에서 확인하세요.\n${this.portalLink(a.id)}`
            : t`${s.name} 담당자님,\n\n${a.code} "${a.title}" 역경매에 참여해 주셔서 감사합니다. 아쉽게도 이번에는 선정되지 않았습니다.`,
      );
    }
    await appendAudit(tx, {
      ...actor.audit,
      action: 'auction.award',
      entityType: 'auction',
      entityId: a.id,
      summary: t`역경매 낙찰 확정 ${a.code} (${req.code} 승인)`,
    });
  }

  private async reopenAfterAward(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    outcome: 'rejected' | 'withdrawn',
    actor: Actor,
  ) {
    const a = await this.lock(tx, req.subjectId);
    if (a.status === 'awarding') {
      await tx
        .update(auctions)
        .set({ status: 'closed', awardSupplierId: null, awardTotal: null, updatedAt: new Date() })
        .where(eq(auctions.id, a.id));
    }
    await appendAudit(tx, {
      ...actor.audit,
      action: 'auction.award_reopen',
      entityType: 'auction',
      entityId: a.id,
      summary:
        outcome === 'rejected'
          ? t`역경매 낙찰 결재 반려 ${a.code}: 종료 상태로 되돌림`
          : t`역경매 낙찰 결재 회수 ${a.code}: 종료 상태로 되돌림`,
    });
  }

  async list(input: AuctionListInput, actor: Actor): Promise<Page<AuctionSummary>> {
    requirePermission(actor, 'rfx:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(auctions.status, input.statuses));
    const q = input.query?.trim();
    if (q) {
      const like = `%${escapeLike(q)}%`;
      filters.push(or(ilike(auctions.code, like), ilike(auctions.title, like))!);
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, [total]] = await Promise.all([
      this.db
        .select()
        .from(auctions)
        .where(where)
        .orderBy(desc(auctions.startsAt), desc(auctions.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ n: count() }).from(auctions).where(where),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.summary(this.db, r))),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async detail(auctionId: string, actor: Actor, db: DbOrTx = this.db): Promise<AuctionDetail> {
    requirePermission(actor, 'rfx:read');
    const a = await this.row(db, auctionId);
    const [summary, ranking, lineRows, recent, rfx, approval] = await Promise.all([
      this.summary(db, a),
      this.ranking(db, a),
      this.lineRows(db, a.id),
      db
        .select({ total: auctionBids.total, at: auctionBids.createdAt, name: suppliers.name })
        .from(auctionBids)
        .innerJoin(suppliers, eq(suppliers.id, auctionBids.supplierId))
        .where(eq(auctionBids.auctionId, a.id))
        .orderBy(desc(auctionBids.createdAt))
        .limit(50),
      a.rfxId
        ? db
            .select({ id: rfxEvents.id, code: rfxEvents.code })
            .from(rfxEvents)
            .where(eq(rfxEvents.id, a.rfxId))
        : Promise.resolve([]),
      a.approvalRequestId ? this.approvals.get(a.approvalRequestId, actor, db).catch(() => null) : null,
    ]);
    const leader = ranking.find((r) => r.rank === 1);
    const leaderBid = leader ? await this.bestBid(db, a.id, leader.supplierId) : null;
    const best = leader?.bestTotal ?? null;
    const awardName = a.awardSupplierId
      ? ranking.find((r) => r.supplierId === a.awardSupplierId)?.name
      : null;
    return {
      ...summary,
      description: a.description,
      plannedEndsAt: a.plannedEndsAt.toISOString(),
      extensionMinutes: a.extensionMinutes,
      maxExtensions: a.maxExtensions,
      extensionCount: a.extensionCount,
      decrementType: a.decrementType,
      decrementValue: a.decrementValue,
      ceilingTotal: a.ceilingTotal,
      baselineTotal: a.baselineTotal,
      paymentTerms: a.paymentTerms,
      deliveryTerms: a.deliveryTerms,
      rfx: rfx[0] ?? null,
      lines: lineRows.map(({ l, i }) => ({
        id: l.id,
        lineNo: l.lineNo,
        item: i,
        qty: l.qty,
        uom: l.uom,
        targetPrice: l.targetPrice,
        note: l.note,
        leaderUnitPrice: leaderBid?.lines.find((x) => x.lineId === l.id)?.unitPrice ?? null,
      })),
      ranking,
      bids: recent.map((b) => ({ supplierName: b.name, total: b.total, at: b.at.toISOString() })),
      savings: {
        vsBaselinePct: best !== null ? pct(best, a.baselineTotal) : null,
        vsCeilingPct: best !== null ? pct(best, a.ceilingTotal) : null,
        amount: best !== null && a.baselineTotal ? round2(a.baselineTotal - best) : null,
      },
      award:
        a.awardSupplierId && a.awardTotal !== null
          ? { supplierId: a.awardSupplierId, name: awardName ?? '', total: a.awardTotal }
          : null,
      approval: approval
        ? { id: approval.id, code: approval.code, status: approval.status, statusLabel: approval.statusLabel }
        : null,
      serverTime: new Date().toISOString(),
      can: {
        write: actor.permissions.has('auction:manage'),
        award: actor.permissions.has('rfx:award'),
      },
    };
  }

  // ================================================================ supplier side (portal)

  async portalList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select({ a: auctions })
      .from(auctionSuppliers)
      .innerJoin(auctions, eq(auctions.id, auctionSuppliers.auctionId))
      .where(and(eq(auctionSuppliers.supplierId, supplierId), isNotNull(auctions.publishedAt)))
      .orderBy(desc(auctions.startsAt));
    return rows.map(({ a }) => {
      const status = effectiveStatus(a);
      return {
        id: a.id,
        code: a.code,
        title: a.title,
        status,
        statusLabel: portalStatusLabel(status),
        startsAt: a.startsAt.toISOString(),
        endsAt: a.endsAt.toISOString(),
        result:
          a.status === 'awarded' ? (a.awardSupplierId === supplierId ? 'awarded' : 'not_awarded') : null,
      };
    });
  }

  async portalGet(auctionId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    const { a, as } = await this.portalAccess(this.db, auctionId, supplierId);
    if (!as.viewedAt) {
      await this.db
        .update(auctionSuppliers)
        .set({ viewedAt: new Date() })
        .where(eq(auctionSuppliers.id, as.id));
    }
    return this.portalView(this.db, a, as, supplierId);
  }

  async portalAccept(auctionId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const { a, as } = await this.portalAccess(tx, auctionId, supplierId);
      if (!['scheduled', 'running'].includes(effectiveStatus(a)))
        throw invalidState(t`이미 종료된 역경매입니다.`);
      if (!as.acceptedAt) {
        await tx
          .update(auctionSuppliers)
          .set({ acceptedAt: new Date(), acceptedBy: actor.userId })
          .where(eq(auctionSuppliers.id, as.id));
        await appendAudit(tx, {
          ...actor.audit,
          action: 'auction.accept_rules',
          entityType: 'auction',
          entityId: a.id,
          summary: t`역경매 규칙 동의 ${a.code}`,
          data: { supplierId },
        });
      }
      const [fresh] = await tx.select().from(auctionSuppliers).where(eq(auctionSuppliers.id, as.id));
      return this.portalView(tx, a, fresh!, supplierId);
    });
  }

  async portalBid(auctionId: string, input: PortalBidInput, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      // The row lock serialises bids, so ranks and extensions are decided one bid at a time.
      const { a, as } = await this.portalAccess(tx, auctionId, supplierId, true);
      const now = new Date();
      const status = effectiveStatus(a, now);
      if (status === 'scheduled') throw invalidState(t`아직 시작 전입니다. 시작: ${fmt(a.startsAt)}`);
      if (status !== 'running') throw invalidState(t`역경매가 종료되었습니다.`);
      if (!as.acceptedAt) throw invalidState(t`입찰 규칙에 먼저 동의하세요.`);
      const [sup] = await tx
        .select({ status: suppliers.status })
        .from(suppliers)
        .where(eq(suppliers.id, supplierId));
      if (sup?.status !== 'approved') throw forbidden(t`거래가 승인된 협력사만 입찰할 수 있습니다.`);

      const lines = await tx.select().from(auctionLines).where(eq(auctionLines.auctionId, a.id));
      const byId = new Map(input.lines.map((l) => [l.lineId, l.unitPrice]));
      if (byId.size !== input.lines.length)
        throw new DomainError('VALIDATION', t`같은 라인이 두 번 들어 있습니다.`);
      const missing = lines.filter((l) => !byId.has(l.id));
      if (missing.length || byId.size !== lines.length) {
        throw new DomainError('VALIDATION', t`모든 라인의 단가를 입력해야 합니다.`);
      }
      const total = round2(lines.reduce((s, l) => s + byId.get(l.id)! * l.qty, 0));
      if (a.ceilingTotal !== null && total > a.ceilingTotal) {
        throw new DomainError(
          'VALIDATION',
          t`입찰 합계(${won(total)})가 시작가(${won(a.ceilingTotal)})보다 높습니다.`,
        );
      }
      const prev = await this.bestBid(tx, a.id, supplierId);
      if (prev) {
        const max = maxNextTotal(prev.total, a.decrementType, a.decrementValue);
        if (total > max) {
          throw new DomainError(
            'VALIDATION',
            t`직전 입찰(${won(prev.total)})보다 최소 ${decrementText(a.decrementType, a.decrementValue, a.currency)} 낮아야 합니다. 입찰 가능한 최고 합계: ${won(max)}`,
          );
        }
      }
      const bidLines = lines
        .sort((x, y) => x.lineNo - y.lineNo)
        .map((l) => ({ lineId: l.id, unitPrice: byId.get(l.id)! }));
      const [bid] = await tx
        .insert(auctionBids)
        .values({ auctionId: a.id, supplierId, userId: actor.userId, total, lines: bidLines, createdAt: now })
        .returning();
      // Soft close: a bid in the last minutes moves the end so others can answer.
      const set: Partial<typeof auctions.$inferInsert> = { updatedAt: now };
      if (a.status === 'scheduled') set.status = 'running';
      const window = a.extensionMinutes * 60_000;
      let extended = false;
      if (window > 0 && a.endsAt.getTime() - now.getTime() < window && a.extensionCount < a.maxExtensions) {
        set.endsAt = new Date(now.getTime() + window);
        set.extensionCount = a.extensionCount + 1;
        extended = true;
      }
      await tx.update(auctions).set(set).where(eq(auctions.id, a.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'auction.bid',
        entityType: 'auction',
        entityId: a.id,
        summary: t`역경매 입찰 ${a.code}${extended ? t` (종료 ${a.extensionMinutes}분 연장)` : ''}`,
        data: {
          supplierId,
          bidId: bid!.id,
          sha256: createHash('sha256')
            .update(JSON.stringify({ total, lines: bidLines }))
            .digest('hex'),
        },
      });
      const fresh = await this.row(tx, a.id);
      return this.portalView(tx, fresh, as, supplierId);
    });
  }

  private async portalView(
    db: DbOrTx,
    a: AuctionRow,
    as: typeof auctionSuppliers.$inferSelect,
    supplierId: string,
  ) {
    const status = effectiveStatus(a);
    const [ranking, lineRows, mine] = await Promise.all([
      this.ranking(db, a),
      this.lineRows(db, a.id),
      db
        .select({ total: auctionBids.total, lines: auctionBids.lines, at: auctionBids.createdAt })
        .from(auctionBids)
        .where(and(eq(auctionBids.auctionId, a.id), eq(auctionBids.supplierId, supplierId)))
        .orderBy(desc(auctionBids.createdAt))
        .limit(100),
    ]);
    const me = ranking.find((r) => r.supplierId === supplierId);
    const bidders = ranking.filter((r) => r.bestTotal !== null);
    const myBest = me?.bestTotal ?? null;
    const caps = [
      a.ceilingTotal,
      myBest !== null ? maxNextTotal(myBest, a.decrementType, a.decrementValue) : null,
    ].filter((v): v is number => v !== null);
    const live = status === 'running' || status === 'scheduled';
    return {
      id: a.id,
      code: a.code,
      title: a.title,
      description: a.description,
      currency: a.currency,
      status,
      statusLabel: portalStatusLabel(status),
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
      plannedEndsAt: a.plannedEndsAt.toISOString(),
      serverTime: new Date().toISOString(),
      rules: {
        visibility: a.visibility,
        visibilityLabel: AUCTION_VISIBILITY_LABELS[a.visibility],
        decrementType: a.decrementType,
        decrementValue: a.decrementValue,
        decrementText: decrementText(a.decrementType, a.decrementValue, a.currency),
        extensionMinutes: a.extensionMinutes,
        maxExtensions: a.maxExtensions,
        extensionCount: a.extensionCount,
        ceilingTotal: a.ceilingTotal,
      },
      paymentTerms: a.paymentTerms,
      deliveryTerms: a.deliveryTerms,
      accepted: !!as.acceptedAt,
      // Internal target prices and other suppliers never leave the server.
      lines: lineRows.map(({ l, i }) => ({
        id: l.id,
        lineNo: l.lineNo,
        item: { code: i.code, name: i.name, spec: i.spec },
        qty: l.qty,
        uom: l.uom,
        note: l.note,
      })),
      myBest,
      myBestLines: mine.find((b) => b.total === myBest)?.lines ?? null,
      myRank: me?.rank ?? null,
      bidderCount: bidders.length,
      bestTotal: a.visibility === 'price' ? (bidders[0]?.bestTotal ?? null) : null,
      maxNextTotal: caps.length ? Math.min(...caps) : null,
      canBid: status === 'running' && !!as.acceptedAt,
      myBids: mine.map((b) => ({ total: b.total, at: b.at.toISOString() })),
      result: !live && a.status === 'awarded' ? { awarded: a.awardSupplierId === supplierId } : null,
    };
  }

  // ================================================================ helpers

  /** Best (lowest) bid per supplier, ranked by total then time; invited suppliers without bids last. */
  private async ranking(db: DbOrTx, a: AuctionRow): Promise<RankingRow[]> {
    const invited = await db
      .select({
        id: suppliers.id,
        code: suppliers.code,
        name: suppliers.name,
        acceptedAt: auctionSuppliers.acceptedAt,
      })
      .from(auctionSuppliers)
      .innerJoin(suppliers, eq(suppliers.id, auctionSuppliers.supplierId))
      .where(eq(auctionSuppliers.auctionId, a.id));
    const stats = await db
      .select({
        supplierId: auctionBids.supplierId,
        bidCount: count(),
        best: sql<string>`min(${auctionBids.total})`,
        lastAt: sql<Date>`max(${auctionBids.createdAt})`,
      })
      .from(auctionBids)
      .where(eq(auctionBids.auctionId, a.id))
      .groupBy(auctionBids.supplierId);
    // Ties go to whoever reached the total first.
    const firstAt = await db.execute<{ supplier_id: string; at: Date }>(sql`
      select distinct on (supplier_id) supplier_id, created_at as at
      from ${auctionBids} where auction_id = ${a.id}
      order by supplier_id, total asc, created_at asc`);
    const reachedAt = new Map(
      (firstAt as unknown as Array<{ supplier_id: string; at: Date | string }>).map((r) => [
        r.supplier_id,
        new Date(r.at).getTime(),
      ]),
    );
    const rows: RankingRow[] = invited.map((s) => {
      const st = stats.find((x) => x.supplierId === s.id);
      const best = st ? Number(st.best) : null;
      return {
        supplierId: s.id,
        code: s.code,
        name: s.name,
        accepted: !!s.acceptedAt,
        bidCount: st?.bidCount ?? 0,
        bestTotal: best,
        lastBidAt: st ? new Date(st.lastAt).toISOString() : null,
        rank: null,
        savingPct: best !== null ? pct(best, a.baselineTotal) : null,
      };
    });
    const ranked = rows
      .filter((r) => r.bestTotal !== null)
      .sort(
        (x, y) => x.bestTotal! - y.bestTotal! || reachedAt.get(x.supplierId)! - reachedAt.get(y.supplierId)!,
      );
    ranked.forEach((r, i) => {
      r.rank = i + 1;
    });
    return [
      ...ranked,
      ...rows.filter((r) => r.bestTotal === null).sort((x, y) => x.name.localeCompare(y.name)),
    ];
  }

  private async bestBid(db: DbOrTx, auctionId: string, supplierId: string) {
    const [b] = await db
      .select()
      .from(auctionBids)
      .where(and(eq(auctionBids.auctionId, auctionId), eq(auctionBids.supplierId, supplierId)))
      .orderBy(asc(auctionBids.total), asc(auctionBids.createdAt))
      .limit(1);
    return b ?? null;
  }

  private lineRows(db: DbOrTx, auctionId: string) {
    return db
      .select({ l: auctionLines, i: { id: items.id, code: items.code, name: items.name, spec: items.spec } })
      .from(auctionLines)
      .innerJoin(items, eq(items.id, auctionLines.itemId))
      .where(eq(auctionLines.auctionId, auctionId))
      .orderBy(asc(auctionLines.lineNo));
  }

  private async summary(db: DbOrTx, a: AuctionRow): Promise<AuctionSummary> {
    const status = effectiveStatus(a);
    const [[lines], [sup], [bids], owner] = await Promise.all([
      db.select({ n: count() }).from(auctionLines).where(eq(auctionLines.auctionId, a.id)),
      db.select({ n: count() }).from(auctionSuppliers).where(eq(auctionSuppliers.auctionId, a.id)),
      db
        .select({
          bidders: sql<number>`count(distinct ${auctionBids.supplierId})::int`,
          best: sql<string | null>`min(${auctionBids.total})`,
        })
        .from(auctionBids)
        .where(eq(auctionBids.auctionId, a.id)),
      a.ownerId
        ? db.select({ name: users.name }).from(users).where(eq(users.id, a.ownerId))
        : Promise.resolve([]),
    ]);
    return {
      id: a.id,
      code: a.code,
      title: a.title,
      status,
      statusLabel: AUCTION_STATUS_LABELS[status],
      currency: a.currency,
      visibility: a.visibility,
      visibilityLabel: AUCTION_VISIBILITY_LABELS[a.visibility],
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
      lineCount: lines?.n ?? 0,
      supplierCount: sup?.n ?? 0,
      bidderCount: bids?.bidders ?? 0,
      bestTotal: bids?.best !== null && bids?.best !== undefined ? Number(bids.best) : null,
      owner: owner[0]?.name ?? null,
      createdAt: a.createdAt.toISOString(),
    };
  }

  private async resolveSuppliers(tx: DbOrTx, ids: string[], codes: string[]) {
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
    const bad = rows.filter((r) => r.status !== 'approved');
    if (bad.length) {
      throw new DomainError(
        'VALIDATION',
        t`역경매에는 승인된 협력사만 초대할 수 있습니다: ${bad.map((b) => b.name).join(', ')}`,
      );
    }
    return rows;
  }

  private invited(db: DbOrTx, auctionId: string) {
    return db
      .select({ id: suppliers.id, name: suppliers.name, status: suppliers.status })
      .from(auctionSuppliers)
      .innerJoin(suppliers, eq(suppliers.id, auctionSuppliers.supplierId))
      .where(eq(auctionSuppliers.auctionId, auctionId));
  }

  private async portalAccess(db: DbOrTx, auctionId: string, supplierId: string, lock = false) {
    const a = lock ? await this.lock(db, auctionId) : await this.row(db, auctionId);
    const [as] = await db
      .select()
      .from(auctionSuppliers)
      .where(and(eq(auctionSuppliers.auctionId, auctionId), eq(auctionSuppliers.supplierId, supplierId)));
    // Not invited (or not yet announced) looks the same as not existing.
    if (!as || !a.publishedAt) throw notFound(t`역경매`, auctionId);
    return { a, as };
  }

  private async row(db: DbOrTx, id: string): Promise<AuctionRow> {
    const [r] = await db.select().from(auctions).where(eq(auctions.id, id)).limit(1);
    if (!r) throw notFound(t`역경매`, id);
    return r;
  }

  private async lock(db: DbOrTx, id: string): Promise<AuctionRow> {
    const [r] = await db.select().from(auctions).where(eq(auctions.id, id)).for('update').limit(1);
    if (!r) throw notFound(t`역경매`, id);
    return r;
  }

  private portalLink(id: string) {
    return `${this.opts.portalUrl}/portal/?auction=${id}`;
  }

  private async mailSupplier(
    tx: DbOrTx,
    supplierId: string,
    a: AuctionRow,
    subject: MailText,
    body: MailText,
  ) {
    const recipients = await tx
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.supplierId, supplierId), eq(users.status, 'active')));
    for (const r of recipients) {
      await queueMail(tx, { to: r.email, subject, body, relatedType: 'auction', relatedId: a.id });
    }
  }
}

/** The status the clock implies (the worker persists it within a minute). */
export function effectiveStatus(a: AuctionRow, now = new Date()): AuctionStatus {
  if (a.status === 'scheduled' || a.status === 'running') {
    if (a.endsAt.getTime() <= now.getTime()) return 'closed';
    if (a.startsAt.getTime() <= now.getTime()) return 'running';
    return 'scheduled';
  }
  return a.status;
}

/** Highest total a supplier may bid next, given its previous best. */
export function maxNextTotal(prev: number, type: AuctionDecrementType, value: number) {
  const step = type === 'percent' ? (prev * value) / 100 : value;
  return Math.floor((prev - step) * 100) / 100;
}

function decrementText(type: AuctionDecrementType, value: number, currency: string) {
  return type === 'percent' ? `${value}%` : `${won(value)} ${currency}`;
}

function portalStatusLabel(s: AuctionStatus) {
  // Suppliers do not need to know about internal approval.
  return s === 'awarding' ? t`결과 대기` : AUCTION_STATUS_LABELS[s];
}

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}

function futureDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new DomainError('VALIDATION', t`시작 일시 형식이 올바르지 않습니다.`);
  if (d.getTime() <= Date.now() + 60_000)
    throw new DomainError('VALIDATION', t`시작 일시는 지금 이후여야 합니다.`);
  return d;
}

const won = (n: number) => n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });

function fmt(d: Date) {
  return d.toLocaleString(intlLocale(), { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
}
