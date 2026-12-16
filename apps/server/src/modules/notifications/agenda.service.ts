import {
  approvalRequests,
  approvalSteps,
  auctionSuppliers,
  auctions,
  contracts,
  correctiveActions,
  type Db,
  esgCampaigns,
  esgResponses,
  evaluationCycles,
  evaluationEvaluators,
  evaluationObjections,
  evaluationScorecards,
  inspectionLots,
  items,
  ncrs,
  poChangeRequests,
  poLines,
  ppapSubmissions,
  purchaseOrders,
  rfxEvents,
  rfxQuotes,
  rfxRounds,
  rfxSuppliers,
  roles,
  supplierApplications,
  supplierDocuments,
  suppliers,
  userRoles,
} from '@zaidentia/db';
import {
  AGENDA_STATE_LABELS,
  AGENDA_WAITING_ON_LABELS,
  type AgendaInput,
  type AgendaState,
  type AgendaWaitingOn,
  EXPIRING_DOC_TYPES,
  NOTIFICATION_TOPIC_LABELS,
  type NotificationTopic,
  PO_OTD_GRACE_DAYS,
  SUPPLIER_DOC_TYPE_LABELS,
  type SupplierDocType,
} from '@zaidentia/shared';
import { t, tx } from '@zaidentia/shared/i18n';
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { forbidden } from '../../platform/errors.js';
import type { Actor } from '../actor.js';
import { activeDelegationsFor, covers } from '../approvals/delegation.service.js';
import { addDays, today } from '../pricing/price.service.js';

export interface AgendaItem {
  /** Stable key, e.g. `po-ack:<id>`. */
  key: string;
  topic: NotificationTopic;
  topicLabel: string;
  waitingOn: AgendaWaitingOn;
  waitingOnLabel: string;
  /** What has to happen, e.g. "발주 확인". */
  title: string;
  /** Which document, e.g. "PO-2026-0012 · 한강정밀". */
  subject: string;
  /** Due day (Asia/Seoul) or null. */
  due: string | null;
  /** Exact deadline when it is a point in time (RFx rounds, auctions). */
  dueAt: string | null;
  state: AgendaState;
  stateLabel: string;
  count: number | null;
  relatedType: string;
  relatedId: string | null;
  /** What to ask the assistant to open it (internal users). */
  ask: string | null;
}

type Draft = Omit<
  AgendaItem,
  'topicLabel' | 'waitingOnLabel' | 'state' | 'stateLabel' | 'count' | 'dueAt' | 'ask'
> & {
  dueAt?: Date | null;
  count?: number;
  ask?: string;
};

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kstDay = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
const STATE_ORDER: Record<AgendaState, number> = { overdue: 0, today: 1, soon: 2, later: 3, none: 4 };
const WAITING_ORDER: Record<AgendaWaitingOn, number> = { me: 0, supplier: 1, buyer: 1, approver: 2 };
const NONE = '00000000-0000-0000-0000-000000000000';

export function agendaState(due: string | null, now: string): AgendaState {
  if (!due) return 'none';
  if (due < now) return 'overdue';
  if (due === now) return 'today';
  if (due <= addDays(now, 7)) return 'soon';
  return 'later';
}

/**
 * "내 할 일" (ADR-0018): open work with its deadline, built on read from the documents
 * themselves, so it is never out of date. Internal users see what they own or must decide;
 * supplier users see what their company has to answer.
 */
export class AgendaService {
  constructor(private readonly db: Db) {}

  async forActor(input: AgendaInput, actor: Actor) {
    if (!actor.userId) throw forbidden(t`로그인한 사용자만 할 일을 볼 수 있습니다.`);
    const now = today();
    const horizon = addDays(now, input.days);
    const drafts = actor.supplierId
      ? await this.supplierItems(actor.supplierId, now, horizon)
      : await this.internalItems(actor, now, horizon);
    let items = drafts
      .map((d): AgendaItem => {
        const due = d.due ?? (d.dueAt ? kstDay(d.dueAt) : null);
        const state = agendaState(due, now);
        return {
          key: d.key,
          topic: d.topic,
          topicLabel: NOTIFICATION_TOPIC_LABELS[d.topic],
          waitingOn: d.waitingOn,
          waitingOnLabel: AGENDA_WAITING_ON_LABELS[d.waitingOn],
          title: d.title,
          subject: d.subject,
          due,
          dueAt: d.dueAt ? d.dueAt.toISOString() : null,
          state,
          stateLabel: AGENDA_STATE_LABELS[state],
          count: d.count ?? null,
          relatedType: d.relatedType,
          relatedId: d.relatedId,
          ask: d.ask ?? null,
        };
      })
      // Work for me is always listed; waiting on others only once it is due within the horizon.
      .filter((i) => i.waitingOn === 'me' || (i.due !== null && i.due <= horizon));
    if (input.waitingOn === 'me') items = items.filter((i) => i.waitingOn === 'me');
    if (input.waitingOn === 'others') items = items.filter((i) => i.waitingOn !== 'me');
    items.sort(
      (a, b) =>
        STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
        (a.due ?? '').localeCompare(b.due ?? '') ||
        WAITING_ORDER[a.waitingOn] - WAITING_ORDER[b.waitingOn] ||
        a.subject.localeCompare(b.subject),
    );
    const summary = {
      total: items.length,
      mine: items.filter((i) => i.waitingOn === 'me').length,
      overdue: items.filter((i) => i.state === 'overdue').length,
      today: items.filter((i) => i.state === 'today').length,
      soon: items.filter((i) => i.state === 'soon').length,
    };
    return { today: now, horizon, days: input.days, summary, items };
  }

