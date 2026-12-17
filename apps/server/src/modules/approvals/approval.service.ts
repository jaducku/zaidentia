import {
  approvalPolicies,
  approvalRequests,
  approvalSteps,
  type Db,
  type DbOrTx,
  roles,
  userRoles,
  users,
} from '@zaidentia/db';
import {
  APPROVAL_STATUS_LABELS,
  APPROVAL_SUBJECT_LABELS,
  type ApprovalDecideInput,
  type ApprovalListInput,
  type ApprovalStatus,
  type Page,
} from '@zaidentia/shared';
import { intlLocale, msg, t, tr } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import { type ActingDelegation, activeDelegationsFor, covers, delegatesOf } from './delegation.service.js';

export type ApprovalRequestRow = typeof approvalRequests.$inferSelect;

/** What a subject (e.g. an RFx award) does when its approval is decided. Runs in the same transaction. */
export interface ApprovalSubjectHandler {
  onApproved(tx: DbOrTx, request: ApprovalRequestRow, actor: Actor): Promise<void>;
  /** Rejected by an approver, or withdrawn by the requester. */
  onClosed(
    tx: DbOrTx,
    request: ApprovalRequestRow,
    outcome: 'rejected' | 'withdrawn',
    actor: Actor,
  ): Promise<void>;
}

export interface ApprovalStepView {
  stepNo: number;
  roleCode: string;
  label: string;
  status: 'waiting' | 'pending' | 'approved' | 'rejected' | 'cancelled';
  decidedBy: string | null;
  /** The approver a delegate decided for (대결). */
  onBehalfOf: string | null;
  decidedAt: string | null;
  comment: string | null;
}

export interface ApprovalView {
  id: string;
  code: string;
  subjectType: string;
  subjectLabel: string;
  subjectId: string;
  title: string;
  amount: number | null;
  currency: string | null;
  status: ApprovalStatus;
  statusLabel: string;
  currentStep: number;
  requestedBy: string | null;
  requestedById: string | null;
  reason: string | null;
  createdAt: string;
  decidedAt: string | null;
  steps: ApprovalStepView[];
  snapshot: Record<string, unknown>;
  /** The caller can decide the current step now. */
  canDecide: boolean;
  /** When the caller can decide only as a delegate: for whom (대결). */
  actingFor: string | null;
  canWithdraw: boolean;
}

/** Approval lines seeded on install (editable in the database; amounts in KRW). */
export const DEFAULT_APPROVAL_POLICIES = [
  {
    subjectType: 'rfx_award',
    name: msg('RFx 낙찰 (1억 원 미만)'),
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: msg('구매 팀장') }],
  },
  {
    subjectType: 'rfx_award',
    name: msg('RFx 낙찰 (1억 원 이상)'),
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: msg('구매 팀장') },
      { roleCode: 'executive', label: msg('임원') },
    ],
  },
  {
    subjectType: 'auction_award',
    name: msg('역경매 낙찰 (1억 원 미만)'),
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: msg('구매 팀장') }],
  },
  {
    subjectType: 'auction_award',
    name: msg('역경매 낙찰 (1억 원 이상)'),
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: msg('구매 팀장') },
      { roleCode: 'executive', label: msg('임원') },
    ],
  },
  // Contracts without an amount (e.g. master agreements) take the strictest line.
  {
    subjectType: 'contract',
    name: msg('계약 체결 (1억 원 미만)'),
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: msg('구매 팀장') }],
  },
  {
    subjectType: 'contract',
    name: msg('계약 체결 (1억 원 이상·금액 없음)'),
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: msg('구매 팀장') },
      { roleCode: 'executive', label: msg('임원') },
    ],
  },
  // Publishing evaluation results changes supplier grades (and triggers CARs).
  {
    subjectType: 'evaluation',
    name: msg('협력사 평가 결과 확정'),
    currency: 'KRW',
    minAmount: 0,
    steps: [
      { roleCode: 'purchasing_manager', label: msg('구매 팀장') },
      { roleCode: 'executive', label: msg('임원') },
    ],
  },
  // Orders that do not just repeat an approved award (ADR-0014).
  {
    subjectType: 'purchase_order',
    name: msg('발주 (1억 원 미만)'),
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: msg('구매 팀장') }],
  },
  {
    subjectType: 'purchase_order',
    name: msg('발주 (1억 원 이상)'),
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: msg('구매 팀장') },
      { roleCode: 'executive', label: msg('임원') },
    ],
  },
];

