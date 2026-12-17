import {
  approvalDelegations,
  approvalRequests,
  approvalSteps,
  type Db,
  type DbOrTx,
  roles,
  userRoles,
  users,
} from '@zaidentia/db';
import {
  APPROVAL_SUBJECT_LABELS,
  DELEGATION_MAX_DAYS,
  DELEGATION_STATUS_LABELS,
  type DelegationAdminListInput,
  type DelegationCreateInput,
  type DelegationStatus,
  type Page,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import {
  and,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { appendAudit } from '../../platform/audit.js';
import { conflict, DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { queueMail } from '../../platform/mail.js';
import type { Actor } from '../actor.js';

const KST_OFFSET_MS = 9 * 3600_000;
const DAY_MS = 86_400_000;
/** A delegation may be registered at most this far ahead. */
const MAX_LEAD_DAYS = 180;
/** Ended or revoked delegations stay listed for the people involved this long. */
const RECENT_DAYS = 30;

/** Today in Korea (YYYY-MM-DD). */
export const kstToday = (now = new Date()) =>
  new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
/** Start of a KST day as an instant. */
export const kstStart = (day: string) => new Date(`${day}T00:00:00+09:00`);
const kstDayOf = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((kstStart(to).getTime() - kstStart(from).getTime()) / DAY_MS);

type DelegationRow = typeof approvalDelegations.$inferSelect;

export function delegationStatus(
  d: Pick<DelegationRow, 'startsAt' | 'endsAt' | 'revokedAt'>,
  now = new Date(),
): DelegationStatus {
  if (d.revokedAt) return 'revoked';
  if (d.endsAt <= now) return 'ended';
  return d.startsAt > now ? 'scheduled' : 'active';
}

/** Authority a delegate holds right now on someone else's behalf. */
export interface ActingDelegation {
  id: string;
  principalId: string;
  principalName: string;
  /** The principal's roles that carry `approval:act`. */
  roles: Set<string>;
  subjectTypes: string[] | null;
}

export const covers = (d: ActingDelegation, subjectType: string, roleCode: string) =>
  d.roles.has(roleCode) && (!d.subjectTypes || d.subjectTypes.includes(subjectType));

/** Approver roles (`approval:act`) per user. */
async function approverRolesOf(db: DbOrTx, userIds: string[]) {
  const out = new Map<string, Set<string>>();
  if (!userIds.length) return out;
  const rows = await db
    .select({ userId: userRoles.userId, code: roles.code, permissions: roles.permissions })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(inArray(userRoles.userId, userIds));
  for (const r of rows) {
    if (!r.permissions.includes('approval:act')) continue;
    if (!out.has(r.userId)) out.set(r.userId, new Set());
    out.get(r.userId)!.add(r.code);
  }
  return out;
}

/**
 * Delegations the user may act under now. Only the delegator's own approver roles count, so
 * delegated authority is never passed on again, and it lapses when the delegator is disabled.
 */
export async function activeDelegationsFor(
  db: DbOrTx,
  delegateId: string | null,
  now = new Date(),
): Promise<ActingDelegation[]> {
  if (!delegateId) return [];
  const rows = await db
    .select({
      id: approvalDelegations.id,
      principalId: approvalDelegations.delegatorId,
      principalName: users.name,
      subjectTypes: approvalDelegations.subjectTypes,
    })
    .from(approvalDelegations)
    .innerJoin(users, eq(users.id, approvalDelegations.delegatorId))
    .where(
      and(
        eq(approvalDelegations.delegateId, delegateId),
        isNull(approvalDelegations.revokedAt),
        lte(approvalDelegations.startsAt, now),
        gt(approvalDelegations.endsAt, now),
        eq(users.status, 'active'),
      ),
    );
  const rolesBy = await approverRolesOf(
    db,
    rows.map((r) => r.principalId),
  );
  return rows
    .map((r) => ({
      ...r,
      subjectTypes: r.subjectTypes?.length ? r.subjectTypes : null,
      roles: rolesBy.get(r.principalId) ?? new Set<string>(),
    }))
    .filter((d) => d.roles.size > 0);
}

/** Active delegates of the given approvers for a kind of approval: delegator → delegates. */
export async function delegatesOf(db: DbOrTx, delegatorIds: string[], subjectType: string, now = new Date()) {
  if (!delegatorIds.length) return [];
  const rows = await db
    .select({
      delegatorId: approvalDelegations.delegatorId,
      delegateId: approvalDelegations.delegateId,
      email: users.email,
      subjectTypes: approvalDelegations.subjectTypes,
    })
    .from(approvalDelegations)
    .innerJoin(users, eq(users.id, approvalDelegations.delegateId))
    .where(
      and(
        inArray(approvalDelegations.delegatorId, delegatorIds),
        isNull(approvalDelegations.revokedAt),
        lte(approvalDelegations.startsAt, now),
        gt(approvalDelegations.endsAt, now),
        eq(users.status, 'active'),
      ),
    );
  return rows.filter((r) => !r.subjectTypes?.length || r.subjectTypes.includes(subjectType));
}

export interface DelegationPerson {
  id: string;
  name: string;
  email: string;
  department: string | null;
}

export interface DelegationView {
  id: string;
  delegator: DelegationPerson;
  delegate: DelegationPerson;
  startsOn: string;
  endsOn: string;
  days: number;
  subjectTypes: string[] | null;
  scopeLabel: string;
  reason: string;
  status: DelegationStatus;
  statusLabel: string;
  createdBy: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  /** Steps decided under this delegation so far. */
  decided: number;
  canRevoke: boolean;
}

export interface MyDelegations {
  today: string;
  maxDays: number;
  /** The caller holds approver roles and may delegate them. */
  canDelegate: boolean;
  myApproverRoles: string[];
  given: DelegationView[];
  received: DelegationView[];
  subjectOptions: Array<{ value: string; label: string }>;
}

const scopeLabel = (types: string[] | null) =>
  types?.length ? types.map((ty) => APPROVAL_SUBJECT_LABELS[ty] ?? ty).join(', ') : t`모든 결재`;

const fmtPeriod = (d: { startsOn: string; endsOn: string }) =>
  d.startsOn === d.endsOn ? d.startsOn : `${d.startsOn} ~ ${d.endsOn}`;

/**
 * Approval delegation (대결, ADR-0019). An approver hands their approval authority to a
 * colleague for a period; the delegate decides on the approver's behalf and the step records
 * both. An administrator can register one for an absent approver.
 */
export class DelegationService {
  constructor(private readonly db: Db) {}

  private delegatorUser = alias(users, 'delegator');
  private delegateUser = alias(users, 'delegate');
  private creatorUser = alias(users, 'creator');
  private revokerUser = alias(users, 'revoker');

  private baseQuery(db: DbOrTx) {
    const a = this.delegatorUser;
    const b = this.delegateUser;
    return db
      .select({
        d: approvalDelegations,
        aName: a.name,
        aEmail: a.email,
        aDept: a.department,
        bName: b.name,
        bEmail: b.email,
        bDept: b.department,
        creator: this.creatorUser.name,
        revoker: this.revokerUser.name,
        decided: sql<number>`(select count(*)::int from ${approvalSteps} s where s.delegation_id = ${approvalDelegations.id})`,
      })
      .from(approvalDelegations)
      .innerJoin(a, eq(a.id, approvalDelegations.delegatorId))
      .innerJoin(b, eq(b.id, approvalDelegations.delegateId))
      .leftJoin(this.creatorUser, eq(this.creatorUser.id, approvalDelegations.createdBy))
      .leftJoin(this.revokerUser, eq(this.revokerUser.id, approvalDelegations.revokedBy));
  }

  private toView(
    r: Awaited<ReturnType<DelegationService['baseQuery']>>[number],
    actor: Actor,
    now: Date,
  ): DelegationView {
    const d = r.d;
    const status = delegationStatus(d, now);
    const startsOn = kstDayOf(d.startsAt);
    const endsOn = kstDayOf(new Date(d.endsAt.getTime() - 1));
    const types = d.subjectTypes?.length ? d.subjectTypes : null;
    return {
      id: d.id,
      delegator: { id: d.delegatorId, name: r.aName, email: r.aEmail, department: r.aDept },
      delegate: { id: d.delegateId, name: r.bName, email: r.bEmail, department: r.bDept },
      startsOn,
      endsOn,
      days: daysBetween(startsOn, endsOn) + 1,
      subjectTypes: types,
      scopeLabel: scopeLabel(types),
      reason: d.reason,
      status,
      statusLabel: DELEGATION_STATUS_LABELS[status],
      createdBy: r.creator,
      createdAt: d.createdAt.toISOString(),
      revokedAt: d.revokedAt?.toISOString() ?? null,
      revokedBy: r.revoker,
      decided: r.decided,
      canRevoke:
        (status === 'scheduled' || status === 'active') &&
        (d.delegatorId === actor.userId ||
          d.delegateId === actor.userId ||
          actor.permissions.has('admin:users')),
    };
  }

  async get(id: string, actor: Actor, db: DbOrTx = this.db): Promise<DelegationView> {
    const [row] = await this.baseQuery(db).where(eq(approvalDelegations.id, id)).limit(1);
    if (!row) throw notFound(t`결재 위임`, id);
    return this.toView(row, actor, new Date());
  }

  /** The caller's delegations, given and received, current and recent. */
  async mine(actor: Actor, now = new Date()): Promise<MyDelegations> {
    const me = actor.userId ?? '00000000-0000-0000-0000-000000000000';
    const since = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
    const rows = await this.baseQuery(this.db)
      .where(
        and(
          or(eq(approvalDelegations.delegatorId, me), eq(approvalDelegations.delegateId, me)),
          or(
            and(isNull(approvalDelegations.revokedAt), gt(approvalDelegations.endsAt, since)),
            and(isNotNull(approvalDelegations.revokedAt), gt(approvalDelegations.revokedAt, since)),
          ),
        ),
      )
      .orderBy(desc(approvalDelegations.startsAt));
    const views = rows.map((r) => this.toView(r, actor, now));
    const myRoles = actor.permissions.has('approval:act')
      ? [...((await approverRolesOf(this.db, [me])).get(me) ?? [])]
      : [];
    return {
      today: kstToday(now),
      maxDays: DELEGATION_MAX_DAYS,
      canDelegate: myRoles.length > 0,
      myApproverRoles: myRoles,
      given: views.filter((v) => v.delegator.id === me),
      received: views.filter((v) => v.delegate.id === me),
      subjectOptions: Object.entries(APPROVAL_SUBJECT_LABELS).map(([value, label]) => ({ value, label })),
    };
  }

  /** Internal users who can work in the approval screens (`rfx:read`) and so can be delegates. */
  async candidates(q: string, actor: Actor, limit = 20): Promise<DelegationPerson[]> {
    const filters: SQL[] = [eq(users.status, 'active'), eq(users.userType, 'internal')];
    if (actor.userId) filters.push(sql`${users.id} <> ${actor.userId}`);
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(or(ilike(users.name, like), ilike(users.email, like), ilike(users.department, like))!);
    }
    filters.push(
      sql`exists (select 1 from ${userRoles} ur join ${roles} r on r.id = ur.role_id
        where ur.user_id = ${users.id} and 'rfx:read' = any(r.permissions))`,
    );
    return this.db
      .select({ id: users.id, name: users.name, email: users.email, department: users.department })
      .from(users)
      .where(and(...filters))
      .orderBy(users.name)
      .limit(limit);
  }

  /** Internal users holding approver roles (console: whose authority can be delegated). */
  async approvers(): Promise<Array<DelegationPerson & { roles: string[] }>> {
    const rows = await this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        department: users.department,
        role: roles.name,
      })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(
        and(
          eq(users.status, 'active'),
          eq(users.userType, 'internal'),
          sql`'approval:act' = any(${roles.permissions})`,
        ),
      )
      .orderBy(users.name);
    const out = new Map<string, DelegationPerson & { roles: string[] }>();
    for (const r of rows) {
      const p = out.get(r.id) ?? {
        id: r.id,
        name: r.name,
        email: r.email,
        department: r.department,
        roles: [],
      };
      p.roles.push(r.role);
      out.set(r.id, p);
    }
    return [...out.values()];
  }

  async create(input: DelegationCreateInput, actor: Actor, now = new Date()): Promise<DelegationView> {
    const delegatorId = input.delegatorId ?? actor.userId;
    if (!delegatorId) throw forbidden(t`위임할 결재자를 알 수 없습니다.`);
    const onBehalf = delegatorId !== actor.userId;
    if (onBehalf && !actor.permissions.has('admin:users')) {
      throw forbidden(t`다른 사람의 결재 권한은 관리자만 위임할 수 있습니다.`);
    }
    if (!onBehalf && !actor.permissions.has('approval:act')) {
      throw forbidden(t`결재 권한이 있는 사용자만 위임할 수 있습니다.`);
    }
    if (delegatorId === input.delegateId)
      throw new DomainError('VALIDATION', t`본인에게는 위임할 수 없습니다.`);

    const today = kstToday(now);
    if (input.startsOn < today) throw new DomainError('VALIDATION', t`시작일은 오늘 이후여야 합니다.`);
    if (input.endsOn < input.startsOn) throw new DomainError('VALIDATION', t`종료일이 시작일보다 빠릅니다.`);
    const days = daysBetween(input.startsOn, input.endsOn) + 1;
    if (days > DELEGATION_MAX_DAYS) {
      throw new DomainError('VALIDATION', t`위임 기간은 최대 ${DELEGATION_MAX_DAYS}일입니다.`);
    }
    if (daysBetween(today, input.startsOn) > MAX_LEAD_DAYS) {
      throw new DomainError('VALIDATION', t`시작일은 ${MAX_LEAD_DAYS}일 이내로 정하세요.`);
    }
    const types = [...new Set(input.subjectTypes ?? [])];
    const unknown = types.filter((ty) => !APPROVAL_SUBJECT_LABELS[ty]);
    if (unknown.length) throw new DomainError('VALIDATION', t`알 수 없는 결재 유형: ${unknown.join(', ')}`);

    return this.db.transaction(async (tx) => {
      // One delegation per approver at a time: serialize concurrent registrations.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`approval-delegation:${delegatorId}`}))`);
      const people = await tx
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          status: users.status,
          type: users.userType,
        })
        .from(users)
        .where(inArray(users.id, [delegatorId, input.delegateId]));
      const delegator = people.find((p) => p.id === delegatorId);
      const delegate = people.find((p) => p.id === input.delegateId);
      if (delegator?.status !== 'active' || delegator.type !== 'internal') {
        throw notFound(t`결재자`, delegatorId);
      }
      if (delegate?.status !== 'active' || delegate.type !== 'internal') {
        throw new DomainError('VALIDATION', t`대결자는 활성 상태의 사내 사용자여야 합니다.`);
      }
      const delegatorRoles = (await approverRolesOf(tx, [delegatorId])).get(delegatorId);
      if (!delegatorRoles?.size)
        throw invalidState(t`${delegator.name}님은 결재 권한이 없어 위임할 수 없습니다.`);
      const [delegateCan] = await tx
        .select({ n: count() })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(and(eq(userRoles.userId, input.delegateId), sql`'rfx:read' = any(${roles.permissions})`));
      if (!delegateCan?.n) {
        throw new DomainError(
          'VALIDATION',
          t`${delegate.name}님은 결재 화면을 쓸 권한(RFx 조회)이 없어 대결자가 될 수 없습니다.`,
        );
      }

      const startsAt = kstStart(input.startsOn);
      const endsAt = kstStart(addDay(input.endsOn));
      const [overlap] = await tx
        .select({
          id: approvalDelegations.id,
          startsAt: approvalDelegations.startsAt,
          endsAt: approvalDelegations.endsAt,
        })
        .from(approvalDelegations)
        .where(
          and(
            eq(approvalDelegations.delegatorId, delegatorId),
            isNull(approvalDelegations.revokedAt),
            lt(approvalDelegations.startsAt, endsAt),
            gt(approvalDelegations.endsAt, startsAt),
          ),
        )
        .limit(1);
      if (overlap) {
        throw conflict(
          t`기간이 겹치는 위임이 이미 있습니다 (${kstDayOf(overlap.startsAt)} ~ ${kstDayOf(new Date(overlap.endsAt.getTime() - 1))}). 먼저 취소하세요.`,
        );
      }

      const [row] = await tx
        .insert(approvalDelegations)
        .values({
          delegatorId,
          delegateId: input.delegateId,
          startsAt,
          endsAt,
          subjectTypes: types.length ? types : null,
          reason: input.reason,
          createdBy: actor.userId,
        })
        .returning();
      const period = { startsOn: input.startsOn, endsOn: input.endsOn };
      const scope = scopeLabel(types.length ? types : null);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'approval.delegation.create',
        entityType: 'approval_delegation',
        entityId: row!.id,
        summary: t`결재 위임 ${delegator.name} → ${delegate.name} (${fmtPeriod(period)}, ${scope})${onBehalf ? t` · 관리자 등록` : ''}`,
        data: {
          delegatorId,
          delegateId: input.delegateId,
          ...period,
          subjectTypes: types.length ? types : null,
          reason: input.reason,
        },
      });

      const pending = await this.pendingCount(tx, delegatorRoles, types, delegatorId);
      await queueMail(tx, {
        to: delegate.email,
        subject: () => t`[결재 위임] ${delegator.name}님의 결재를 대신 처리합니다 (${fmtPeriod(period)})`,
        body: () =>
          t`${delegator.name}님이 ${fmtPeriod(period)} 동안 결재를 위임했습니다${onBehalf ? t` (등록: ${actor.name})` : ''}.\n` +
          t`범위: ${scopeLabel(types.length ? types : null)}\n사유: ${input.reason}\n` +
          (pending ? t`지금 결재를 기다리는 문서: ${pending}건\n` : '') +
          t`\n기간 중에는 결재함에 대결할 문서가 함께 보입니다. 대결한 결재는 결재선에 위임자와 함께 기록되고 위임자에게 알려집니다.\n` +
          t`Claude 또는 ChatGPT에서 "결재함 보여줘"라고 요청하세요.`,
        relatedType: 'approval_delegation',
        relatedId: row!.id,
      });
      if (onBehalf) {
        await queueMail(tx, {
          to: delegator.email,
          subject: () =>
            t`[결재 위임] ${actor.name}님이 ${delegate.name}님에게 결재를 위임했습니다 (${fmtPeriod(period)})`,
          body: () =>
            t`범위: ${scopeLabel(types.length ? types : null)}\n사유: ${input.reason}\n\n위임 중에도 직접 결재할 수 있습니다. 위임을 끝내려면 결재함의 [결재 위임]에서 취소하세요.`,
          relatedType: 'approval_delegation',
          relatedId: row!.id,
        });
      }
      return this.get(row!.id, actor, tx);
    });
  }

  private async pendingCount(tx: DbOrTx, roleCodes: Set<string>, types: string[], delegatorId: string) {
    const filters: SQL[] = [
      eq(approvalRequests.status, 'pending'),
      eq(approvalSteps.status, 'pending'),
      inArray(approvalSteps.roleCode, [...roleCodes]),
      sql`${approvalRequests.requestedBy} is distinct from ${delegatorId}`,
    ];
    if (types.length) filters.push(inArray(approvalRequests.subjectType, types));
    const [row] = await tx
      .select({ n: count() })
      .from(approvalRequests)
      .innerJoin(approvalSteps, eq(approvalSteps.requestId, approvalRequests.id))
      .where(and(...filters));
    return row?.n ?? 0;
  }

  /** Ends a delegation now (or cancels a scheduled one): the delegator, the delegate or an admin. */
  async revoke(id: string, actor: Actor, now = new Date()): Promise<DelegationView> {
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(approvalDelegations)
        .where(eq(approvalDelegations.id, id))
        .for('update')
        .limit(1);
      if (!d) throw notFound(t`결재 위임`, id);
      const isParty = d.delegatorId === actor.userId || d.delegateId === actor.userId;
      if (!isParty && !actor.permissions.has('admin:users'))
        throw forbidden(t`이 위임을 취소할 권한이 없습니다.`);
      const status = delegationStatus(d, now);
      if (status === 'revoked' || status === 'ended') {
        throw invalidState(t`이미 ${DELEGATION_STATUS_LABELS[status]}된 위임입니다.`);
      }
      await tx
        .update(approvalDelegations)
        .set({ revokedAt: now, revokedBy: actor.userId, updatedAt: now })
        .where(eq(approvalDelegations.id, id));
      const view = await this.get(id, actor, tx);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'approval.delegation.revoke',
        entityType: 'approval_delegation',
        entityId: id,
        summary:
          status === 'scheduled'
            ? t`결재 위임 취소 ${view.delegator.name} → ${view.delegate.name} (${fmtPeriod(view)})`
            : t`결재 위임 종료 ${view.delegator.name} → ${view.delegate.name} (${fmtPeriod(view)})`,
        data: { status, decided: view.decided },
      });
      const others = [view.delegator, view.delegate].filter((p) => p.id !== actor.userId);
      for (const p of others) {
        await queueMail(tx, {
          to: p.email,
          subject: () =>
            status === 'scheduled'
              ? t`[결재 위임 취소] ${view.delegator.name} → ${view.delegate.name} (${fmtPeriod(view)})`
              : t`[결재 위임 종료] ${view.delegator.name} → ${view.delegate.name} (${fmtPeriod(view)})`,
          body: () =>
            status === 'scheduled'
              ? t`${actor.name}님이 위임을 취소했습니다. 이 위임으로 처리된 결재 ${view.decided}건은 그대로 유효합니다.`
              : t`${actor.name}님이 위임을 종료했습니다. 이 위임으로 처리된 결재 ${view.decided}건은 그대로 유효합니다.`,
          relatedType: 'approval_delegation',
          relatedId: id,
        });
      }
      return view;
    });
  }

  /** Console: every delegation, newest first. */
  async adminList(
    input: DelegationAdminListInput,
    actor: Actor,
    now = new Date(),
  ): Promise<Page<DelegationView>> {
    if (!actor.permissions.has('admin:users')) throw forbidden(t`권한이 없습니다 (admin:users)`);
    const a = this.delegatorUser;
    const b = this.delegateUser;
    const filters: SQL[] = [];
    if (input.status === 'revoked') filters.push(isNotNull(approvalDelegations.revokedAt));
    if (input.status === 'ended') {
      filters.push(isNull(approvalDelegations.revokedAt), lte(approvalDelegations.endsAt, now));
    }
    if (input.status === 'active') {
      filters.push(
        isNull(approvalDelegations.revokedAt),
        lte(approvalDelegations.startsAt, now),
        gt(approvalDelegations.endsAt, now),
      );
    }
    if (input.status === 'scheduled') {
      filters.push(isNull(approvalDelegations.revokedAt), gt(approvalDelegations.startsAt, now));
    }
    if (input.q) {
      const like = `%${input.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(or(ilike(a.name, like), ilike(a.email, like), ilike(b.name, like), ilike(b.email, like))!);
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, totals] = await Promise.all([
      this.baseQuery(this.db)
        .where(where)
        .orderBy(
          desc(approvalDelegations.startsAt),
          desc(approvalDelegations.createdAt),
          desc(approvalDelegations.id),
        )
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db
        .select({ n: count() })
        .from(approvalDelegations)
        .innerJoin(a, eq(a.id, approvalDelegations.delegatorId))
        .innerJoin(b, eq(b.id, approvalDelegations.delegateId))
        .where(where),
    ]);
    return {
      items: rows.map((r) => this.toView(r, actor, now)),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.n ?? 0,
    };
  }
}

function addDay(day: string) {
  return new Date(kstStart(day).getTime() + DAY_MS + KST_OFFSET_MS).toISOString().slice(0, 10);
}
