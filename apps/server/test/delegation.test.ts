import { randomUUID } from 'node:crypto';
import {
  approvalSteps,
  auditEvents,
  type Db,
  outboundMessages,
  roles,
  userRoles,
  users,
} from '@zaidentia/db';
import type { Permission } from '@zaidentia/shared';
import { and, eq, like } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { ApprovalService } from '../src/modules/approvals/approval.service.js';
import {
  activeDelegationsFor,
  DelegationService,
  delegationStatus,
  kstToday,
} from '../src/modules/approvals/delegation.service.js';
import { AgendaService } from '../src/modules/notifications/agenda.service.js';
import { addDays } from '../src/modules/pricing/price.service.js';
import { describeDb, makeActor, testDb } from './helpers.js';

describe('delegation helpers', () => {
  it('derives the status from the period', () => {
    const now = new Date('2026-03-10T03:00:00Z');
    const at = (iso: string) => new Date(iso);
    const base = {
      startsAt: at('2026-03-09T15:00:00Z'),
      endsAt: at('2026-03-11T15:00:00Z'),
      revokedAt: null,
    };
    expect(delegationStatus(base, now)).toBe('active');
    expect(delegationStatus({ ...base, startsAt: at('2026-03-10T15:00:00Z') }, now)).toBe('scheduled');
    expect(delegationStatus({ ...base, endsAt: at('2026-03-10T03:00:00Z') }, now)).toBe('ended');
    expect(delegationStatus({ ...base, revokedAt: now }, now)).toBe('revoked');
    expect(kstToday(new Date('2026-03-09T15:30:00Z'))).toBe('2026-03-10');
  });
});