  // ---------------------------------------------------------------- internal users

  private async internalItems(actor: Actor, now: string, horizon: string): Promise<Draft[]> {
    const me = actor.userId ?? NONE;
    const has = (p: Parameters<typeof actor.permissions.has>[0]) => actor.permissions.has(p);
    const tasks: Promise<Draft[]>[] = [];
    tasks.push(this.approvalsToDecide(me, has('approval:act')));
    tasks.push(this.myApprovalRequests(me));
    if (has('rfx:read')) tasks.push(this.ownedRfx(me), this.ownedAuctions(me));
    if (has('contract:read')) tasks.push(this.ownedContracts(me, horizon));
    if (has('po:read')) tasks.push(this.ownedOrders(me, now));
    if (has('quality:write')) tasks.push(this.pendingLots());
    if (has('quality:read')) tasks.push(this.ownedNcrs(me), this.ownedPpap(me, horizon));
    if (has('car:read')) tasks.push(this.ownedCars(me));
    if (has('evaluation:read')) tasks.push(this.evaluationWork(me));
    if (has('risk:manage')) tasks.push(this.esgToReview());
    if (has('supplier:write')) tasks.push(this.onboardingToReview());
    return (await Promise.all(tasks)).flat();
  }

  /** Approvals waiting on the user: as an approver, or as a delegate for one (대결, ADR-0019). */
  private async approvalsToDecide(me: string, approver: boolean): Promise<Draft[]> {
    const own = approver
      ? new Set(
          (
            await this.db
              .select({ code: roles.code })
              .from(userRoles)
              .innerJoin(roles, eq(roles.id, userRoles.roleId))
              .where(eq(userRoles.userId, me))
          ).map((r) => r.code),
        )
      : new Set<string>();
    const delegations = await activeDelegationsFor(this.db, me);
    const all = new Set([...own, ...delegations.flatMap((d) => [...d.roles])]);
    if (!all.size) return [];
    const rows = await this.db
      .select({
        id: approvalRequests.id,
        code: approvalRequests.code,
        title: approvalRequests.title,
        subjectType: approvalRequests.subjectType,
        requestedBy: approvalRequests.requestedBy,
        roleCode: approvalSteps.roleCode,
      })
      .from(approvalRequests)
      .innerJoin(approvalSteps, eq(approvalSteps.requestId, approvalRequests.id))
      .where(
        and(
          eq(approvalRequests.status, 'pending'),
          eq(approvalSteps.status, 'pending'),
          inArray(approvalSteps.roleCode, [...all]),
          or(isNull(approvalRequests.requestedBy), ne(approvalRequests.requestedBy, me)),
        ),
      );
    if (!rows.length) return [];
    const decided = await this.db
      .select({
        requestId: approvalSteps.requestId,
        by: approvalSteps.decidedBy,
        for: approvalSteps.onBehalfOf,
      })
      .from(approvalSteps)
      .where(
        and(
          inArray(
            approvalSteps.requestId,
            rows.map((r) => r.id),
          ),
          isNotNull(approvalSteps.decidedBy),
        ),
      );
    const used = new Map<string, Set<string>>();
    for (const d of decided) {
      const set = used.get(d.requestId) ?? new Set<string>();
      if (d.by) set.add(d.by);
      if (d.for) set.add(d.for);
      used.set(d.requestId, set);
    }
    const out: Draft[] = [];
    for (const r of rows) {
      const u = used.get(r.id) ?? new Set<string>();
      if (u.has(me)) continue;
      const base = {
        key: `approval:${r.id}`,
        topic: 'approval' as const,
        waitingOn: 'me' as const,
        due: null,
        relatedType: 'approval',
        relatedId: r.id,
        ask: t`결재 문서 ${r.code} 보여줘`,
      };
      if (own.has(r.roleCode)) {
        out.push({ ...base, title: t`결재`, subject: `${r.code} ${r.title}` });
        continue;
      }
      const d = delegations.find(
        (x) =>
          covers(x, r.subjectType, r.roleCode) && x.principalId !== r.requestedBy && !u.has(x.principalId),
      );
      if (d)
        out.push({ ...base, title: t`대결`, subject: t`${r.code} ${r.title} (${d.principalName} 대신)` });
    }
    return out;
  }