/**
 * Sequential approval engine (ADR-0009). A request snapshots what is approved, follows the
 * policy line for its amount, and calls the subject's handler when it is decided. The
 * requester can never approve their own request, and one person approves at most one step.
 */
export class ApprovalService {
  private readonly handlers = new Map<string, ApprovalSubjectHandler>();

  constructor(private readonly db: Db) {}

  register(subjectType: string, handler: ApprovalSubjectHandler) {
    this.handlers.set(subjectType, handler);
  }

  private handler(subjectType: string) {
    const h = this.handlers.get(subjectType);
    if (!h) throw new DomainError('INVALID_STATE', t`결재 대상 유형을 처리할 수 없습니다: ${subjectType}`);
    return h;
  }

  /** Starts an approval inside the caller's transaction. */
  async submit(
    tx: DbOrTx,
    input: {
      subjectType: string;
      subjectId: string;
      title: string;
      snapshot: Record<string, unknown>;
      amount: number | null;
      currency: string | null;
      reason?: string;
    },
    actor: Actor,
  ): Promise<ApprovalRequestRow> {
    const policy = await this.policyFor(tx, input.subjectType, input.amount, input.currency);
    const code = await nextNumber(tx, 'approval', {
      prefix: 'APR',
      period: String(new Date().getFullYear()),
    });
    const [req] = await tx
      .insert(approvalRequests)
      .values({
        code,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        title: input.title,
        snapshot: { ...input.snapshot, policy: policy.name },
        amount: input.amount,
        currency: input.currency,
        requestedBy: actor.userId,
        reason: input.reason,
      })
      .returning();
    await tx.insert(approvalSteps).values(
      policy.steps.map((s, i) => ({
        requestId: req!.id,
        stepNo: i + 1,
        roleCode: s.roleCode,
        label: s.label,
        status: i === 0 ? ('pending' as const) : ('waiting' as const),
      })),
    );
    await this.notifyApprovers(tx, req!, policy.steps[0]!.roleCode, actor.userId);
    await appendAudit(tx, {
      ...actor.audit,
      action: 'approval.submit',
      entityType: 'approval',
      entityId: req!.id,
      summary: t`결재 요청 ${code}: ${input.title} (${tr(policy.name)})`,
      data: {
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        amount: input.amount,
        currency: input.currency,
      },
    });
    return req!;
  }

  private async policyFor(tx: DbOrTx, subjectType: string, amount: number | null, currency: string | null) {
    const all = await tx
      .select()
      .from(approvalPolicies)
      .where(and(eq(approvalPolicies.subjectType, subjectType), eq(approvalPolicies.active, true)))
      .orderBy(asc(approvalPolicies.minAmount));
    if (!all.length) {
      throw invalidState(
        t`'${APPROVAL_SUBJECT_LABELS[subjectType] ?? subjectType}' 결재선이 설정되지 않았습니다. 관리자에게 문의하세요.`,
      );
    }
    const sameCurrency = all.filter((p) => p.currency === currency);
    if (amount === null || !sameCurrency.length) {
      // No comparable threshold (other currency, or no amount): take the strictest line.
      return [...all].sort((a, b) => b.steps.length - a.steps.length || b.minAmount - a.minAmount)[0]!;
    }
    return [...sameCurrency].reverse().find((p) => p.minAmount <= amount) ?? sameCurrency[0]!;
  }