describeDb('Approval delegation (대결)', () => {
  let db: Db;
  let approvals: ApprovalService;
  let delegations: DelegationService;
  let agenda: AgendaService;
  let requester: Actor;
  let manager: Actor;
  let manager2: Actor;
  let exec: Actor;
  let deputy: Actor;
  let outsider: Actor;
  let admin: Actor;
  const today = kstToday();

  const withRole = async (perms: Permission[], code: string | null) => {
    const actor = await makeActor(db, { permissions: perms });
    if (code) {
      const [role] = await db.select().from(roles).where(eq(roles.code, code));
      await db.insert(userRoles).values({ userId: actor.userId!, roleId: role!.id });
    }
    return actor;
  };
  const emailOf = async (a: Actor) =>
    (await db.select({ email: users.email }).from(users).where(eq(users.id, a.userId!)))[0]!.email;
  const mailsTo = async (a: Actor, subject: string) =>
    db
      .select()
      .from(outboundMessages)
      .where(
        and(eq(outboundMessages.toAddress, await emailOf(a)), like(outboundMessages.subject, `${subject}%`)),
      );
  const submit = (by: Actor, amount = 200_000_000) =>
    db.transaction((tx) =>
      approvals.submit(
        tx,
        {
          subjectType: 'purchase_order',
          subjectId: randomUUID(),
          title: `위임 테스트 발주 ${Math.random().toString(36).slice(2, 6)}`,
          snapshot: {},
          amount,
          currency: 'KRW',
        },
        by,
      ),
    );
  const code = (e: unknown) => (e as { code?: string }).code;

  beforeAll(async () => {
    ({ db } = await testDb());
    approvals = new ApprovalService(db);
    approvals.register('purchase_order', { onApproved: async () => {}, onClosed: async () => {} });
    delegations = new DelegationService(db);
    agenda = new AgendaService(db);
    requester = await withRole(['rfx:read', 'po:read'], 'buyer');
    manager = await withRole(['rfx:read', 'approval:act'], 'purchasing_manager');
    manager2 = await withRole(['rfx:read', 'approval:act'], 'purchasing_manager');
    exec = await withRole(['rfx:read', 'approval:act'], 'executive');
    deputy = await withRole(['rfx:read', 'po:read'], 'buyer');
    outsider = await withRole(['masterdata:read'], null);
    admin = await withRole(['admin:users'], 'system_admin');
  });

  it('validates who can delegate to whom, and when', async () => {
    const base = { delegateId: deputy.userId!, startsOn: today, endsOn: today, reason: '휴가' };
    await expect(delegations.create(base, requester)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(delegations.create({ ...base, delegateId: manager.userId! }, manager)).rejects.toMatchObject(
      {
        code: 'VALIDATION',
      },
    );
    await expect(
      delegations.create({ ...base, startsOn: addDays(today, -1) }, manager),
    ).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    await expect(delegations.create({ ...base, endsOn: addDays(today, 90) }, manager)).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    await expect(delegations.create({ ...base, subjectTypes: ['nope'] }, manager)).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    // The delegate must be able to use the approval screens.
    await expect(
      delegations.create({ ...base, delegateId: outsider.userId! }, manager),
    ).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    // Only an administrator registers a delegation for someone else.
    await expect(delegations.create({ ...base, delegatorId: exec.userId! }, manager2)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('lets the delegate decide for the approver, recorded and reported as 대결', async () => {
    const d = await delegations.create(
      { delegateId: deputy.userId!, startsOn: today, endsOn: addDays(today, 2), reason: '연차 휴가' },
      manager,
    );
    expect(d).toMatchObject({ status: 'active', days: 3, scopeLabel: '모든 결재', canRevoke: true });
    expect(await mailsTo(deputy, '[결재 위임]')).toHaveLength(1);
    // One delegation per approver at a time.
    await expect(
      delegations.create(
        {
          delegateId: requester.userId!,
          startsOn: addDays(today, 1),
          endsOn: addDays(today, 5),
          reason: '중복',
        },
        manager,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const req = await submit(requester);
    expect((await mailsTo(deputy, '[결재 요청·대결]')).some((m) => m.relatedId === req.id)).toBe(true);

    const inbox = await approvals.list({ box: 'inbox', page: 1, pageSize: 100 }, deputy);
    const mine = inbox.items.find((a) => a.id === req.id);
    expect(mine).toMatchObject({ canDecide: true });
    expect(mine!.actingFor).toBeTruthy();
    const todo = await agenda.forActor({ days: 14, waitingOn: 'all' }, deputy);
    expect(todo.items.find((i) => i.relatedId === req.id)).toMatchObject({ title: '대결', waitingOn: 'me' });

    const after = await approvals.decide(
      { requestId: req.id, decision: 'approve', comment: '대결 승인' },
      deputy,
    );
    expect(after.steps[0]).toMatchObject({ status: 'approved', onBehalfOf: manager.name });
    expect(after.steps[1]!.status).toBe('pending');
    const [step] = await db.select().from(approvalSteps).where(eq(approvalSteps.requestId, req.id));
    expect(step).toMatchObject({ decidedBy: deputy.userId, onBehalfOf: manager.userId, delegationId: d.id });
    expect((await mailsTo(manager, '[대결 승인]')).some((m) => m.relatedId === req.id)).toBe(true);
    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, req.id), eq(auditEvents.action, 'approval.approve')));
    expect(audit!.summary).toContain('대결');

    // The executive delegates to the same deputy, but one person's hand signs one step only.
    await delegations.create(
      {
        delegateId: deputy.userId!,
        startsOn: today,
        endsOn: today,
        reason: '출장',
        subjectTypes: ['purchase_order'],
      },
      exec,
    );
    const view = await approvals.get(req.id, deputy);
    expect(view.canDecide).toBe(false);
    await expect(approvals.decide({ requestId: req.id, decision: 'approve' }, deputy)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    // The approvers keep their own authority during the delegation.
    const done = await approvals.decide({ requestId: req.id, decision: 'approve' }, exec);
    expect(done.status).toBe('approved');
    expect((await delegations.get(d.id, manager)).decided).toBe(1);
  });

  it("never decides the approver's own request or one outside the scope", async () => {
    // The manager submits: their deputy may not approve it for them, another manager may.
    const own = await submit(manager, 10_000_000);
    const inbox = await approvals.list({ box: 'inbox', page: 1, pageSize: 100 }, deputy);
    expect(inbox.items.some((a) => a.id === own.id)).toBe(false);
    await expect(approvals.decide({ requestId: own.id, decision: 'approve' }, deputy)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect((await approvals.get(own.id, manager2)).canDecide).toBe(true);

    // The executive's delegation covers orders only, not contracts.
    const scoped = (await activeDelegationsFor(db, deputy.userId)).find((d) => d.principalId === exec.userId);
    expect(scoped?.subjectTypes).toEqual(['purchase_order']);
  });

  it('ends when revoked or when the delegator leaves, and admins can register one', async () => {
    const mine = await delegations.mine(deputy);
    expect(mine.received.length).toBeGreaterThanOrEqual(2);
    expect(mine.canDelegate).toBe(false);
    for (const d of mine.received.filter((x) => x.status === 'active')) {
      const v = await delegations.revoke(d.id, deputy);
      expect(v.status).toBe('revoked');
      await expect(delegations.revoke(d.id, deputy)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    }
    expect(await activeDelegationsFor(db, deputy.userId)).toEqual([]);
    await expect(approvals.list({ box: 'inbox', page: 1, pageSize: 20 }, deputy)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect((await mailsTo(manager, '[결재 위임 종료]')).length).toBe(1);

    // Scheduled delegations give no authority yet.
    const later = await delegations.create(
      { delegateId: deputy.userId!, startsOn: addDays(today, 3), endsOn: addDays(today, 4), reason: '교육' },
      manager,
    );
    expect(later.status).toBe('scheduled');
    expect(await activeDelegationsFor(db, deputy.userId)).toEqual([]);
    await expect(delegations.revoke(later.id, outsider)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // An administrator registers one for an absent approver; the approver is told.
    const byAdmin = await delegations.create(
      {
        delegatorId: manager2.userId!,
        delegateId: deputy.userId!,
        startsOn: today,
        endsOn: today,
        reason: '병가',
      },
      admin,
    );
    expect(byAdmin.createdBy).toBe(admin.name);
    expect((await mailsTo(manager2, '[결재 위임]')).length).toBe(1);
    expect((await activeDelegationsFor(db, deputy.userId)).map((d) => d.principalId)).toEqual([
      manager2.userId,
    ]);

    // A disabled delegator's authority lapses with them.
    await db.update(users).set({ status: 'disabled' }).where(eq(users.id, manager2.userId!));
    expect(await activeDelegationsFor(db, deputy.userId)).toEqual([]);
    await db.update(users).set({ status: 'active' }).where(eq(users.id, manager2.userId!));

    const page = await delegations.adminList({ status: 'scheduled', page: 1, pageSize: 100 }, admin);
    expect(page.items.some((d) => d.id === later.id)).toBe(true);
    await expect(delegations.adminList({ page: 1, pageSize: 10 }, manager)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(code(await delegations.revoke(byAdmin.id, admin).catch((e) => e))).toBeUndefined();
  });
});