  private async myApprovalRequests(me: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: approvalRequests.id,
        code: approvalRequests.code,
        title: approvalRequests.title,
        createdAt: approvalRequests.createdAt,
      })
      .from(approvalRequests)
      .where(and(eq(approvalRequests.status, 'pending'), eq(approvalRequests.requestedBy, me)));
    return rows.map((r) => ({
      key: `approval-mine:${r.id}`,
      topic: 'approval',
      waitingOn: 'approver',
      title: t`결재 진행중`,
      subject: `${r.code} ${r.title}`,
      // Shown once it has waited three days.
      due: addDays(kstDay(r.createdAt), 3),
      relatedType: 'approval',
      relatedId: r.id,
      ask: t`결재 문서 ${r.code} 보여줘`,
    }));
  }

  private async ownedRfx(me: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: rfxEvents.id,
        code: rfxEvents.code,
        title: rfxEvents.title,
        status: rfxEvents.status,
        dueAt: rfxRounds.dueAt,
        round: rfxEvents.currentRound,
      })
      .from(rfxEvents)
      .leftJoin(
        rfxRounds,
        and(eq(rfxRounds.rfxId, rfxEvents.id), eq(rfxRounds.round, rfxEvents.currentRound)),
      )
      .where(
        and(
          eq(rfxEvents.ownerId, me),
          inArray(rfxEvents.status, ['published', 'closed', 'opened', 'awarding']),
        ),
      );
    return rows.map((r): Draft => {
      const base = {
        topic: 'sourcing' as const,
        subject: `${r.code} ${r.title}`,
        relatedType: 'rfx',
        relatedId: r.id,
        ask: t`${r.code} RFx 보여줘`,
      };
      switch (r.status) {
        case 'published':
          return {
            ...base,
            key: `rfx-due:${r.id}`,
            waitingOn: 'supplier',
            title: r.round > 1 ? t`견적 마감 (${r.round}차)` : t`견적 마감`,
            due: null,
            dueAt: r.dueAt,
          };
        case 'closed':
          return { ...base, key: `rfx-open:${r.id}`, waitingOn: 'me', title: t`개찰`, due: null };
        case 'opened':
          return { ...base, key: `rfx-award:${r.id}`, waitingOn: 'me', title: t`평가·낙찰 결정`, due: null };
        default:
          return {
            ...base,
            key: `rfx-awarding:${r.id}`,
            waitingOn: 'approver',
            title: t`낙찰 결재 대기`,
            due: null,
          };
      }
    });
  }

  private async ownedAuctions(me: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: auctions.id,
        code: auctions.code,
        title: auctions.title,
        status: auctions.status,
        startsAt: auctions.startsAt,
        endsAt: auctions.endsAt,
      })
      .from(auctions)
      .where(
        and(
          eq(auctions.ownerId, me),
          inArray(auctions.status, ['scheduled', 'running', 'closed', 'awarding']),
        ),
      );
    return rows.map((r): Draft => {
      const base = {
        topic: 'sourcing' as const,
        subject: `${r.code} ${r.title}`,
        relatedType: 'auction',
        relatedId: r.id,
        ask: t`${r.code} 역경매 보여줘`,
        due: null,
      };
      switch (r.status) {
        case 'scheduled':
          return {
            ...base,
            key: `auction-start:${r.id}`,
            waitingOn: 'supplier',
            title: t`역경매 시작`,
            dueAt: r.startsAt,
          };
        case 'running':
          return {
            ...base,
            key: `auction-end:${r.id}`,
            waitingOn: 'supplier',
            title: t`역경매 진행중`,
            dueAt: r.endsAt,
          };
        case 'closed':
          return { ...base, key: `auction-award:${r.id}`, waitingOn: 'me', title: t`낙찰 처리` };
        default:
          return {
            ...base,
            key: `auction-awarding:${r.id}`,
            waitingOn: 'approver',
            title: t`낙찰 결재 대기`,
          };
      }
    });
  }

  private async ownedContracts(me: string, horizon: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: contracts.id,
        code: contracts.code,
        title: contracts.title,
        status: contracts.status,
        endDate: contracts.endDate,
        sentAt: contracts.sentAt,
        supplier: suppliers.name,
      })
      .from(contracts)
      .innerJoin(suppliers, eq(suppliers.id, contracts.supplierId))
      .where(
        and(
          eq(contracts.ownerId, me),
          or(
            inArray(contracts.status, ['changes_requested', 'signing']),
            and(eq(contracts.status, 'active'), sql`${contracts.endDate} <= ${horizon}`),
          ),
        ),
      );
    return rows.map((r): Draft => {
      const base = {
        topic: 'contract' as const,
        subject: `${r.code} ${r.title} · ${r.supplier}`,
        relatedType: 'contract',
        relatedId: r.id,
        ask: t`계약 ${r.code} 보여줘`,
      };
      if (r.status === 'changes_requested') {
        return {
          ...base,
          key: `contract-changes:${r.id}`,
          waitingOn: 'me',
          title: t`협력사 수정 요청 검토`,
          due: null,
        };
      }
      if (r.status === 'signing') {
        return {
          ...base,
          key: `contract-sign:${r.id}`,
          waitingOn: 'supplier',
          title: t`협력사 서명 대기`,
          // A week after sending it is worth chasing.
          due: r.sentAt ? addDays(kstDay(r.sentAt), 7) : null,
        };
      }
      return {
        ...base,
        key: `contract-end:${r.id}`,
        waitingOn: 'me',
        title: t`계약 만료 (갱신 검토)`,
        due: r.endDate,
      };
    });
  }

  private async ownedOrders(me: string, now: string): Promise<Draft[]> {
    const orders = await this.db
      .select({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        status: purchaseOrders.status,
        ackDueDate: purchaseOrders.ackDueDate,
        supplier: suppliers.name,
      })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(
        and(
          eq(purchaseOrders.ownerId, me),
          inArray(purchaseOrders.status, ['draft', 'approving', 'issued', 'confirmed']),
        ),
      );
    if (!orders.length) return [];
    const byId = new Map(orders.map((o) => [o.id, o]));
    const ids = orders.map((o) => o.id);
    const out: Draft[] = [];
    const base = (o: (typeof orders)[number]) => ({
      topic: 'order' as const,
      subject: `${o.code} · ${o.supplier}`,
      relatedType: 'purchase_order',
      relatedId: o.id,
      ask: t`발주 ${o.code} 보여줘`,
    });
    for (const o of orders) {
      if (o.status === 'draft') {
        out.push({ ...base(o), key: `po-draft:${o.id}`, waitingOn: 'me', title: t`발주 발행`, due: null });
      } else if (o.status === 'approving') {
        out.push({
          ...base(o),
          key: `po-approving:${o.id}`,
          waitingOn: 'approver',
          title: t`발주 결재 대기`,
          due: null,
        });
      } else if (o.status === 'issued') {
        out.push({
          ...base(o),
          key: `po-ack:${o.id}`,
          waitingOn: 'supplier',
          title: t`협력사 발주 확인 대기`,
          due: o.ackDueDate,
        });
      }
    }
    const proposals = await this.db
      .select({ poId: poChangeRequests.poId, kind: poChangeRequests.kind })
      .from(poChangeRequests)
      .where(
        and(
          inArray(poChangeRequests.poId, ids),
          eq(poChangeRequests.status, 'open'),
          eq(poChangeRequests.initiator, 'supplier'),
        ),
      );
    for (const p of proposals) {
      const o = byId.get(p.poId)!;
      out.push({
        ...base(o),
        key: `po-proposal:${o.id}`,
        waitingOn: 'me',
        title: t`협력사 제안 검토`,
        due: null,
      });
    }
    out.push(...(await this.deliveryItems(ids, now, (id) => base(byId.get(id)!), 'supplier')));
    return out;
  }

  /** Late lines and lines due within a week that are not yet fully shipped, one item per order. */
  private async deliveryItems(
    poIds: string[],
    now: string,
    base: (poId: string) => Omit<Draft, 'key' | 'waitingOn' | 'title' | 'due'>,
    waitingOn: AgendaWaitingOn,
  ): Promise<Draft[]> {
    if (!poIds.length) return [];
    const due = sql<string>`to_char(coalesce(${poLines.promisedDate}, ${poLines.needDate}), 'YYYY-MM-DD')`;
    const rows = await this.db
      .select({
        poId: poLines.poId,
        late: sql<number>`count(*) filter (where coalesce(${poLines.promisedDate}, ${poLines.needDate}) < ${addDays(now, -PO_OTD_GRACE_DAYS)}::date)`.mapWith(
          Number,
        ),
        firstLate: sql<
          string | null
        >`min(${due}) filter (where coalesce(${poLines.promisedDate}, ${poLines.needDate}) < ${addDays(now, -PO_OTD_GRACE_DAYS)}::date)`,
        soon: sql<number>`count(*) filter (where coalesce(${poLines.promisedDate}, ${poLines.needDate}) between ${now}::date and ${addDays(now, 7)}::date and ${poLines.shippedQty} < ${poLines.qty})`.mapWith(
          Number,
        ),
        firstSoon: sql<
          string | null
        >`min(${due}) filter (where coalesce(${poLines.promisedDate}, ${poLines.needDate}) between ${now}::date and ${addDays(now, 7)}::date and ${poLines.shippedQty} < ${poLines.qty})`,
      })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .where(
        and(
          inArray(poLines.poId, poIds),
          inArray(purchaseOrders.status, ['issued', 'confirmed']),
          eq(poLines.status, 'open'),
          sql`${poLines.receivedQty} - ${poLines.rejectedQty} < ${poLines.qty}`,
        ),
      )
      .groupBy(poLines.poId);
    const out: Draft[] = [];
    for (const r of rows) {
      if (r.late > 0) {
        out.push({
          ...base(r.poId),
          key: `po-late:${r.poId}`,
          waitingOn,
          title: t`납기 지연 ${r.late}라인`,
          due: r.firstLate,
          count: r.late,
        });
      }
      if (r.soon > 0) {
        out.push({
          ...base(r.poId),
          key: `po-due:${r.poId}`,
          waitingOn,
          title: t`납품 예정 ${r.soon}라인`,
          due: r.firstSoon,
          count: r.soon,
        });
      }
    }
    return out;
  }

  private async pendingLots(): Promise<Draft[]> {
    const [row] = await this.db
      .select({
        n: sql<number>`count(*)`.mapWith(Number),
        oldest: sql<Date | null>`min(${inspectionLots.createdAt})`.mapWith((v) => (v ? new Date(v) : null)),
      })
      .from(inspectionLots)
      .where(eq(inspectionLots.status, 'pending'));
    if (!row?.n) return [];
    return [
      {
        key: 'lots-pending',
        topic: 'quality',
        waitingOn: 'me',
        title: t`수입검사 대기 ${row.n}로트`,
        subject: row.oldest ? t`가장 오래된 입고 ${kstDay(row.oldest)}` : t`수입검사`,
        due: null,
        count: row.n,
        relatedType: 'inspection_lot',
        relatedId: null,
        ask: t`수입검사 대기 로트 보여줘`,
      },
    ];
  }

  private async ownedNcrs(me: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: ncrs.id,
        code: ncrs.code,
        title: ncrs.title,
        status: ncrs.status,
        disposition: ncrs.disposition,
        ackAt: ncrs.ackAt,
        issuedAt: ncrs.issuedAt,
        supplier: suppliers.name,
      })
      .from(ncrs)
      .innerJoin(suppliers, eq(suppliers.id, ncrs.supplierId))
      .where(and(eq(ncrs.ownerId, me), inArray(ncrs.status, ['open', 'issued'])));
    const out: Draft[] = [];
    for (const r of rows) {
      const base = {
        topic: 'quality' as const,
        subject: `${r.code} ${r.title} · ${r.supplier}`,
        relatedType: 'ncr',
        relatedId: r.id,
        ask: t`부적합 ${r.code} 보여줘`,
      };
      if (!r.disposition) {
        out.push({ ...base, key: `ncr-dispose:${r.id}`, waitingOn: 'me', title: t`부적합 처분`, due: null });
      }
      if (r.status === 'issued' && !r.ackAt) {
        out.push({
          ...base,
          key: `ncr-ack:${r.id}`,
          waitingOn: 'supplier',
          title: t`협력사 확인 대기`,
          due: r.issuedAt ? addDays(kstDay(r.issuedAt), 3) : null,
        });
      }
    }
    return out;
  }

  private async ownedPpap(me: string, horizon: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: ppapSubmissions.id,
        code: ppapSubmissions.code,
        status: ppapSubmissions.status,
        dueDate: ppapSubmissions.dueDate,
        interimUntil: ppapSubmissions.interimUntil,
        supplier: suppliers.name,
        item: items.name,
      })
      .from(ppapSubmissions)
      .innerJoin(suppliers, eq(suppliers.id, ppapSubmissions.supplierId))
      .innerJoin(items, eq(items.id, ppapSubmissions.itemId))
      .where(
        and(
          eq(ppapSubmissions.ownerId, me),
          or(
            inArray(ppapSubmissions.status, ['requested', 'submitted']),
            and(eq(ppapSubmissions.status, 'interim'), sql`${ppapSubmissions.interimUntil} <= ${horizon}`),
          ),
        ),
      );
    return rows.map((r): Draft => {
      const base = {
        topic: 'quality' as const,
        subject: `${r.code} ${r.item} · ${r.supplier}`,
        relatedType: 'ppap',
        relatedId: r.id,
        ask: t`PPAP ${r.code} 보여줘`,
      };
      if (r.status === 'submitted')
        return { ...base, key: `ppap-review:${r.id}`, waitingOn: 'me', title: t`PPAP 판정`, due: null };
      if (r.status === 'requested') {
        return {
          ...base,
          key: `ppap-due:${r.id}`,
          waitingOn: 'supplier',
          title: t`PPAP 제출 대기`,
          due: r.dueDate,
        };
      }
      return {
        ...base,
        key: `ppap-interim:${r.id}`,
        waitingOn: 'me',
        title: t`잠정 승인 만료`,
        due: r.interimUntil,
      };
    });
  }

  private async ownedCars(me: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: correctiveActions.id,
        code: correctiveActions.code,
        title: correctiveActions.title,
        status: correctiveActions.status,
        responseDueDate: correctiveActions.responseDueDate,
        completionDueDate: correctiveActions.completionDueDate,
        supplier: suppliers.name,
      })
      .from(correctiveActions)
      .innerJoin(suppliers, eq(suppliers.id, correctiveActions.supplierId))
      .where(
        and(
          eq(correctiveActions.ownerId, me),
          inArray(correctiveActions.status, [
            'draft',
            'issued',
            'plan_submitted',
            'in_progress',
            'completion_submitted',
          ]),
        ),
      );
    return rows.map((r): Draft => {
      const base = {
        topic: 'performance' as const,
        subject: `${r.code} ${r.title} · ${r.supplier}`,
        relatedType: 'car',
        relatedId: r.id,
        ask: t`시정조치 ${r.code} 보여줘`,
      };
      switch (r.status) {
        case 'draft':
          return { ...base, key: `car-issue:${r.id}`, waitingOn: 'me', title: t`시정조치 발행`, due: null };
        case 'issued':
          return {
            ...base,
            key: `car-plan:${r.id}`,
            waitingOn: 'supplier',
            title: t`개선 계획 회신 대기`,
            due: r.responseDueDate,
          };
        case 'in_progress':
          return {
            ...base,
            key: `car-done:${r.id}`,
            waitingOn: 'supplier',
            title: t`완료 보고 대기`,
            due: r.completionDueDate,
          };
        case 'plan_submitted':
          return { ...base, key: `car-review:${r.id}`, waitingOn: 'me', title: t`개선 계획 검토`, due: null };
        default:
          return { ...base, key: `car-review:${r.id}`, waitingOn: 'me', title: t`완료 보고 검토`, due: null };
      }
    });
  }

  private async evaluationWork(me: string): Promise<Draft[]> {
    const scoring = await this.db
      .selectDistinct({
        id: evaluationCycles.id,
        code: evaluationCycles.code,
        name: evaluationCycles.name,
        dueDate: evaluationCycles.dueDate,
      })
      .from(evaluationCycles)
      .innerJoin(evaluationEvaluators, eq(evaluationEvaluators.cycleId, evaluationCycles.id))
      .where(and(eq(evaluationCycles.status, 'scoring'), eq(evaluationEvaluators.userId, me)));
    const owned = await this.db
      .select({ id: evaluationCycles.id, code: evaluationCycles.code, name: evaluationCycles.name })
      .from(evaluationCycles)
      .where(and(eq(evaluationCycles.ownerId, me), eq(evaluationCycles.status, 'review')));
    const objections = await this.db
      .select({
        id: evaluationCycles.id,
        code: evaluationCycles.code,
        name: evaluationCycles.name,
        n: sql<number>`count(*)`.mapWith(Number),
      })
      .from(evaluationObjections)
      .innerJoin(evaluationScorecards, eq(evaluationScorecards.id, evaluationObjections.scorecardId))
      .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
      .where(and(eq(evaluationCycles.ownerId, me), eq(evaluationObjections.status, 'open')))
      .groupBy(evaluationCycles.id, evaluationCycles.code, evaluationCycles.name);
    const base = (c: { id: string; code: string; name: string }) => ({
      topic: 'performance' as const,
      subject: `${c.code} ${c.name}`,
      relatedType: 'evaluation_cycle',
      relatedId: c.id,
      ask: t`협력사 평가 ${c.code} 보여줘`,
    });
    return [
      ...scoring.map(
        (c): Draft => ({
          ...base(c),
          key: `eval-score:${c.id}`,
          waitingOn: 'me',
          title: t`평가 점수 입력`,
          due: c.dueDate,
        }),
      ),
      ...owned.map(
        (c): Draft => ({
          ...base(c),
          key: `eval-close:${c.id}`,
          waitingOn: 'me',
          title: t`평가 결과 확정`,
          due: null,
        }),
      ),
      ...objections.map(
        (c): Draft => ({
          ...base(c),
          key: `eval-objection:${c.id}`,
          waitingOn: 'me',
          title: t`이의신청 검토 ${c.n}건`,
          due: null,
          count: c.n,
        }),
      ),
    ];
  }

  private async esgToReview(): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: esgCampaigns.id,
        code: esgCampaigns.code,
        name: esgCampaigns.name,
        n: sql<number>`count(*)`.mapWith(Number),
      })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(eq(esgResponses.status, 'submitted'))
      .groupBy(esgCampaigns.id, esgCampaigns.code, esgCampaigns.name);
    return rows.map((c) => ({
      key: `esg-review:${c.id}`,
      topic: 'risk',
      waitingOn: 'me',
      title: t`ESG 응답 검토 ${c.n}건`,
      subject: `${c.code} ${c.name}`,
      due: null,
      count: c.n,
      relatedType: 'esg_campaign',
      relatedId: c.id,
      ask: t`ESG 캠페인 ${c.code} 보여줘`,
    }));
  }

  private async onboardingToReview(): Promise<Draft[]> {
    const apps = await this.db
      .select({ id: supplierApplications.id, code: supplierApplications.code, supplier: suppliers.name })
      .from(supplierApplications)
      .innerJoin(suppliers, eq(suppliers.id, supplierApplications.supplierId))
      .where(eq(supplierApplications.status, 'submitted'));
    const [docs] = await this.db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(supplierDocuments)
      .where(eq(supplierDocuments.status, 'submitted'));
    const out: Draft[] = apps.map((a) => ({
      key: `onboarding:${a.id}`,
      topic: 'onboarding',
      waitingOn: 'me',
      title: t`협력사 등록 심사`,
      subject: `${a.code} ${a.supplier}`,
      due: null,
      relatedType: 'supplier_application',
      relatedId: a.id,
      ask: t`협력사 등록 신청 ${a.code} 보여줘`,
    }));
    if (docs?.n) {
      out.push({
        key: 'documents-review',
        topic: 'onboarding',
        waitingOn: 'me',
        title: t`협력사 서류 확인 ${docs.n}건`,
        subject: t`제출된 서류`,
        due: null,
        count: docs.n,
        relatedType: 'supplier_document',
        relatedId: null,
        ask: t`확인 대기 중인 협력사 서류 보여줘`,
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- supplier users

  private async supplierItems(supplierId: string, now: string, horizon: string): Promise<Draft[]> {
    const lists = await Promise.all([
      this.supplierRfx(supplierId),
      this.supplierAuctions(supplierId),
      this.supplierContracts(supplierId),
      this.supplierOrders(supplierId, now),
      this.supplierQuality(supplierId),
      this.supplierCars(supplierId),
      this.supplierEsg(supplierId),
      this.supplierDocuments(supplierId, now, horizon),
      this.supplierEvaluations(supplierId),
      this.supplierApplication(supplierId),
    ]);
    return lists.flat();
  }

  private async supplierRfx(supplierId: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: rfxEvents.id,
        code: rfxEvents.code,
        title: rfxEvents.title,
        round: rfxEvents.currentRound,
        dueAt: rfxRounds.dueAt,
      })
      .from(rfxSuppliers)
      .innerJoin(rfxEvents, eq(rfxEvents.id, rfxSuppliers.rfxId))
      .innerJoin(
        rfxRounds,
        and(eq(rfxRounds.rfxId, rfxEvents.id), eq(rfxRounds.round, rfxEvents.currentRound)),
      )
      .where(
        and(
          eq(rfxSuppliers.supplierId, supplierId),
          eq(rfxEvents.status, 'published'),
          eq(rfxSuppliers.activeRound, rfxEvents.currentRound),
          ne(rfxSuppliers.status, 'declined'),
          sql`not exists (select 1 from ${rfxQuotes} q where q.rfx_id = ${rfxEvents.id}
            and q.supplier_id = ${supplierId} and q.round = ${rfxEvents.currentRound} and q.status = 'submitted')`,
        ),
      );
    return rows.map((r) => ({
      key: `rfx-quote:${r.id}`,
      topic: 'sourcing',
      waitingOn: 'me',
      title: r.round > 1 ? t`견적 제출 (${r.round}차)` : tx('todo')`견적 제출`,
      subject: `${r.code} ${r.title}`,
      due: null,
      dueAt: r.dueAt,
      relatedType: 'rfx',
      relatedId: r.id,
    }));
  }

  private async supplierAuctions(supplierId: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: auctions.id,
        code: auctions.code,
        title: auctions.title,
        status: auctions.status,
        startsAt: auctions.startsAt,
        endsAt: auctions.endsAt,
        acceptedAt: auctionSuppliers.acceptedAt,
      })
      .from(auctionSuppliers)
      .innerJoin(auctions, eq(auctions.id, auctionSuppliers.auctionId))
      .where(
        and(eq(auctionSuppliers.supplierId, supplierId), inArray(auctions.status, ['scheduled', 'running'])),
      );
    return rows.map((r) => ({
      key: `auction:${r.id}`,
      topic: 'sourcing',
      waitingOn: 'me',
      title:
        r.status === 'running' ? t`역경매 진행중` : r.acceptedAt ? t`역경매 시작 예정` : t`역경매 참가 동의`,
      subject: `${r.code} ${r.title}`,
      due: null,
      dueAt: r.status === 'running' ? r.endsAt : r.startsAt,
      relatedType: 'auction',
      relatedId: r.id,
    }));
  }

  private async supplierContracts(supplierId: string): Promise<Draft[]> {
    const rows = await this.db
      .select({ id: contracts.id, code: contracts.code, title: contracts.title, status: contracts.status })
      .from(contracts)
      .where(
        and(
          eq(contracts.supplierId, supplierId),
          inArray(contracts.status, ['signing', 'changes_requested']),
        ),
      );
    return rows.map((r) => ({
      key: `contract:${r.id}`,
      topic: 'contract',
      waitingOn: r.status === 'signing' ? 'me' : 'buyer',
      title: r.status === 'signing' ? t`계약 검토·서명` : t`수정 요청 검토중`,
      subject: `${r.code} ${r.title}`,
      due: null,
      relatedType: 'contract',
      relatedId: r.id,
    }));
  }

  private async supplierOrders(supplierId: string, now: string): Promise<Draft[]> {
    const orders = await this.db
      .select({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        status: purchaseOrders.status,
        ackDueDate: purchaseOrders.ackDueDate,
      })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.supplierId, supplierId),
          inArray(purchaseOrders.status, ['issued', 'confirmed']),
        ),
      );
    if (!orders.length) return [];
    const byId = new Map(orders.map((o) => [o.id, o]));
    const base = (id: string) => ({
      topic: 'order' as const,
      subject: byId.get(id)!.code,
      relatedType: 'purchase_order',
      relatedId: id,
    });
    const out: Draft[] = orders
      .filter((o) => o.status === 'issued')
      .map((o) => ({
        ...base(o.id),
        key: `po-ack:${o.id}`,
        waitingOn: 'me',
        title: t`발주 확인`,
        due: o.ackDueDate,
      }));
    const requests = await this.db
      .select({ poId: poChangeRequests.poId, initiator: poChangeRequests.initiator })
      .from(poChangeRequests)
      .where(
        and(
          inArray(
            poChangeRequests.poId,
            orders.map((o) => o.id),
          ),
          eq(poChangeRequests.status, 'open'),
        ),
      );
    for (const r of requests) {
      out.push({
        ...base(r.poId),
        key: `po-change:${r.poId}`,
        waitingOn: r.initiator === 'buyer' ? 'me' : 'buyer',
        title: r.initiator === 'buyer' ? t`발주 변경 요청 확인` : t`제안 검토중`,
        due: null,
      });
    }
    out.push(
      ...(await this.deliveryItems(
        orders.map((o) => o.id),
        now,
        base,
        'me',
      )),
    );
    return out;
  }

  private async supplierQuality(supplierId: string): Promise<Draft[]> {
    const ncrRows = await this.db
      .select({ id: ncrs.id, code: ncrs.code, title: ncrs.title, issuedAt: ncrs.issuedAt })
      .from(ncrs)
      .where(and(eq(ncrs.supplierId, supplierId), eq(ncrs.status, 'issued'), isNull(ncrs.ackAt)));
    const ppapRows = await this.db
      .select({
        id: ppapSubmissions.id,
        code: ppapSubmissions.code,
        status: ppapSubmissions.status,
        dueDate: ppapSubmissions.dueDate,
        item: items.name,
      })
      .from(ppapSubmissions)
      .innerJoin(items, eq(items.id, ppapSubmissions.itemId))
      .where(
        and(
          eq(ppapSubmissions.supplierId, supplierId),
          inArray(ppapSubmissions.status, ['requested', 'submitted']),
        ),
      );
    return [
      ...ncrRows.map(
        (r): Draft => ({
          key: `ncr:${r.id}`,
          topic: 'quality',
          waitingOn: 'me',
          title: t`부적합 통보 확인`,
          subject: `${r.code} ${r.title}`,
          due: r.issuedAt ? addDays(kstDay(r.issuedAt), 3) : null,
          relatedType: 'ncr',
          relatedId: r.id,
        }),
      ),
      ...ppapRows.map(
        (r): Draft => ({
          key: `ppap:${r.id}`,
          topic: 'quality',
          waitingOn: r.status === 'requested' ? 'me' : 'buyer',
          title: r.status === 'requested' ? t`PPAP 제출` : t`PPAP 판정 대기`,
          subject: `${r.code} ${r.item}`,
          due: r.status === 'requested' ? r.dueDate : null,
          relatedType: 'ppap',
          relatedId: r.id,
        }),
      ),
    ];
  }

  private async supplierCars(supplierId: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: correctiveActions.id,
        code: correctiveActions.code,
        title: correctiveActions.title,
        status: correctiveActions.status,
        responseDueDate: correctiveActions.responseDueDate,
        completionDueDate: correctiveActions.completionDueDate,
      })
      .from(correctiveActions)
      .where(
        and(
          eq(correctiveActions.supplierId, supplierId),
          inArray(correctiveActions.status, [
            'issued',
            'plan_submitted',
            'in_progress',
            'completion_submitted',
          ]),
        ),
      );
    return rows.map((r): Draft => {
      const base = {
        key: `car:${r.id}`,
        topic: 'performance' as const,
        subject: `${r.code} ${r.title}`,
        relatedType: 'car',
        relatedId: r.id,
      };
      if (r.status === 'issued')
        return { ...base, waitingOn: 'me', title: t`개선 계획 제출`, due: r.responseDueDate };
      if (r.status === 'in_progress')
        return { ...base, waitingOn: 'me', title: t`완료 보고 제출`, due: r.completionDueDate };
      return { ...base, waitingOn: 'buyer', title: t`발주사 검토중`, due: null };
    });
  }

  private async supplierEsg(supplierId: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: esgResponses.id,
        status: esgResponses.status,
        code: esgCampaigns.code,
        name: esgCampaigns.name,
        dueDate: esgCampaigns.dueDate,
      })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(
        and(
          eq(esgResponses.supplierId, supplierId),
          eq(esgCampaigns.status, 'open'),
          inArray(esgResponses.status, ['requested', 'draft', 'returned']),
        ),
      );
    return rows.map((r) => ({
      key: `esg:${r.id}`,
      topic: 'risk',
      waitingOn: 'me',
      title: r.status === 'returned' ? t`ESG 자가진단 보완 제출` : t`ESG 자가진단 제출`,
      subject: `${r.code} ${r.name}`,
      due: r.dueDate,
      relatedType: 'esg_response',
      relatedId: r.id,
    }));
  }

  private async supplierDocuments(supplierId: string, now: string, horizon: string): Promise<Draft[]> {
    // Certificates are renewed ahead of time; look at least a month out.
    const until = horizon > addDays(now, 30) ? horizon : addDays(now, 30);
    const rows = await this.db
      .select({
        id: supplierDocuments.id,
        docType: supplierDocuments.docType,
        title: supplierDocuments.title,
        expiresOn: supplierDocuments.expiresOn,
      })
      .from(supplierDocuments)
      .where(
        and(
          eq(supplierDocuments.supplierId, supplierId),
          eq(supplierDocuments.status, 'verified'),
          inArray(supplierDocuments.docType, [...EXPIRING_DOC_TYPES]),
          sql`${supplierDocuments.expiresOn} <= ${until}`,
        ),
      );
    return rows.map((r) => ({
      key: `doc:${r.id}`,
      topic: 'onboarding',
      waitingOn: 'me',
      title: r.expiresOn && r.expiresOn < now ? t`서류 만료 (갱신 제출)` : t`서류 갱신`,
      subject: r.title ?? SUPPLIER_DOC_TYPE_LABELS[r.docType as SupplierDocType] ?? r.docType,
      due: r.expiresOn,
      relatedType: 'supplier_document',
      relatedId: r.id,
    }));
  }

  private async supplierEvaluations(supplierId: string): Promise<Draft[]> {
    const rows = await this.db
      .select({ id: evaluationScorecards.id, name: evaluationCycles.name })
      .from(evaluationScorecards)
      .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
      .where(
        and(
          eq(evaluationScorecards.supplierId, supplierId),
          eq(evaluationCycles.status, 'published'),
          isNull(evaluationScorecards.acknowledgedAt),
        ),
      );
    return rows.map((r) => ({
      key: `evaluation:${r.id}`,
      topic: 'performance',
      waitingOn: 'me',
      title: t`평가 결과 확인`,
      subject: r.name,
      due: null,
      relatedType: 'evaluation_scorecard',
      relatedId: r.id,
    }));
  }

  private async supplierApplication(supplierId: string): Promise<Draft[]> {
    const rows = await this.db
      .select({
        id: supplierApplications.id,
        code: supplierApplications.code,
        status: supplierApplications.status,
      })
      .from(supplierApplications)
      .where(
        and(
          eq(supplierApplications.supplierId, supplierId),
          inArray(supplierApplications.status, ['draft', 'returned']),
        ),
      );
    return rows.map((r) => ({
      key: `application:${r.id}`,
      topic: 'onboarding',
      waitingOn: 'me',
      title: r.status === 'returned' ? t`등록 신청서 보완 제출` : t`등록 신청서 제출`,
      subject: r.code,
      due: null,
      relatedType: 'supplier_application',
      relatedId: r.id,
    }));
  }
}
