import {
  type Db,
  items,
  notificationPreferences,
  notifications,
  outboundMessages,
  poLines,
  purchaseOrders,
  suppliers,
  users,
} from '@zaidentia/db';
import { and, eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { agendaState } from '../src/modules/notifications/agenda.service.js';
import { digestCutoff } from '../src/modules/notifications/notification.service.js';
import { addDays, today } from '../src/modules/pricing/price.service.js';
import { queueMail, topicOf } from '../src/platform/mail.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

describe('notification helpers', () => {
  it('maps documents to topics and computes the digest cut-off', () => {
    expect(topicOf('approval')).toBe('approval');
    expect(topicOf('auction')).toBe('sourcing');
    expect(topicOf('purchase_order')).toBe('order');
    expect(topicOf('ppap')).toBe('quality');
    expect(topicOf('car')).toBe('performance');
    expect(topicOf('supplier_document')).toBe('onboarding');
    expect(topicOf('esg_response')).toBe('risk');
    expect(topicOf(undefined)).toBe('general');
    // 23:30 UTC is already the next day in Seoul.
    expect(digestCutoff(new Date('2026-03-09T23:30:00Z')).toISOString()).toBe('2026-03-09T23:00:00.000Z');
    expect(digestCutoff(new Date('2026-03-10T05:00:00Z')).toISOString()).toBe('2026-03-09T23:00:00.000Z');
    expect(agendaState(null, '2026-03-10')).toBe('none');
    expect(agendaState('2026-03-09', '2026-03-10')).toBe('overdue');
    expect(agendaState('2026-03-10', '2026-03-10')).toBe('today');
    expect(agendaState('2026-03-17', '2026-03-10')).toBe('soon');
    expect(agendaState('2026-03-18', '2026-03-10')).toBe('later');
  });
});

describeDb('Notifications, preferences, digest and agenda', () => {
  let db: Db;
  let services: Services;
  let buyer: Actor;
  let supplierUser: Actor;
  let supplierId: string;
  let buyerEmail: string;
  let supplierEmail: string;
  const run = Math.random().toString(36).slice(2, 7).toUpperCase();

  const emailOf = async (userId: string) =>
    (await db.select({ email: users.email }).from(users).where(eq(users.id, userId)))[0]!.email;
  const outboxTo = async (to: string) =>
    db.select().from(outboundMessages).where(eq(outboundMessages.toAddress, to));
  const inboxOf = async (userId: string) =>
    db.select().from(notifications).where(eq(notifications.userId, userId));

  beforeAll(async () => {
    ({ db } = await testDb());
    services = createServices(db);
    buyer = await makeActor(db);
    const [s] = await db
      .insert(suppliers)
      .values({
        code: `NT${run}`,
        name: `알림협력사 ${run}`,
        bizRegNo: bizRegNo(Math.floor(Math.random() * 1e8)),
        status: 'approved',
      })
      .returning();
    supplierId = s!.id;
    supplierUser = await makeActor(db, { supplierId, permissions: ['portal:access'], channel: 'portal' });
    buyerEmail = await emailOf(buyer.userId!);
    supplierEmail = await emailOf(supplierUser.userId!);
  });

  it('keeps every message to a user in the inbox and e-mails it by preference', async () => {
    await db.transaction(async (tx) => {
      await queueMail(tx, {
        to: buyerEmail.toUpperCase(),
        subject: '[결재 요청] 테스트',
        body: '본문',
        relatedType: 'approval',
        relatedId: crypto.randomUUID(),
      });
      // Not a user: only e-mailed.
      await queueMail(tx, { to: `outsider-${run}@example.com`, subject: '[초대]', body: '링크' });
    });
    const inbox = await inboxOf(buyer.userId!);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ topic: 'approval', email: 'immediate', title: '[결재 요청] 테스트' });
    expect(inbox[0]!.messageId).not.toBeNull();
    expect(await outboxTo(buyerEmail.toUpperCase())).toHaveLength(1);
    expect(await outboxTo(`outsider-${run}@example.com`)).toHaveLength(1);

    await services.notifications.setPreferences(
      {
        preferences: [
          { topic: 'order', email: 'digest' },
          { topic: 'quality', email: 'off' },
        ],
      },
      buyer,
    );
    const prefs = await services.notifications.preferences(buyer);
    expect(prefs.find((p) => p.topic === 'order')?.email).toBe('digest');
    expect(prefs.find((p) => p.topic === 'approval')?.email).toBe('immediate');
    await db.transaction(async (tx) => {
      await queueMail(tx, {
        to: buyerEmail,
        subject: '[발주 확인] PO',
        body: '…',
        relatedType: 'purchase_order',
      });
      await queueMail(tx, { to: buyerEmail, subject: '[부적합] NCR', body: '…', relatedType: 'ncr' });
    });
    const after = await inboxOf(buyer.userId!);
    expect(after.map((n) => n.email).sort()).toEqual(['digest', 'immediate', 'off']);
    // Neither the digest nor the "off" message was e-mailed on its own.
    expect(await outboxTo(buyerEmail)).toHaveLength(0);
  });

  it('lists, counts and marks only the caller’s own notifications', async () => {
    const list = await services.notifications.list({ unreadOnly: false, limit: 2 }, buyer);
    expect(list.items).toHaveLength(2);
    expect(list.unread).toBe(3);
    expect(list.next).not.toBeNull();
    const rest = await services.notifications.list(
      { unreadOnly: false, limit: 2, before: list.next! },
      buyer,
    );
    expect(rest.items).toHaveLength(1);
    expect(rest.next).toBeNull();

    // Someone else's id is ignored.
    const other = await makeActor(db);
    const mine = list.items[0]!.id;
    const r0 = await services.notifications.markRead({ ids: [mine] }, other);
    expect(r0.marked).toBe(0);
    const r1 = await services.notifications.markRead({ ids: [mine] }, buyer);
    expect(r1).toEqual({ marked: 1, unread: 2 });
    expect((await services.notifications.list({ unreadOnly: true, limit: 30 }, buyer)).items).toHaveLength(2);
    expect((await services.notifications.markRead({ all: true }, buyer)).unread).toBe(0);
  });

  it('limits supplier users to supplier topics', async () => {
    const prefs = await services.notifications.preferences(supplierUser);
    expect(prefs.map((p) => p.topic)).not.toContain('approval');
    await expect(
      services.notifications.setPreferences(
        { preferences: [{ topic: 'approval', email: 'off' }] },
        supplierUser,
      ),
    ).rejects.toThrow(/설정할 수 없습니다/);
  });

  it('sends one daily digest per user after 08:00 Seoul time', async () => {
    await services.notifications.setPreferences(
      { preferences: [{ topic: 'order', email: 'digest' }] },
      supplierUser,
    );
    await db.transaction(async (tx) => {
      for (const code of ['A', 'B']) {
        await queueMail(tx, {
          to: supplierEmail,
          subject: `[발주] PO-${code}`,
          body: '…',
          relatedType: 'purchase_order',
        });
      }
    });
    const tomorrow = addDays(today(), 1);
    const early = await services.notifications.sendDigests(new Date(`${tomorrow}T07:00:00+09:00`));
    expect(early).toEqual({ users: 0, notifications: 0 });
    const r = await services.notifications.sendDigests(new Date(`${tomorrow}T09:00:00+09:00`));
    expect(r.users).toBeGreaterThanOrEqual(2); // the buyer's earlier digest item as well
    const mails = await outboxTo(supplierEmail);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain('2건');
    expect(mails[0]!.body).toContain('[발주] PO-A');
    expect(mails[0]!.body).toContain('협력사 포털');
    expect(await outboxTo(buyerEmail)).toHaveLength(1);
    const again = await services.notifications.sendDigests(new Date(`${tomorrow}T10:00:00+09:00`));
    expect(again.notifications).toBe(0);
  });

  it('purges read notifications past retention', async () => {
    const old = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000);
    const rows = await db
      .insert(notifications)
      .values([
        {
          userId: supplierUser.userId!,
          topic: 'general',
          title: 'old read',
          body: '',
          email: 'none',
          readAt: old,
          createdAt: old,
        },
        {
          userId: supplierUser.userId!,
          topic: 'general',
          title: 'old unread',
          body: '',
          email: 'none',
          createdAt: old,
        },
      ])
      .returning({ id: notifications.id, title: notifications.title });
    expect(await services.notifications.purge()).toBeGreaterThanOrEqual(1);
    const left = await db
      .select({ title: notifications.title })
      .from(notifications)
      .where(
        inArray(
          notifications.id,
          rows.map((r) => r.id),
        ),
      );
    expect(left.map((l) => l.title)).toEqual(['old unread']);
  });

  it('builds the to-do list for the buyer and for the supplier', async () => {
    const now = today();
    const [item] = await db
      .insert(items)
      .values({ code: `NTI${run}`, name: '알림 품목', itemType: 'component', uom: 'EA' })
      .returning();
    const [po] = await db
      .insert(purchaseOrders)
      .values({
        code: `NTPO${run}`,
        supplierId,
        status: 'issued',
        currency: 'KRW',
        source: 'manual',
        ownerId: buyer.userId,
        ackDueDate: addDays(now, -1),
        issuedAt: new Date(),
        totalAmount: 2000,
      })
      .returning();
    await db.insert(poLines).values([
      // 10 days late, nothing received.
      {
        poId: po!.id,
        lineNo: 1,
        itemId: item!.id,
        qty: 10,
        uom: 'EA',
        unitPrice: 100,
        amount: 1000,
        needDate: addDays(now, -10),
      },
      // Due in three days.
      {
        poId: po!.id,
        lineNo: 2,
        itemId: item!.id,
        qty: 10,
        uom: 'EA',
        unitPrice: 100,
        amount: 1000,
        needDate: addDays(now, 3),
      },
    ]);

    const mine = await services.agenda.forActor({ days: 14, waitingOn: 'all' }, buyer);
    const ack = mine.items.find((i) => i.key === `po-ack:${po!.id}`)!;
    expect(ack).toMatchObject({ waitingOn: 'supplier', state: 'overdue', relatedType: 'purchase_order' });
    expect(ack.ask).toContain(`NTPO${run}`);
    expect(mine.items.find((i) => i.key === `po-late:${po!.id}`)).toMatchObject({
      count: 1,
      state: 'overdue',
    });
    expect(mine.items.find((i) => i.key === `po-due:${po!.id}`)).toMatchObject({ count: 1, state: 'soon' });
    // Overdue first.
    expect(mine.items[0]!.state).toBe('overdue');
    const onlyMine = await services.agenda.forActor({ days: 14, waitingOn: 'me' }, buyer);
    expect(onlyMine.items.some((i) => i.relatedId === po!.id)).toBe(false);

    const theirs = await services.agenda.forActor({ days: 14, waitingOn: 'all' }, supplierUser);
    expect(theirs.items.find((i) => i.key === `po-ack:${po!.id}`)).toMatchObject({
      waitingOn: 'me',
      title: '발주 확인',
      ask: null,
    });
    expect(theirs.items.find((i) => i.key === `po-late:${po!.id}`)?.waitingOn).toBe('me');
    expect(theirs.summary.overdue).toBeGreaterThanOrEqual(2);

    // Another supplier sees none of it.
    const [s2] = await db
      .insert(suppliers)
      .values({
        code: `NT2${run}`,
        name: `다른협력사 ${run}`,
        bizRegNo: bizRegNo(Math.floor(Math.random() * 1e8)),
        status: 'approved',
      })
      .returning();
    const stranger = await makeActor(db, {
      supplierId: s2!.id,
      permissions: ['portal:access'],
      channel: 'portal',
    });
    const none = await services.agenda.forActor({ days: 14, waitingOn: 'all' }, stranger);
    expect(none.items.some((i) => i.relatedId === po!.id)).toBe(false);
  });

  it('lets administrators see and retry undelivered mail', async () => {
    const admin = await makeActor(db, { permissions: ['admin:system'], channel: 'console' });
    await expect(services.notifications.outbox({ page: 1, pageSize: 10 }, buyer)).resolves.toBeDefined();
    await expect(
      services.notifications.outbox(
        { page: 1, pageSize: 10 },
        await makeActor(db, { permissions: ['masterdata:read'] }),
      ),
    ).rejects.toThrow(/admin:system/);
    const [m] = await db
      .insert(outboundMessages)
      .values({
        toAddress: `fail-${run}@example.com`,
        subject: '실패',
        body: '',
        status: 'failed',
        attempts: 5,
        lastError: 'boom',
      })
      .returning();
    const page = await services.notifications.outbox({ q: `fail-${run}`, page: 1, pageSize: 10 }, admin);
    expect(page.items).toHaveLength(1);
    expect(page.counts.failed).toBeGreaterThanOrEqual(1);
    expect(await services.notifications.retry(m!.id, admin)).toEqual({ id: m!.id, status: 'queued' });
    const [after] = await db.select().from(outboundMessages).where(eq(outboundMessages.id, m!.id));
    expect(after).toMatchObject({ status: 'queued', attempts: 0, lastError: null });
    await expect(services.notifications.retry(m!.id, admin)).rejects.toThrow(/다시 보낼 수 있습니다/);
    await db
      .delete(notificationPreferences)
      .where(
        and(eq(notificationPreferences.userId, buyer.userId!), eq(notificationPreferences.topic, 'order')),
      );
  });
});
