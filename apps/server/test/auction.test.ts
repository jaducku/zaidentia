import { auctions, outboundMessages, priceRecords, roles, suppliers, userRoles } from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { maxNextTotal } from '../src/modules/sourcing/auction.service.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

describeDb('Reverse auctions', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let manager: Actor;
  const run = Date.now() % 1e6;
  const item: Record<string, { id: string; code: string }> = {};
  const sup: Record<string, { id: string; name: string }> = {};
  const portal: Record<string, Actor> = {};

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db);
    manager = await makeActor(db, { permissions: ['rfx:read', 'approval:act'] });
    const [role] = await db.select().from(roles).where(eq(roles.code, 'purchasing_manager'));
    await db.insert(userRoles).values({ userId: manager.userId!, roleId: role!.id });
    for (const key of ['HSG', 'SHF']) {
      const it = await svc.items.create(
        { name: `${key}-${run}`, itemType: 'component', uom: 'EA', attributes: {} } as never,
        buyer,
      );
      item[key] = { id: it.id, code: it.code };
    }
    for (const [i, key] of ['A1', 'A2', 'A3', 'A4'].entries()) {
      const s = await svc.suppliers.create(
        {
          name: `${key}-${run}`,
          bizRegNo: bizRegNo(run * 10 + i + 900),
          contacts: [],
          categoryIds: [],
        } as never,
        buyer,
      );
      await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s.id));
      sup[key] = { id: s.id, name: s.name };
      portal[key] = await makeActor(db, {
        supplierId: s.id,
        permissions: ['portal:access'],
        channel: 'portal',
      });
    }
  });

  it('computes the next allowed total from the decrement', () => {
    expect(maxNextTotal(1_000_000, 'percent', 0.5)).toBe(995_000);
    expect(maxNextTotal(1_000, 'amount', 10)).toBe(990);
    expect(maxNextTotal(333.33, 'percent', 1)).toBe(329.99);
  });

  it('runs an auction from an RFQ: rules, ranking, soft close, award and prices', async () => {
    // A sealed RFQ first; A3 quotes only one line, so it is not taken over into the auction.
    const rfx = await svc.rfx.create(
      {
        rfxType: 'rfq',
        title: '하우징·샤프트',
        dueAt: inMinutes(60).toISOString(),
        currency: 'KRW',
        lines: [
          { itemId: item.HSG!.id, qty: 100, targetPrice: 9000 },
          { itemId: item.SHF!.id, qty: 200 },
        ],
        supplierIds: [sup.A1!.id, sup.A2!.id, sup.A3!.id],
        supplierCodes: [],
        inviteAvl: false,
      } as never,
      buyer,
    );
    await svc.rfx.publish(rfx.id, buyer);
    const [l1, l2] = rfx.lines;
    const quote = (p1: number, p2?: number) => ({
      lines: [
        { lineId: l1!.id, noBid: false, unitPrice: p1 },
        p2 === undefined ? { lineId: l2!.id, noBid: true } : { lineId: l2!.id, noBid: false, unitPrice: p2 },
      ],
    });
    await svc.rfx.portalSubmitQuote(rfx.id, quote(10_000, 2_000) as never, portal.A1!); // 1,400,000
    await svc.rfx.portalSubmitQuote(rfx.id, quote(9_800, 2_200) as never, portal.A2!); // 1,420,000
    await svc.rfx.portalSubmitQuote(rfx.id, quote(9_000) as never, portal.A3!);
    await svc.rfx.open(rfx.id, buyer);

    await expect(
      svc.auctions.create(
        { title: 'x', fromRfxId: rfx.id, startsAt: inMinutes(-5).toISOString() } as never,
        buyer,
      ),
    ).rejects.toThrow(/지금 이후/);
    const draft = await svc.auctions.create(
      {
        title: '하우징·샤프트 역경매',
        fromRfxId: rfx.id,
        startsAt: inMinutes(10).toISOString(),
        durationMinutes: 30,
        visibility: 'rank',
        decrementType: 'percent',
        decrementValue: 0.5,
        extensionMinutes: 3,
        maxExtensions: 2,
        lines: [],
        supplierIds: [],
        supplierCodes: [],
        currency: 'KRW',
      } as never,
      buyer,
    );
    expect(draft.status).toBe('draft');
    expect(draft.rfx?.code).toBe(rfx.code);
    expect(draft.lines.map((l) => l.qty)).toEqual([100, 200]);
    expect(draft.ranking.map((r) => r.name).sort()).toEqual([sup.A1!.name, sup.A2!.name].sort());
    expect(draft.baselineTotal).toBe(1_400_000);
    expect(draft.ceilingTotal).toBe(1_400_000);
    // Drafts are invisible in the portal.
    await expect(svc.auctions.portalGet(draft.id, portal.A1!)).rejects.toThrow();

    const pub = await svc.auctions.publish(draft.id, buyer);
    expect(pub.status).toBe('scheduled');
    const invites = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, 'auction'), eq(outboundMessages.relatedId, draft.id)));
    expect(invites.length).toBe(2);
    await expect(svc.auctions.portalGet(draft.id, portal.A3!)).rejects.toThrow(/찾을 수 없/);

    // Before the start: rules can be accepted but nobody can bid.
    const bid = (p1: number, p2: number) => ({
      lines: [
        { lineId: draft.lines[0]!.id, unitPrice: p1 },
        { lineId: draft.lines[1]!.id, unitPrice: p2 },
      ],
    });
    await svc.auctions.portalAccept(draft.id, portal.A1!);
    await expect(svc.auctions.portalBid(draft.id, bid(9_000, 2_000), portal.A1!)).rejects.toThrow(/시작 전/);

    // Start it (the clock, as the worker would).
    await db
      .update(auctions)
      .set({ startsAt: inMinutes(-1) })
      .where(eq(auctions.id, draft.id));
    expect((await svc.auctions.tick()).started).toBeGreaterThanOrEqual(1);
    expect((await svc.auctions.detail(draft.id, buyer)).status).toBe('running');

    await expect(svc.auctions.portalBid(draft.id, bid(9_000, 2_000), portal.A2!)).rejects.toThrow(/동의/);
    await svc.auctions.portalAccept(draft.id, portal.A2!);
    await expect(
      svc.auctions.portalBid(draft.id, { lines: [{ lineId: draft.lines[0]!.id, unitPrice: 1 }] }, portal.A1!),
    ).rejects.toThrow(/모든 라인/);
    await expect(svc.auctions.portalBid(draft.id, bid(10_000, 2_500), portal.A1!)).rejects.toThrow(/시작가/);

    let v = await svc.auctions.portalBid(draft.id, bid(9_800, 1_950), portal.A1!); // 1,370,000
    expect(v).toMatchObject({ myBest: 1_370_000, myRank: 1, bestTotal: null, maxNextTotal: 1_363_150 });
    await expect(svc.auctions.portalBid(draft.id, bid(9_800, 1_940), portal.A1!)).rejects.toThrow(
      /최소 0.5%/,
    );
    await svc.auctions.portalBid(draft.id, bid(9_500, 2_000), portal.A2!); // 1,350,000
    v = await svc.auctions.portalGet(draft.id, portal.A1!);
    expect(v).toMatchObject({ myRank: 2, bidderCount: 2, bestTotal: null });
    expect(JSON.stringify(v)).not.toContain(sup.A2!.name);
    expect(JSON.stringify(v)).not.toContain('targetPrice');

    // Soft close: a bid inside the last 3 minutes moves the end; at most twice.
    await db
      .update(auctions)
      .set({ endsAt: inMinutes(1) })
      .where(eq(auctions.id, draft.id));
    await svc.auctions.portalBid(draft.id, bid(9_400, 1_950), portal.A1!); // 1,330,000
    let d = await svc.auctions.detail(draft.id, buyer);
    expect(d.extensionCount).toBe(1);
    expect(Date.parse(d.endsAt)).toBeGreaterThan(Date.now() + 2.5 * 60_000);
    expect(d.ranking[0]).toMatchObject({ name: sup.A1!.name, rank: 1, bestTotal: 1_330_000, bidCount: 2 });
    expect(d.savings.vsBaselinePct).toBe(5);
    expect(d.lines[0]!.leaderUnitPrice).toBe(9_400);

    // Close by the clock.
    await db
      .update(auctions)
      .set({ endsAt: inMinutes(-0.1) })
      .where(eq(auctions.id, draft.id));
    await expect(svc.auctions.portalBid(draft.id, bid(9_000, 1_900), portal.A2!)).rejects.toThrow(/종료/);
    expect((await svc.auctions.tick()).closed).toBeGreaterThanOrEqual(1);
    d = await svc.auctions.detail(draft.id, buyer);
    expect(d.status).toBe('closed');

    // Award to the leader → approval → prices from the winning bid.
    await expect(
      svc.auctions.proposeAward({ auctionId: draft.id, supplierId: sup.A3!.id, reason: '테스트' }, buyer),
    ).rejects.toThrow(/입찰하지 않은/);
    const proposed = await svc.auctions.proposeAward(
      { auctionId: draft.id, supplierId: sup.A1!.id, reason: '1위, 기준 대비 5% 절감' },
      buyer,
    );
    expect(proposed.status).toBe('awarding');
    const approval = await svc.approvals.get(proposed.approval!.id, buyer);
    expect(approval.subjectType).toBe('auction_award');
    expect(approval.steps.map((s) => s.roleCode)).toEqual(['purchasing_manager']);
    expect((approval.snapshot as { savingVsBaselinePct: number }).savingVsBaselinePct).toBe(5);
    await svc.approvals.decide({ requestId: approval.id, decision: 'approve' }, manager);

    expect((await svc.auctions.detail(draft.id, buyer)).status).toBe('awarded');
    const prices = await db.select().from(priceRecords).where(eq(priceRecords.auctionId, draft.id));
    expect(prices.map((p) => [p.itemId, p.unitPrice, p.source, p.supplierId])).toEqual(
      expect.arrayContaining([
        [item.HSG!.id, 9_400, 'auction', sup.A1!.id],
        [item.SHF!.id, 1_950, 'auction', sup.A1!.id],
      ]),
    );
    const listed = await svc.prices.list({ itemId: item.HSG!.id, page: 1, pageSize: 10 }, buyer);
    expect(listed.items[0]!.auction?.code).toBe(draft.code);
    expect((await svc.auctions.portalGet(draft.id, portal.A1!)).result).toEqual({ awarded: true });
    expect((await svc.auctions.portalGet(draft.id, portal.A2!)).result).toEqual({ awarded: false });
    expect((await svc.auctions.portalList(portal.A2!)).find((x) => x.id === draft.id)?.result).toBe(
      'not_awarded',
    );
  });

  it('needs two approved suppliers and can be extended or cancelled', async () => {
    const one = await svc.auctions.create(
      {
        title: '단독',
        lines: [{ itemId: item.HSG!.id, qty: 10 }],
        supplierIds: [sup.A4!.id],
        supplierCodes: [],
        startsAt: inMinutes(30).toISOString(),
        durationMinutes: 20,
        currency: 'KRW',
        visibility: 'price',
        decrementType: 'amount',
        decrementValue: 100,
        extensionMinutes: 0,
        maxExtensions: 0,
      } as never,
      buyer,
    );
    expect(one.ceilingTotal).toBeNull();
    await expect(svc.auctions.publish(one.id, buyer)).rejects.toThrow(/2곳 이상/);
    const updated = await svc.auctions.update(
      { auctionId: one.id, supplierIds: [sup.A4!.id, sup.A3!.id], ceilingTotal: 100_000 },
      buyer,
    );
    expect(updated.supplierCount).toBe(2);
    await svc.auctions.publish(one.id, buyer);
    await expect(svc.auctions.update({ auctionId: one.id, title: '변경' }, buyer)).rejects.toThrow(/작성중/);

    const ext = await svc.auctions.extend(
      { auctionId: one.id, minutes: 15, reason: '협력사 접속 장애' },
      buyer,
    );
    expect(Date.parse(ext.endsAt) - Date.parse(ext.startsAt)).toBe(35 * 60_000);

    // Price visibility: the best total is shown to everyone.
    await db
      .update(auctions)
      .set({ startsAt: inMinutes(-1) })
      .where(eq(auctions.id, one.id));
    await svc.auctions.portalAccept(one.id, portal.A4!);
    await svc.auctions.portalBid(
      one.id,
      { lines: [{ lineId: one.lines[0]!.id, unitPrice: 9_000 }] },
      portal.A4!,
    );
    await expect(
      svc.auctions.portalBid(one.id, { lines: [{ lineId: one.lines[0]!.id, unitPrice: 8_995 }] }, portal.A4!),
    ).rejects.toThrow(/89,900/);
    await svc.auctions.portalAccept(one.id, portal.A3!);
    expect((await svc.auctions.portalGet(one.id, portal.A3!)).bestTotal).toBe(90_000);

    const reader = await makeActor(db, { permissions: ['rfx:read'] });
    await expect(svc.auctions.cancel({ auctionId: one.id, reason: '권한 없음' }, reader)).rejects.toThrow(
      /권한/,
    );
    const cancelled = await svc.auctions.cancel({ auctionId: one.id, reason: '사양 변경' }, buyer);
    expect(cancelled.status).toBe('cancelled');
    await expect(
      svc.auctions.portalBid(one.id, { lines: [{ lineId: one.lines[0]!.id, unitPrice: 8_000 }] }, portal.A3!),
    ).rejects.toThrow(/종료/);
  });
});
