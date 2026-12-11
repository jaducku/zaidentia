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
import { and, asc, count, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';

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
  canWithdraw: boolean;
}

/** Approval lines seeded on install (editable in the database; amounts in KRW). */
export const DEFAULT_APPROVAL_POLICIES = [
  {
    subjectType: 'rfx_award',
    name: 'RFx 낙찰 (1억 원 미만)',
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: '구매 팀장' }],
  },
  {
    subjectType: 'rfx_award',
    name: 'RFx 낙찰 (1억 원 이상)',
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: '구매 팀장' },
      { roleCode: 'executive', label: '임원' },
    ],
  },
  {
    subjectType: 'auction_award',
    name: '역경매 낙찰 (1억 원 미만)',
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: '구매 팀장' }],
  },
  {
    subjectType: 'auction_award',
    name: '역경매 낙찰 (1억 원 이상)',
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: '구매 팀장' },
      { roleCode: 'executive', label: '임원' },
    ],
  },
  // Contracts without an amount (e.g. master agreements) take the strictest line.
  {
    subjectType: 'contract',
    name: '계약 체결 (1억 원 미만)',
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: '구매 팀장' }],
  },
  {
    subjectType: 'contract',
    name: '계약 체결 (1억 원 이상·금액 없음)',
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: '구매 팀장' },
      { roleCode: 'executive', label: '임원' },
    ],
  },
  // Publishing evaluation results changes supplier grades (and triggers CARs).
  {
    subjectType: 'evaluation',
    name: '협력사 평가 결과 확정',
    currency: 'KRW',
    minAmount: 0,
    steps: [
      { roleCode: 'purchasing_manager', label: '구매 팀장' },
      { roleCode: 'executive', label: '임원' },
    ],
  },
  // Orders that do not just repeat an approved award (ADR-0014).
  {
    subjectType: 'purchase_order',
    name: '발주 (1억 원 미만)',
    currency: 'KRW',
    minAmount: 0,
    steps: [{ roleCode: 'purchasing_manager', label: '구매 팀장' }],
  },
  {
    subjectType: 'purchase_order',
    name: '발주 (1억 원 이상)',
    currency: 'KRW',
    minAmount: 100_000_000,
    steps: [
      { roleCode: 'purchasing_manager', label: '구매 팀장' },
      { roleCode: 'executive', label: '임원' },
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
    if (!h) throw new DomainError('INVALID_STATE', `결재 대상 유형을 처리할 수 없습니다: ${subjectType}`);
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
      summary: `결재 요청 ${code}: ${input.title} (${policy.name})`,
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
        `'${APPROVAL_SUBJECT_LABELS[subjectType] ?? subjectType}' 결재선이 설정되지 않았습니다. 관리자에게 문의하세요.`,
      );
    }
    const sameCurrency = all.filter((p) => p.currency === currency);
    if (amount === null || !sameCurrency.length) {
      // No comparable threshold (other currency, or no amount): take the strictest line.
      return [...all].sort((a, b) => b.steps.length - a.steps.length || b.minAmount - a.minAmount)[0]!;
    }
    return [...sameCurrency].reverse().find((p) => p.minAmount <= amount) ?? sameCurrency[0]!;
  }

  private async approverEmails(tx: DbOrTx, roleCode: string, exceptUserId: string | null) {
    const rows = await tx
      .select({ id: users.id, email: users.email, permissions: roles.permissions })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(roles.code, roleCode), eq(users.status, 'active'), eq(users.userType, 'internal')));
    return rows
      .filter((r) => r.id !== exceptUserId && r.permissions.includes('approval:act'))
      .map((r) => r.email);
  }

  private async notifyApprovers(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    roleCode: string,
    requesterId: string | null,
  ) {
    for (const to of new Set(await this.approverEmails(tx, roleCode, requesterId))) {
      await queueMail(tx, {
        to,
        subject: `[결재 요청] ${req.title}`,
        body:
          `${req.code} ${req.title}\n` +
          (req.amount !== null ? `금액: ${req.amount.toLocaleString('ko-KR')} ${req.currency ?? ''}\n` : '') +
          `${req.reason ? `사유: ${req.reason}\n` : ''}\n` +
          'Claude 또는 ChatGPT에서 "결재함 보여줘"라고 요청해 확인·결재하세요.',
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

  // ---------------------------------------------------------------- reading

  async list(input: ApprovalListInput, actor: Actor): Promise<Page<ApprovalView>> {
    const filters: SQL[] = [];
    if (input.status?.length) filters.push(inArray(approvalRequests.status, input.status));
    if (input.box === 'inbox') {
      requirePermission(actor, 'approval:act');
      const myRoles = [...(await this.roleCodesOf(this.db, actor.userId))];
      if (!myRoles.length) return { items: [], page: input.page, pageSize: input.pageSize, total: 0 };
      filters.push(
        sql`exists (select 1 from ${approvalSteps} s where s.request_id = ${approvalRequests.id}
          and s.status = 'pending' and s.role_code in (${sql.join(
            myRoles.map((r) => sql`${r}`),
            sql`, `,
          )}))`,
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
        .orderBy(desc(approvalRequests.createdAt))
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
    if (!row) throw notFound('결재 문서', id);
    const r = row.r;
    if (checkAccess && r.requestedBy !== actor.userId && !actor.permissions.has('approval:act')) {
      throw forbidden('이 결재 문서를 볼 권한이 없습니다.');
    }
    const steps = await db
      .select({ s: approvalSteps, decider: users.name })
      .from(approvalSteps)
      .leftJoin(users, eq(users.id, approvalSteps.decidedBy))
      .where(eq(approvalSteps.requestId, id))
      .orderBy(asc(approvalSteps.stepNo));
    const myRoles = await this.roleCodesOf(db, actor.userId);
    const current = steps.find((s) => s.s.status === 'pending')?.s;
    const alreadyDecided = steps.some((s) => s.s.decidedBy === actor.userId);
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
      steps: steps.map(({ s, decider }) => ({
        stepNo: s.stepNo,
        roleCode: s.roleCode,
        label: s.label,
        status: s.status,
        decidedBy: decider,
        decidedAt: s.decidedAt?.toISOString() ?? null,
        comment: s.comment,
      })),
      snapshot: r.snapshot,
      canDecide:
        r.status === 'pending' &&
        !!current &&
        actor.permissions.has('approval:act') &&
        myRoles.has(current.roleCode) &&
        r.requestedBy !== actor.userId &&
        !alreadyDecided,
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
    requirePermission(actor, 'approval:act');
    if (input.decision === 'reject' && !input.comment?.trim()) {
      throw new DomainError('VALIDATION', '반려 사유를 입력하세요.');
    }
    return this.db.transaction(async (tx) => {
      const req = await this.lock(tx, input.requestId);
      if (req.status !== 'pending')
        throw invalidState(`이미 ${APPROVAL_STATUS_LABELS[req.status]}된 문서입니다.`);
      if (req.requestedBy === actor.userId) throw forbidden('본인이 올린 결재는 결재할 수 없습니다.');
      const steps = await tx
        .select()
        .from(approvalSteps)
        .where(eq(approvalSteps.requestId, req.id))
        .orderBy(asc(approvalSteps.stepNo));
      const step = steps.find((s) => s.status === 'pending');
      if (!step) throw invalidState('결재할 단계가 없습니다.');
      if (steps.some((s) => s.decidedBy === actor.userId)) {
        throw forbidden('이미 이 문서의 다른 단계를 결재했습니다. 다음 단계는 다른 결재자가 해야 합니다.');
      }
      if (!(await this.roleCodesOf(tx, actor.userId)).has(step.roleCode)) {
        throw forbidden(`${step.label} 단계의 결재 권한이 없습니다.`);
      }
      const now = new Date();
      await tx
        .update(approvalSteps)
        .set({
          status: input.decision === 'approve' ? 'approved' : 'rejected',
          decidedBy: actor.userId,
          decidedAt: now,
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

      if (outcome !== 'next') await this.notifyRequester(tx, req, outcome, actor, input.comment);
      await appendAudit(tx, {
        ...actor.audit,
        action: `approval.${input.decision}`,
        entityType: 'approval',
        entityId: req.id,
        summary: `결재 ${input.decision === 'approve' ? '승인' : '반려'} ${req.code} ${step.label}${
          outcome === 'approved' ? ' (최종 승인)' : outcome === 'next' ? ' → 다음 단계' : ''
        }`,
        data: { step: step.stepNo, comment: input.comment ?? null },
      });
      return this.get(req.id, actor, tx);
    });
  }

  async withdraw(requestId: string, actor: Actor): Promise<ApprovalView> {
    return this.db.transaction(async (tx) => {
      const req = await this.lock(tx, requestId);
      if (req.requestedBy !== actor.userId) throw forbidden('본인이 올린 결재만 회수할 수 있습니다.');
      if (req.status !== 'pending')
        throw invalidState(`이미 ${APPROVAL_STATUS_LABELS[req.status]}된 문서입니다.`);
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
        summary: `결재 회수 ${req.code}`,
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
    if (!req) throw notFound('결재 문서', id);
    return req;
  }

  private async notifyRequester(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    outcome: 'approved' | 'rejected',
    actor: Actor,
    comment: string | undefined,
  ) {
    if (!req.requestedBy) return;
    const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, req.requestedBy));
    if (!u) return;
    await queueMail(tx, {
      to: u.email,
      subject: `[결재 ${outcome === 'approved' ? '승인' : '반려'}] ${req.title}`,
      body: `${req.code} ${req.title}\n${actor.name}님이 ${outcome === 'approved' ? '최종 승인' : '반려'}했습니다.${
        comment ? `\n의견: ${comment}` : ''
      }`,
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
    await db
      .insert(approvalPolicies)
      .values(DEFAULT_APPROVAL_POLICIES.filter((p) => p.subjectType === subjectType));
  }
}
