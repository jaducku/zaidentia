import { priceRecords, roles, suppliers, userRoles } from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { addDays, today } from '../src/modules/pricing/price.service.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

describeDb('Price master and cost breakdowns', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let manager: Actor;
  const run = Date.now() % 1e6;
  const item: Record<string, { id: string; code: string }> = {};
  const sup: Record<string, { id: string; code: string; name: string }> = {};
  const portal: Record<string, Actor> = {};

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db);
    manager = await makeActor(db, { permissions: ['rfx:read', 'approval:act'] });
    const [role] = await db.select().from(roles).where(eq(roles.code, 'purchasing_manager'));
    await db.insert(userRoles).values({ userId: manager.userId!, roleId: role!.id });
    for (const key of ['PLT', 'CVR']) {
      const it = await svc.items.create(
        { name: `${key}-${run}`, itemType: 'component', uom: 'EA', attributes: {} } as never,
        buyer,
      );
      item[key] = { id: it.id, code: it.code };
    }
    for (const [i, key] of ['P1', 'P2', 'P3'].entries()) {
      const s = await svc.suppliers.create(
        {
          name: `${key}-${run}`,
          bizRegNo: bizRegNo(run * 10 + i + 700),
          contacts: [],
          categoryIds: [],
        } as never,
        buyer,
      );
      await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s.id));
      sup[key] = { id: s.id, code: s.code, name: s.name };
      portal[key] = await makeActor(db, {
        supplierId: s.id,
        permissions: ['portal:access'],
        channel: 'portal',
      });
    }
  });

  it('keeps one active price per item, supplier, currency and tier with history', async () => {
    const base = { itemId: item.PLT!.id, supplierId: sup.P1!.id, currency: 'KRW', minQty: 0 } as const;
    const t = today();
    const a = await svc.prices.set(
      { ...base, unitPrice: 1000, validFrom: addDays(t, -200), reason: '연간 단가' } as never,
      buyer,
    );
    expect(a.state).toBe('current');
    expect(a.uom).toBe('EA');
    // A new price from 100 days ago closes the old one the day before.
    const b = await svc.prices.set(
      { ...base, unitPrice: 950, validFrom: addDays(t, -100), reason: '원자재 인하' } as never,
      buyer,
    );
    const aNow = await svc.prices.get(a.id, buyer);
    expect(aNow.validTo).toBe(addDays(t, -101));
    expect(aNow.state).toBe('expired');
    // Re-entering a price with the same start supersedes it.
    const c = await svc.prices.set(
      { ...base, unitPrice: 940, validFrom: addDays(t, -100), reason: '정정' } as never,
      buyer,
    );
    expect((await svc.prices.get(b.id, buyer)).state).toBe('superseded');
    // A quantity tier is a separate price and leaves the base price alone.
    await svc.prices.set(
      { ...base, minQty: 1000, unitPrice: 900, validFrom: t, reason: '물량 할인' } as never,
      buyer,
    );
    expect((await svc.prices.get(c.id, buyer)).state).toBe('current');

    const current = await svc.prices.list({ itemId: item.PLT!.id, page: 1, pageSize: 50 }, buyer);
    expect(current.items.map((p) => p.unitPrice).sort()).toEqual([900, 940]);
    const history = await svc.prices.list(
      {
        itemCode: item.PLT!.code,
        states: ['current', 'future', 'expired', 'superseded', 'cancelled'],
        page: 1,
        pageSize: 50,
      },
      buyer,
    );
    expect(history.total).toBe(4);
    const past = await svc.prices.list(
      { itemId: item.PLT!.id, asOf: addDays(t, -150), states: ['current'], page: 1, pageSize: 50 },
      buyer,
    );
    expect(past.items.map((p) => p.unitPrice)).toEqual([1000]);

    // Ending: a current price gets an end date; a future price ended before it starts is cancelled.
    const ended = await svc.prices.end(
      { priceId: c.id, validTo: addDays(t, 10), reason: '단가 재협상 예정' },
      buyer,
    );
    expect(ended.daysToExpiry).toBe(10);
    const expiring = await svc.prices.list(
      { itemId: item.PLT!.id, expiringWithinDays: 30, page: 1, pageSize: 50 },
      buyer,
    );
    expect(expiring.items.map((p) => p.id)).toEqual([c.id]);
    const future = await svc.prices.set(
      {
        ...base,
        supplierId: sup.P2!.id,
        unitPrice: 930,
        validFrom: addDays(t, 30),
        reason: '신규 협력사',
      } as never,
      buyer,
    );
    expect(future.state).toBe('future');
    const cancelled = await svc.prices.end({ priceId: future.id, validTo: t, reason: '협상 결렬' }, buyer);
    expect(cancelled.state).toBe('cancelled');
    await expect(svc.prices.end({ priceId: future.id, validTo: t, reason: '다시' }, buyer)).rejects.toThrow(
      /취소/,
    );

    // Permission and validation.
    const reader = await makeActor(db, { permissions: ['price:read'] });
    await expect(
      svc.prices.set({ ...base, unitPrice: 1, validFrom: t, reason: '권한 없음' } as never, reader),
    ).rejects.toThrow(/권한/);
    await expect(
      svc.prices.set(
        { ...base, unitPrice: 1, validFrom: t, uom: 'NOPE', reason: '단위 오류' } as never,
        buyer,
      ),
    ).rejects.toThrow(/단위/);
  });

  it('collects cost breakdowns, compares them with the should-cost and records awarded prices', async () => {
    const should = await svc.prices.setShouldCost(
      {
        itemCode: item.CVR!.code,
        currency: 'KRW',
        lines: [
          { category: 'material', name: 'SPCC 1.2t', qty: 0.4, unit: 'kg', unitCost: 1500, amount: 600 },
          { category: 'process', name: '프레스 2공정', amount: 250 },
          { category: 'overhead', name: '관리비', amount: 50 },
          { category: 'profit', name: '이윤', amount: 100 },
        ],
        basis: '2026-11 철강 시세',
      },
      buyer,
    );
    expect(should.total).toBe(1000);
    expect(should.totals).toEqual({ material: 600, process: 250, overhead: 50, profit: 100 });
    // An existing price from another supplier is shown as the current price in the comparison.
    await svc.prices.set(
      {
        itemId: item.CVR!.id,
        supplierId: sup.P3!.id,
        currency: 'KRW',
        minQty: 0,
        unitPrice: 1200,
        validFrom: addDays(today(), -30),
        reason: '기존 거래',
      } as never,
      buyer,
    );

    const rfx = await svc.rfx.create(
      {
        rfxType: 'rfq',
        title: '커버 견적',
        dueAt: inHours(24),
        currency: 'KRW',
        sealed: true,
        costBreakdown: 'required',
        lines: [{ itemId: item.CVR!.id, qty: 1000, targetPrice: 1000 }],
        supplierIds: [sup.P1!.id, sup.P2!.id],
        supplierCodes: [],
        inviteAvl: false,
      } as never,
      buyer,
    );
    expect(rfx.costBreakdown).toBe('required');
    await svc.rfx.publish(rfx.id, buyer);
    const lineId = rfx.lines[0]!.id;
    expect((await svc.rfx.portalGet(rfx.id, portal.P1!)).costBreakdown).toBe('required');

    await expect(
      svc.rfx.portalSubmitQuote(
        rfx.id,
        { lines: [{ lineId, noBid: false, unitPrice: 950 }] } as never,
        portal.P1!,
      ),
    ).rejects.toThrow(/원가 내역을 입력/);
    const mismatch = {
      lines: [
        {
          lineId,
          noBid: false,
          unitPrice: 950,
          costBreakdown: { lines: [{ category: 'material', name: '소재', amount: 500 }] },
        },
      ],
    };
    await expect(svc.rfx.portalSubmitQuote(rfx.id, mismatch as never, portal.P1!)).rejects.toThrow(
      /다릅니다/,
    );
    const cost = (m: number, p: number, o: number, pr: number) => ({
      lines: [
        { category: 'material', name: '소재', amount: m },
        { category: 'process', name: '가공', amount: p },
        { category: 'overhead', name: '관리비', amount: o },
        { category: 'profit', name: '이윤', amount: pr },
      ],
    });
    await svc.rfx.portalSubmitQuote(
      rfx.id,
      { lines: [{ lineId, noBid: false, unitPrice: 950, costBreakdown: cost(580, 240, 50, 80) }] } as never,
      portal.P1!,
    );
    await svc.rfx.portalSubmitQuote(
      rfx.id,
      { lines: [{ lineId, noBid: false, unitPrice: 1100, costBreakdown: cost(600, 330, 50, 120) }] } as never,
      portal.P2!,
    );
    const mine = await svc.rfx.portalGet(rfx.id, portal.P1!);
    expect(mine.myQuotes[0]!.lines[0]!.costBreakdown).toHaveLength(4);
    // Sealed: the buyer cannot read breakdowns before opening.
    await expect(svc.rfx.costDetail(rfx.id, lineId, buyer)).rejects.toThrow();

    await svc.rfx.open(rfx.id, buyer);
    const cmp = await svc.rfx.compare(rfx.id, buyer);
    const line = cmp.lines[0]!;
    expect(line.shouldCost).toBe(1000);
    expect(line.currentPrice).toMatchObject({ unitPrice: 1200, supplierName: sup.P3!.name });
    const cell = (k: string) => line.cells.find((c) => c.supplierId === sup[k]!.id)!;
    expect(cell('P1').vsShouldCostPct).toBe(-5);
    expect(cell('P2').vsShouldCostPct).toBe(10);
    expect(cell('P1').hasCostBreakdown).toBe(true);

    const detail = await svc.rfx.costDetail(rfx.id, lineId, buyer);
    expect(detail.shouldCost?.total).toBe(1000);
    expect(detail.suppliers.map((s) => s.name)).toEqual([sup.P1!.name, sup.P2!.name]);
    expect(detail.suppliers[1]!.categoryDiffPct).toMatchObject({ material: 0, process: 32, profit: 20 });

    // Award → approval → the price master holds the awarded price from today.
    const proposed = await svc.rfx.proposeAward(
      { rfxId: rfx.id, awards: [{ lineId, supplierId: sup.P1!.id }], reason: '최저가, 원가 적정' },
      buyer,
    );
    const approval = await svc.approvals.get(proposed.approval!.id, buyer);
    const snap = approval.snapshot as {
      lines: Array<{ currentPrice: number | null; shouldCost: number | null }>;
    };
    expect(snap.lines[0]).toMatchObject({ currentPrice: 1200, shouldCost: 1000 });
    await svc.approvals.decide({ requestId: approval.id, decision: 'approve' }, manager);

    const [awarded] = await db
      .select()
      .from(priceRecords)
      .where(and(eq(priceRecords.itemId, item.CVR!.id), eq(priceRecords.supplierId, sup.P1!.id)));
    expect(awarded).toMatchObject({
      unitPrice: 950,
      source: 'rfx',
      rfxId: rfx.id,
      validFrom: today(),
      status: 'active',
    });
    const lowest = await svc.prices.currentLowest(db, [item.CVR!.id], 'KRW');
    expect(lowest.get(item.CVR!.id)?.unitPrice).toBe(950);

    // Suppliers see their own prices, without internal notes.
    const own = await svc.prices.portalList(portal.P1!);
    const p = own.find((x) => x.item.id === item.CVR!.id)!;
    expect(p).toMatchObject({ unitPrice: 950, sourceLabel: expect.any(String), rfx: { code: rfx.code } });
    expect(p).not.toHaveProperty('reason');
    expect(own.some((x) => x.supplier.id !== sup.P1!.id)).toBe(false);
  });
});