  private async approvers(tx: DbOrTx, roleCode: string, exceptUserId: string | null) {
    const rows = await tx
      .select({ id: users.id, email: users.email, name: users.name, permissions: roles.permissions })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(roles.code, roleCode), eq(users.status, 'active'), eq(users.userType, 'internal')));
    return rows.filter((r) => r.id !== exceptUserId && r.permissions.includes('approval:act'));
  }

  /** Mails the step's approvers, and the delegates standing in for them. */
  private async notifyApprovers(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    roleCode: string,
    requesterId: string | null,
  ) {
    const approvers = await this.approvers(tx, roleCode, requesterId);
    const body = () =>
      `${req.code} ${req.title}\n` +
      (req.amount !== null
        ? t`금액: ${req.amount.toLocaleString(intlLocale())} ${req.currency ?? ''}\n`
        : '') +
      `${req.reason ? t`사유: ${req.reason}\n` : ''}\n` +
      t`Claude 또는 ChatGPT에서 "결재함 보여줘"라고 요청해 확인·결재하세요.`;
    const sent = new Set<string>();
    for (const a of approvers) {
      if (sent.has(a.email)) continue;
      sent.add(a.email);
      await queueMail(tx, {
        to: a.email,
        subject: () => t`[결재 요청] ${req.title}`,
        body,
        relatedType: 'approval',
        relatedId: req.id,
      });
    }
    const names = new Map(approvers.map((a) => [a.id, a.name]));
    const delegates = await delegatesOf(tx, [...names.keys()], req.subjectType);
    const byDelegate = new Map<string, { email: string; principals: string[] }>();
    for (const d of delegates) {
      if (d.delegateId === requesterId || sent.has(d.email)) continue;
      const entry = byDelegate.get(d.delegateId) ?? { email: d.email, principals: [] };
      entry.principals.push(names.get(d.delegatorId) ?? '-');
      byDelegate.set(d.delegateId, entry);
    }
    for (const { email, principals } of byDelegate.values()) {
      await queueMail(tx, {
        to: email,
        subject: () => t`[결재 요청·대결] ${req.title}`,
        body: () => t`${principals.join(', ')}님의 위임으로 대신 결재할 수 있는 문서입니다.\n\n${body()}`,
        relatedType: 'approval',
        relatedId: req.id,
      });
    }
  }

  private async roleCodesOf(db: DbOrTx, userId: string | null): Promise<Set<string>> {
    if (!userId) return new Set();
    const rows = await db
      .select({ code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, userId));
    return new Set(rows.map((r) => r.code));
  }

  /**
   * Whether the actor may decide the request's pending step, and on whose behalf. Nobody decides
   * a request they (or the approver they stand in for) submitted, and one person's authority is
   * used for at most one step, whether they decided it themselves or through a delegate.
   */
  private authority(
    req: Pick<ApprovalRequestRow, 'status' | 'subjectType' | 'requestedBy'>,
    steps: Array<
      Pick<typeof approvalSteps.$inferSelect, 'status' | 'roleCode' | 'label' | 'decidedBy' | 'onBehalfOf'>
    >,
    actor: Actor,
    myRoles: Set<string>,
    delegations: ActingDelegation[],
  ): { ok: true; principal: ActingDelegation | null } | { ok: false; reason: string } {
    if (req.status !== 'pending')
      return { ok: false, reason: t`이미 ${APPROVAL_STATUS_LABELS[req.status]}된 문서입니다.` };
    const step = steps.find((s) => s.status === 'pending');
    if (!step) return { ok: false, reason: t`결재할 단계가 없습니다.` };
    if (req.requestedBy === actor.userId)
      return { ok: false, reason: t`본인이 올린 결재는 결재할 수 없습니다.` };
    const used = new Set(steps.flatMap((s) => [s.decidedBy, s.onBehalfOf]).filter((v): v is string => !!v));
    if (actor.userId && used.has(actor.userId)) {
      return {
        ok: false,
        reason: t`이미 이 문서의 다른 단계를 결재했습니다. 다음 단계는 다른 결재자가 해야 합니다.`,
      };
    }
    if (actor.permissions.has('approval:act') && myRoles.has(step.roleCode))
      return { ok: true, principal: null };
    const principal = delegations.find(
      (d) =>
        covers(d, req.subjectType, step.roleCode) &&
        d.principalId !== req.requestedBy &&
        !used.has(d.principalId),
    );
    if (principal) return { ok: true, principal };
    return { ok: false, reason: t`${tr(step.label)} 단계의 결재 권한이 없습니다.` };
  }

  // ---------------------------------------------------------------- reading

  async list(input: ApprovalListInput, actor: Actor): Promise<Page<ApprovalView>> {
    const filters: SQL[] = [];
    if (input.status?.length) filters.push(inArray(approvalRequests.status, input.status));
    if (input.box === 'inbox') {
      const delegations = await activeDelegationsFor(this.db, actor.userId);
      if (!actor.permissions.has('approval:act') && !delegations.length)
        requirePermission(actor, 'approval:act');
      const myRoles = actor.permissions.has('approval:act')
        ? [...(await this.roleCodesOf(this.db, actor.userId))]
        : [];
      const inRoles = (codes: Iterable<string>) =>
        sql.join(
          [...codes].map((r) => sql`${r}`),
          sql`, `,
        );
      const who: SQL[] = [];
      if (myRoles.length) who.push(sql`s.role_code in (${inRoles(myRoles)})`);
      for (const d of delegations) {
        who.push(
          sql`(s.role_code in (${inRoles(d.roles)}) and ${approvalRequests.requestedBy} is distinct from ${d.principalId}${
            d.subjectTypes ? sql` and ${approvalRequests.subjectType} in (${inRoles(d.subjectTypes)})` : sql``
          })`,
        );
      }
      if (!who.length) return { items: [], page: input.page, pageSize: input.pageSize, total: 0 };
      filters.push(
        sql`exists (select 1 from ${approvalSteps} s where s.request_id = ${approvalRequests.id}
          and s.status = 'pending' and (${sql.join(who, sql` or `)}))`,
      );
      if (!input.status?.length) filters.push(eq(approvalRequests.status, 'pending'));
    } else if (input.box === 'requested') {
      filters.push(eq(approvalRequests.requestedBy, actor.userId ?? '00000000-0000-0000-0000-000000000000'));
    } else {
      requirePermission(actor, 'approval:act');
    }
    const where = and(...filters);
    const [rows, totals] = await Promise.all([
      this.db
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(where)
        .orderBy(desc(approvalRequests.createdAt), desc(approvalRequests.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(approvalRequests).where(where),
    ]);
    const items = await Promise.all(rows.map((r) => this.get(r.id, actor, this.db, false)));
    return { items, page: input.page, pageSize: input.pageSize, total: totals[0]?.total ?? 0 };
  }

  async get(id: string, actor: Actor, db: DbOrTx = this.db, checkAccess = true): Promise<ApprovalView> {
    const [row] = await db
      .select({ r: approvalRequests, requester: users.name })
      .from(approvalRequests)
      .leftJoin(users, eq(users.id, approvalRequests.requestedBy))
      .where(eq(approvalRequests.id, id))
      .limit(1);
    if (!row) throw notFound(t`결재 문서`, id);
    const r = row.r;
    const principal = alias(users, 'principal');
    const steps = await db
      .select({ s: approvalSteps, decider: users.name, principal: principal.name })
      .from(approvalSteps)
      .leftJoin(users, eq(users.id, approvalSteps.decidedBy))
      .leftJoin(principal, eq(principal.id, approvalSteps.onBehalfOf))
      .where(eq(approvalSteps.requestId, id))
      .orderBy(asc(approvalSteps.stepNo));
    const delegations = await activeDelegationsFor(db, actor.userId);
    if (
      checkAccess &&
      r.requestedBy !== actor.userId &&
      !actor.permissions.has('approval:act') &&
      !delegations.some((d) => steps.some(({ s }) => covers(d, r.subjectType, s.roleCode)))
    ) {
      throw forbidden(t`이 결재 문서를 볼 권한이 없습니다.`);
    }
    const myRoles = await this.roleCodesOf(db, actor.userId);
    const auth = this.authority(
      r,
      steps.map(({ s }) => s),
      actor,
      myRoles,
      delegations,
    );
    return {
      id: r.id,
      code: r.code,
      subjectType: r.subjectType,
      subjectLabel: APPROVAL_SUBJECT_LABELS[r.subjectType] ?? r.subjectType,
      subjectId: r.subjectId,
      title: r.title,
      amount: r.amount,
      currency: r.currency,
      status: r.status,
      statusLabel: APPROVAL_STATUS_LABELS[r.status],
      currentStep: r.currentStep,
      requestedBy: row.requester,
      requestedById: r.requestedBy,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      steps: steps.map(({ s, decider, principal: onBehalfOf }) => ({
        stepNo: s.stepNo,
        roleCode: s.roleCode,
        label: tr(s.label),
        status: s.status,
        decidedBy: decider,
        onBehalfOf: s.onBehalfOf ? (onBehalfOf ?? '-') : null,
        decidedAt: s.decidedAt?.toISOString() ?? null,
        comment: s.comment,
      })),
      snapshot: r.snapshot,
      canDecide: auth.ok,
      actingFor: auth.ok && auth.principal ? auth.principal.principalName : null,
      canWithdraw: r.status === 'pending' && r.requestedBy === actor.userId,
    };
  }

  async pendingFor(subjectType: string, subjectId: string, db: DbOrTx = this.db) {
    const [row] = await db
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.subjectType, subjectType), eq(approvalRequests.subjectId, subjectId)))
      .orderBy(desc(approvalRequests.createdAt))
      .limit(1);
    return row ?? null;
  }

  // ---------------------------------------------------------------- deciding

  async decide(input: ApprovalDecideInput, actor: Actor): Promise<ApprovalView> {
    if (input.decision === 'reject' && !input.comment?.trim()) {
      throw new DomainError('VALIDATION', t`반려 사유를 입력하세요.`);
    }
    return this.db.transaction(async (tx) => {
      const req = await this.lock(tx, input.requestId);
      if (req.status !== 'pending')
        throw invalidState(t`이미 ${APPROVAL_STATUS_LABELS[req.status]}된 문서입니다.`);
      const steps = await tx
        .select()
        .from(approvalSteps)
        .where(eq(approvalSteps.requestId, req.id))
        .orderBy(asc(approvalSteps.stepNo));
      const step = steps.find((s) => s.status === 'pending');
      if (!step) throw invalidState(t`결재할 단계가 없습니다.`);
      const delegations = await activeDelegationsFor(tx, actor.userId);
      if (!actor.permissions.has('approval:act') && !delegations.length)
        requirePermission(actor, 'approval:act');
      const auth = this.authority(req, steps, actor, await this.roleCodesOf(tx, actor.userId), delegations);
      if (!auth.ok) throw forbidden(auth.reason);
      const principal = auth.principal;
      const now = new Date();
      await tx
        .update(approvalSteps)
        .set({
          status: input.decision === 'approve' ? 'approved' : 'rejected',
          decidedBy: actor.userId,
          decidedAt: now,
          onBehalfOf: principal?.principalId ?? null,
          delegationId: principal?.id ?? null,
          comment: input.comment?.trim() || null,
        })
        .where(eq(approvalSteps.id, step.id));

      const next = steps.find((s) => s.stepNo === step.stepNo + 1);
      let outcome: 'approved' | 'rejected' | 'next';
      if (input.decision === 'reject') {
        outcome = 'rejected';
        await tx
          .update(approvalSteps)
          .set({ status: 'cancelled' })
          .where(and(eq(approvalSteps.requestId, req.id), eq(approvalSteps.status, 'waiting')));
        const [closed] = await tx
          .update(approvalRequests)
          .set({ status: 'rejected', decidedAt: now, updatedAt: now })
          .where(eq(approvalRequests.id, req.id))
          .returning();
        await this.handler(req.subjectType).onClosed(tx, closed!, 'rejected', actor);
      } else if (next) {
        outcome = 'next';
        await tx.update(approvalSteps).set({ status: 'pending' }).where(eq(approvalSteps.id, next.id));
        await tx
          .update(approvalRequests)
          .set({ currentStep: next.stepNo, updatedAt: now })
          .where(eq(approvalRequests.id, req.id));
        await this.notifyApprovers(tx, req, next.roleCode, req.requestedBy);
      } else {
        outcome = 'approved';
        const [done] = await tx
          .update(approvalRequests)
          .set({ status: 'approved', decidedAt: now, updatedAt: now })
          .where(eq(approvalRequests.id, req.id))
          .returning();
        await this.handler(req.subjectType).onApproved(tx, done!, actor);
      }

      if (outcome !== 'next') await this.notifyRequester(tx, req, outcome, actor, input.comment, principal);
      if (principal)
        await this.notifyPrincipal(tx, req, step.label, input.decision, actor, principal, input.comment);
      await appendAudit(tx, {
        ...actor.audit,
        action: `approval.${input.decision}`,
        entityType: 'approval',
        entityId: req.id,
        summary: (() => {
          const suffix = `${principal ? t` (대결: ${principal.principalName})` : ''}${
            outcome === 'approved' ? t` (최종 승인)` : outcome === 'next' ? t` → 다음 단계` : ''
          }`;
          return input.decision === 'approve'
            ? t`결재 승인 ${req.code} ${tr(step.label)}${suffix}`
            : t`결재 반려 ${req.code} ${tr(step.label)}${suffix}`;
        })(),
        data: {
          step: step.stepNo,
          comment: input.comment ?? null,
          ...(principal ? { onBehalfOf: principal.principalId, delegationId: principal.id } : {}),
        },
      });
      return this.get(req.id, actor, tx);
    });
  }

  async withdraw(requestId: string, actor: Actor): Promise<ApprovalView> {
    return this.db.transaction(async (tx) => {
      const req = await this.lock(tx, requestId);
      if (req.requestedBy !== actor.userId) throw forbidden(t`본인이 올린 결재만 회수할 수 있습니다.`);
      if (req.status !== 'pending')
        throw invalidState(t`이미 ${APPROVAL_STATUS_LABELS[req.status]}된 문서입니다.`);
      const now = new Date();
      await tx
        .update(approvalSteps)
        .set({ status: 'cancelled' })
        .where(
          and(eq(approvalSteps.requestId, req.id), inArray(approvalSteps.status, ['waiting', 'pending'])),
        );
      const [closed] = await tx
        .update(approvalRequests)
        .set({ status: 'withdrawn', decidedAt: now, updatedAt: now })
        .where(eq(approvalRequests.id, req.id))
        .returning();
      await this.handler(req.subjectType).onClosed(tx, closed!, 'withdrawn', actor);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'approval.withdraw',
        entityType: 'approval',
        entityId: req.id,
        summary: t`결재 회수 ${req.code}`,
      });
      return this.get(req.id, actor, tx);
    });
  }

  private async lock(tx: DbOrTx, id: string) {
    const [req] = await tx
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, id))
      .for('update')
      .limit(1);
    if (!req) throw notFound(t`결재 문서`, id);
    return req;
  }

  /** Tells the approver what their delegate decided for them (후결 확인). */
  private async notifyPrincipal(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    stepLabel: string,
    decision: 'approve' | 'reject',
    actor: Actor,
    principal: ActingDelegation,
    comment: string | undefined,
  ) {
    const [u] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, principal.principalId));
    if (!u) return;
    await queueMail(tx, {
      to: u.email,
      subject: () => (decision === 'approve' ? t`[대결 승인] ${req.title}` : t`[대결 반려] ${req.title}`),
      body: () => {
        const note = comment ? t`\n의견: ${comment}` : '';
        return decision === 'approve'
          ? t`${req.code} ${req.title}\n${actor.name}님이 위임에 따라 ${tr(stepLabel)} 단계를 대신 승인했습니다.${note}`
          : t`${req.code} ${req.title}\n${actor.name}님이 위임에 따라 ${tr(stepLabel)} 단계를 대신 반려했습니다.${note}`;
      },
      relatedType: 'approval',
      relatedId: req.id,
    });
  }

  private async notifyRequester(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    outcome: 'approved' | 'rejected',
    actor: Actor,
    comment: string | undefined,
    principal: ActingDelegation | null = null,
  ) {
    if (!req.requestedBy) return;
    const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, req.requestedBy));
    if (!u) return;
    await queueMail(tx, {
      to: u.email,
      subject: () => (outcome === 'approved' ? t`[결재 승인] ${req.title}` : t`[결재 반려] ${req.title}`),
      body: () => {
        const note = comment ? t`\n의견: ${comment}` : '';
        const head = `${req.code} ${req.title}\n`;
        if (principal) {
          const p = principal.principalName;
          return outcome === 'approved'
            ? head + t`${actor.name}님이 ${p}님 대신(대결) 최종 승인했습니다.${note}`
            : head + t`${actor.name}님이 ${p}님 대신(대결) 반려했습니다.${note}`;
        }
        return outcome === 'approved'
          ? head + t`${actor.name}님이 최종 승인했습니다.${note}`
          : head + t`${actor.name}님이 반려했습니다.${note}`;
      },
      relatedType: 'approval',
      relatedId: req.id,
    });
  }
}

/** Seeds the default approval lines once (only when a subject has none). */
export async function seedApprovalPolicies(db: DbOrTx) {
  for (const subjectType of new Set(DEFAULT_APPROVAL_POLICIES.map((p) => p.subjectType))) {
    const [existing] = await db
      .select({ n: count() })
      .from(approvalPolicies)
      .where(eq(approvalPolicies.subjectType, subjectType));
    if ((existing?.n ?? 0) > 0) continue;
    await db.insert(approvalPolicies).values(
      // Stored in the installation's language (the current locale when seeding).
      DEFAULT_APPROVAL_POLICIES.filter((p) => p.subjectType === subjectType).map((p) => ({
        ...p,
        name: tr(p.name),
        steps: p.steps.map((s) => ({ ...s, label: tr(s.label) })),
      })),
    );
  }
}
