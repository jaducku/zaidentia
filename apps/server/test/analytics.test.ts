import {
  auctionBids,
  auctionLines,
  auctions,
  auditEvents,
  exchangeRates,
  goodsReceiptLines,
  goodsReceipts,
  inspectionLots,
  itemCategories,
  items,
  ncrs,
  poLines,
  purchaseOrders,
  rfxAwards,
  rfxEvents,
  rfxLines,
  rfxQuoteLines,
  rfxQuotes,
  suppliers,
} from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import {
  monthStart,
  monthsOf,
  ppmOf,
  priorPeriod,
  rankRows,
  resolvePeriod,
  shiftYears,
} from '../src/modules/analytics/cube.js';
import { measureMetrics } from '../src/modules/evaluation/metrics.js';
import { addDays, today } from '../src/modules/pricing/price.service.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

describe('analytics helpers', () => {
  it('resolves periods, months and the prior year', () => {
    expect(resolvePeriod({}, '2026-05-17')).toEqual({ from: '2026-01-01', to: '2026-05-17' });
    expect(() => resolvePeriod({ from: '2026-02-01', to: '2026-01-01' })).toThrow(/늦습니다/);
    expect(() => resolvePeriod({ from: '2020-01-01', to: '2026-01-01' })).toThrow(/3년/);
    expect(shiftYears('2024-02-29', -1)).toBe('2023-02-28');
    expect(priorPeriod({ from: '2025-01-01', to: '2025-06-30' })).toEqual({
      from: '2024-01-01',
      to: '2024-06-30',
    });
    expect(monthsOf({ from: '2025-11-15', to: '2026-02-03' })).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    expect(monthStart('2026-03-31', 11)).toBe('2025-04-01');
    expect(ppmOf(10, 305)).toBe(32787);
    expect(ppmOf(0, 0)).toBeNull();
  });

  it('ranks rows into ABC classes and folds the tail', () => {
    const rows = [50, 25, 10, 8, 4, 3].map((amount, i) => ({ key: `k${i}`, amount }));
    const ranked = rankRows(rows, 100, 4, (rest) => ({
      key: 'other',
      amount: rest.reduce((a, r) => a + r.amount, 0),
    }));
    expect(ranked.map((r) => [r.key, r.abc, r.cumShare])).toEqual([
      ['k0', 'A', 50],
      ['k1', 'A', 75], // starts at 50 % < 80 %
      ['k2', 'A', 85], // starts at 75 % < 80 %
      ['k3', 'B', 93],
      ['other', 'C', 100],
    ]);
    expect(ranked.at(-1)!.amount).toBe(7);
  });
});

describeDb('Spend, savings, delivery and quality analytics', () => {
  let services: Services;
  let actor: Actor;
  let s1: string;
  let s2: string;
  let root: string;
  let i1: string;
  let i2: string;
  let i3: string;
  const run = Math.random().toString(36).slice(2, 7).toUpperCase();
  const YEAR = { from: '2025-01-01', to: '2025-12-31' };

  beforeAll(async () => {
    const { db } = await testDb();
    services = createServices(db);
    actor = await makeActor(db);
    const seed = Math.floor(Math.random() * 1e8);
    const [a, b] = await db
      .insert(suppliers)
      .values([
        { code: `AN1${run}`, name: `분석협력사1 ${run}`, bizRegNo: bizRegNo(seed), status: 'approved' },
        { code: `AN2${run}`, name: `분석협력사2 ${run}`, bizRegNo: bizRegNo(seed + 7), status: 'approved' },
      ])
      .returning();
    s1 = a!.id;
    s2 = b!.id;
    const [cRoot] = await db
      .insert(itemCategories)
      .values({ code: `ANC${run}`, name: `분석 대분류 ${run}`, level: 1 })
      .returning();
    root = cRoot!.id;
    const [cSub] = await db
      .insert(itemCategories)
      .values({ code: `ANC${run}-S`, name: `분석 소분류 ${run}`, parentId: root, level: 2 })
      .returning();
    const its = await db
      .insert(items)
      .values([
        { code: `ANI1${run}`, name: '분석 볼트', itemType: 'component', uom: 'EA', categoryId: cSub!.id },
        { code: `ANI2${run}`, name: '분석 모터', itemType: 'component', uom: 'EA', categoryId: root },
        { code: `ANI3${run}`, name: '분석 하네스', itemType: 'component', uom: 'EA', categoryId: root },
      ])
      .returning();
    [i1, i2, i3] = its.map((x) => x.id) as [string, string, string];

    // Exchange rates (JPY is left without a rate on purpose).
    await db.delete(exchangeRates).where(eq(exchangeRates.currency, 'JPY'));
    await db
      .insert(exchangeRates)
      .values([
        { currency: 'USD', validFrom: '2025-01-01', rate: 1300 },
        { currency: 'USD', validFrom: '2025-07-01', rate: 1400 },
      ])
      .onConflictDoNothing();

    const po = async (o: {
      supplierId: string;
      currency?: string;
      status: 'issued' | 'confirmed' | 'closed' | 'cancelled';
      source?: 'manual' | 'rfx' | 'auction';
      issuedAt: string;
      line: {
        itemId: string;
        qty: number;
        price: number;
        need: string;
        received?: number;
        completedOn?: string | null;
      };
    }) => {
      const [p] = await db
        .insert(purchaseOrders)
        .values({
          code: `ANPO${run}-${Math.random().toString(36).slice(2, 7)}`,
          supplierId: o.supplierId,
          status: o.status,
          currency: o.currency ?? 'KRW',
          source: o.source ?? 'manual',
          issuedAt: new Date(`${o.issuedAt}T10:00:00+09:00`),
          totalAmount: o.line.qty * o.line.price,
        })
        .returning();
      const [l] = await db
        .insert(poLines)
        .values({
          poId: p!.id,
          lineNo: 1,
          itemId: o.line.itemId,
          qty: o.line.qty,
          uom: 'EA',
          unitPrice: o.line.price,
          amount: o.line.qty * o.line.price,
          needDate: o.line.need,
          receivedQty: o.line.received ?? 0,
          completedOn: o.line.completedOn ?? null,
        })
        .returning();
      return { po: p!, line: l! };
    };
    const receipt = async (
      x: { po: { id: string; supplierId: string }; line: { id: string; itemId: string } },
      on: string,
      accepted: number,
      rejected: number,
      lot?: 'accepted' | 'rejected',
    ) => {
      const [gr] = await db
        .insert(goodsReceipts)
        .values({
          code: `ANGR${run}-${Math.random().toString(36).slice(2, 7)}`,
          poId: x.po.id,
          supplierId: x.po.supplierId,
          receivedOn: on,
        })
        .returning();
      const [grl] = await db
        .insert(goodsReceiptLines)
        .values({ receiptId: gr!.id, poLineId: x.line.id, acceptedQty: accepted, rejectedQty: rejected })
        .returning();
      if (lot)
        await db.insert(inspectionLots).values({
          code: `ANIL${run}-${Math.random().toString(36).slice(2, 7)}`,
          receiptId: gr!.id,
          receiptLineId: grl!.id,
          poId: x.po.id,
          poLineId: x.line.id,
          itemId: x.line.itemId,
          supplierId: x.po.supplierId,
          lotQty: accepted + rejected,
          receivedOn: on,
          sampling: {} as never,
          status: lot,
          inspectedAt: new Date(`${on}T15:00:00+09:00`),
        });
    };

    // Prior year: the price paid for I1 before (1,100).
    await po({
      supplierId: s1,
      status: 'closed',
      issuedAt: '2024-05-01',
      line: {
        itemId: i1,
        qty: 100,
        price: 1100,
        need: '2024-05-10',
        received: 100,
        completedOn: '2024-05-10',
      },
    });
    const po1 = await po({
      supplierId: s1,
      status: 'closed',
      issuedAt: '2025-03-10',
      line: {
        itemId: i1,
        qty: 100,
        price: 1000,
        need: '2025-03-20',
        received: 100,
        completedOn: '2025-03-20',
      },
    });
    await receipt(po1, '2025-03-20', 100, 0, 'accepted');
    const po2 = await po({
      supplierId: s1,
      status: 'confirmed',
      source: 'rfx',
      issuedAt: '2025-08-05',
      line: {
        itemId: i1,
        qty: 200,
        price: 900,
        need: '2025-08-15',
        received: 190,
        completedOn: '2025-08-20',
      },
    });
    await receipt(po2, '2025-08-20', 190, 10, 'rejected');
    // USD order, still open and late (rate 1,400 from July).
    await po({
      supplierId: s2,
      currency: 'USD',
      status: 'issued',
      issuedAt: '2025-08-01',
      line: { itemId: i2, qty: 10, price: 50, need: '2025-09-01' },
    });
    // Short-closed USD order: only the 5 received count (rate 1,300).
    const po4 = await po({
      supplierId: s2,
      currency: 'USD',
      status: 'closed',
      issuedAt: '2025-02-01',
      line: { itemId: i2, qty: 10, price: 40, need: '2025-02-10', received: 5 },
    });
    await receipt(po4, '2025-02-10', 5, 0);
    // JPY order without an exchange rate, delivered on time.
    await po({
      supplierId: s2,
      currency: 'JPY',
      status: 'confirmed',
      issuedAt: '2025-04-01',
      line: { itemId: i2, qty: 1, price: 10_000, need: '2025-04-10', received: 1, completedOn: '2025-04-10' },
    });
    // Cancelled orders never count.
    await po({
      supplierId: s1,
      status: 'cancelled',
      issuedAt: '2025-06-01',
      line: { itemId: i1, qty: 999, price: 999, need: '2025-06-10' },
    });

    await db.insert(ncrs).values({
      code: `ANNCR${run}`,
      source: 'incoming',
      status: 'issued',
      title: '치수 불량',
      description: '외경 공차 초과',
      defectType: 'dimension',
      severity: 'major',
      supplierId: s1,
      itemId: i1,
      claimAmount: 50_000,
      claimCurrency: 'KRW',
      createdAt: new Date('2025-08-21T09:00:00+09:00'),
    });

    // RFx awarded on 1 Aug: I1 at 900 against the last order price (1,000) → hard 20,000.
    const [rfx] = await db
      .insert(rfxEvents)
      .values({
        code: `ANRFX${run}`,
        rfxType: 'rfq',
        title: '볼트 연간 단가',
        status: 'awarded',
        awardedAt: new Date('2025-08-01T11:00:00+09:00'),
      })
      .returning();
    const [rl] = await db
      .insert(rfxLines)
      .values({ rfxId: rfx!.id, lineNo: 1, itemId: i1, qty: 200, uom: 'EA', targetPrice: 950 })
      .returning();
    const [q] = await db
      .insert(rfxQuotes)
      .values({ rfxId: rfx!.id, supplierId: s1, round: 1, currency: 'KRW' })
      .returning();
    const [ql] = await db
      .insert(rfxQuoteLines)
      .values({ quoteId: q!.id, rfxLineId: rl!.id, unitPrice: 900 })
      .returning();
    await db.insert(rfxAwards).values({
      rfxId: rfx!.id,
      rfxLineId: rl!.id,
      supplierId: s1,
      quoteLineId: ql!.id,
      qty: 200,
      unitPrice: 900,
      currency: 'KRW',
      status: 'awarded',
    });

    // Auction on a new item: soft savings against the reference total (1.2M vs 1.0M).
    const [au] = await db
      .insert(auctions)
      .values({
        code: `ANAUC${run}`,
        title: '하네스 역경매',
        status: 'awarded',
        startsAt: new Date('2025-09-10T10:00:00+09:00'),
        endsAt: new Date('2025-09-10T11:00:00+09:00'),
        plannedEndsAt: new Date('2025-09-10T11:00:00+09:00'),
        baselineTotal: 1_200_000,
        awardSupplierId: s2,
        awardTotal: 1_000_000,
        awardedAt: new Date('2025-09-10T14:00:00+09:00'),
      })
      .returning();
    const [al] = await db
      .insert(auctionLines)
      .values({ auctionId: au!.id, lineNo: 1, itemId: i3, qty: 100, uom: 'EA' })
      .returning();
    await db.insert(auctionBids).values([
      { auctionId: au!.id, supplierId: s2, total: 1_050_000, lines: [{ lineId: al!.id, unitPrice: 10_500 }] },
      { auctionId: au!.id, supplierId: s2, total: 1_000_000, lines: [{ lineId: al!.id, unitPrice: 10_000 }] },
    ]);
  });

  it('builds the spend cube in won, with the prior year, ABC and drill-down', async () => {
    const s = await services.analytics.spend(
      { ...YEAR, basis: 'ordered', by: 'supplier', category: root, top: 20 },
      actor,
    );
    // 100,000 + 180,000 (S1) + 500 USD × 1,400 + 5 × 40 USD × 1,300 (S2); JPY left out.
    expect(s.total).toBe(1_240_000);
    expect(s.priorTotal).toBe(110_000);
    expect(s.rows.map((r) => [r.name, r.amount, r.share, r.abc])).toEqual([
      [`분석협력사2 ${run}`, 960_000, 77.4, 'A'],
      [`분석협력사1 ${run}`, 280_000, 22.6, 'A'], // starts at 77.4 % < 80 %
    ]);
    expect(s.rows[1]!.prior).toBe(110_000);
    expect(s.contractedShare).toBe(14.5); // 180,000 from the RFx order
    expect(s.unconverted).toEqual([{ currency: 'JPY', amount: 10_000, lines: 1 }]);
    expect(s.months.find((m) => m.month === '2025-08')!.amount).toBe(880_000);

    // Top-level category rolls up the subcategory; split by supplier.
    const byCat = await services.analytics.spend(
      { ...YEAR, basis: 'ordered', by: 'subcategory', split: 'supplier', category: root, top: 20 },
      actor,
    );
    expect(byCat.rows.map((r) => [r.name, r.amount])).toEqual([
      [`분석 대분류 ${run}`, 960_000],
      [`분석 소분류 ${run}`, 280_000],
    ]);
    expect(byCat.rows[1]!.children!.map((c) => c.amount)).toEqual([280_000]);
    const top = await services.analytics.spend(
      { ...YEAR, basis: 'ordered', by: 'category', category: root, top: 20 },
      actor,
    );
    expect(top.rows).toHaveLength(1);

    // Received basis: accepted quantity on the receipt date.
    const rec = await services.analytics.spend(
      { ...YEAR, basis: 'received', by: 'item', category: root, top: 20 },
      actor,
    );
    expect(rec.total).toBe(100_000 + 190 * 900 + 5 * 40 * 1300);
    expect(rec.rows.find((r) => r.key === i1)).toMatchObject({ qty: 290, avgPrice: 934.48 });

    // Only off-contract orders.
    const off = await services.analytics.spend(
      { ...YEAR, basis: 'ordered', by: 'supplier', category: root, contracted: false, top: 20 },
      actor,
    );
    expect(off.total).toBe(1_060_000);
  });

  it('measures sourcing savings and the price effect', async () => {
    const s = await services.analytics.savings({ ...YEAR, category: root }, actor);
    expect(s.totals).toMatchObject({
      hard: 20_000,
      soft: 200_000,
      total: 220_000,
      awarded: 1_180_000,
      baselineAmount: 1_400_000,
      pct: 15.7,
      events: 2,
      noBaseline: 0,
    });
    const rfxLine = s.entries.find((e) => e.event === 'rfx')!;
    expect(rfxLine).toMatchObject({
      baseline: 'last_po',
      baselinePrice: 1000,
      type: 'hard',
      savings: 20_000,
    });
    const auc = s.entries.find((e) => e.event === 'auction')!;
    expect(auc).toMatchObject({ baseline: 'auction_baseline', baselinePrice: 12_000, awardPrice: 10_000 });
    expect(s.months.find((m) => m.month === '2025-09')!.soft).toBe(200_000);
    // I1: 300 bought this year for 280,000 against last year's 1,100 each.
    expect(s.priceEffect.effect).toBe(50_000);
    expect(s.priceEffect.priceIndex).toBe(84.8);
    expect(s.priceEffect.items[0]).toMatchObject({ prevAvg: 1100, avg: 933.33 });
  });

  it('computes OTD like the evaluation metric and lists late lines', async () => {
    const d = await services.analytics.delivery({ ...YEAR, by: 'supplier', supplier: s1, top: 30 }, actor);
    expect(d.totals).toMatchObject({ measured: 2, onTime: 1, late: 1, pending: 0, otd: 50, avgDaysLate: 5 });
    const { db } = await testDb();
    const m = await measureMetrics(db, new Set(['po_otd']), [s1], { start: YEAR.from, end: YEAR.to });
    expect(m.get(s1)!.po_otd!.value).toBe(d.totals.otd);

    const all = await services.analytics.delivery({ ...YEAR, by: 'month', category: root, top: 30 }, actor);
    // The short-closed order is not counted; the open USD line is late.
    expect(all.totals).toMatchObject({ measured: 4, onTime: 2, late: 2 });
    expect(all.rows.map((r) => r.key)).toEqual(['2025-03', '2025-04', '2025-08', '2025-09']);
    expect(all.overdue).toHaveLength(1);
    expect(all.overdue[0]).toMatchObject({ open: 10, due: '2025-09-01' });
    expect(all.overdue[0]!.daysLate).toBe(
      Math.round((Date.parse(`${today()}T00:00:00Z`) - Date.parse('2025-09-01T00:00:00Z')) / 86_400_000),
    );
  });

  it('reports PPM, lot acceptance and NCRs', async () => {
    const q = await services.analytics.quality({ ...YEAR, by: 'supplier', category: root, top: 30 }, actor);
    expect(q.totals).toMatchObject({
      received: 305,
      rejected: 10,
      ppm: 32_787,
      lots: 2,
      lotsAccepted: 1,
      lar: 50,
      ncrs: 1,
      claims: 50_000,
    });
    expect(q.rows[0]).toMatchObject({ key: s1, ppm: 33_333, ncrs: 1 });
    expect(q.defectTypes).toEqual([{ type: 'dimension', label: expect.any(String), count: 1 }]);
    expect(q.months.find((m) => m.month === '2025-08')).toMatchObject({ rejected: 10, lots: 1, lar: 0 });
  });

  it('brings one supplier together and hides spend without analytics:spend', async () => {
    const { db } = await testDb();
    const rep = await services.analytics.supplier({ supplier: `AN1${run}`, ...YEAR }, actor);
    expect(rep.spend!.total).toBe(280_000);
    expect(rep.savings!.total).toBe(20_000);
    expect(rep.delivery.totals.otd).toBe(50);

    const quality = await makeActor(db, { permissions: ['analytics:read'] });
    const o = await services.analytics.overview(YEAR, quality);
    expect(o.spend).toBeNull();
    expect(o.savings).toBeNull();
    expect(o.delivery.measured).toBeGreaterThan(0);
    await expect(
      services.analytics.spend({ ...YEAR, basis: 'ordered', by: 'supplier', top: 5 }, quality),
    ).rejects.toThrow(/analytics:spend/);
    const limited = await services.analytics.supplier({ supplier: s1, ...YEAR }, quality);
    expect(limited.spend).toBeNull();
  });

  it('shows the supplier its own KPIs without amounts', async () => {
    const { db } = await testDb();
    const portal = await makeActor(db, { supplierId: s2, permissions: ['portal:access'], channel: 'portal' });
    const k = await services.analytics.portalKpi(24, portal);
    expect(k.delivery.overdue.every((l) => l.supplier.id === s2)).toBe(true);
    expect(k.delivery.overdue.some((l) => l.due === '2025-09-01')).toBe(true);
    expect(k.period.from).toBe(monthStart(today(), 23));
    expect(JSON.stringify(k)).not.toMatch(/"amount"|"spend"/);
    await expect(services.analytics.portalKpi(12, actor)).rejects.toThrow(/협력사/);
  });

  it('keeps exchange rates with audit and flags currencies without one', async () => {
    const { db } = await testDb();
    const before = await services.analytics.listRates({}, actor);
    expect(before.currencies.find((c) => c.code === 'JPY')).toMatchObject({
      usedInOrders: true,
      missing: true,
    });
    await expect(
      services.analytics.setRate({ currency: 'KRW', validFrom: '2025-01-01', rate: 1 }, actor),
    ).rejects.toThrow(/기준 통화/);

    const saved = await services.analytics.setRate(
      { currency: 'JPY', validFrom: '2025-01-01', rate: 9.1, source: '테스트' },
      actor,
    );
    // Same currency and date overwrites.
    const again = await services.analytics.setRate(
      { currency: 'JPY', validFrom: '2025-01-01', rate: 9.2 },
      actor,
    );
    expect(again.id).toBe(saved.id);
    expect(again.rate).toBe(9.2);
    const s = await services.analytics.spend(
      { ...YEAR, basis: 'ordered', by: 'supplier', category: root, top: 20 },
      actor,
    );
    expect(s.total).toBe(1_240_000 + 92_000);
    expect(s.unconverted).toEqual([]);

    await services.analytics.deleteRate(saved.id, actor);
    const audits = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(and(eq(auditEvents.entityType, 'exchange_rate'), eq(auditEvents.entityId, saved.id)));
    expect(audits.map((a) => a.action).sort()).toEqual(['fx.rate.delete', 'fx.rate.set', 'fx.rate.set']);
    expect(addDays('2025-01-01', -1)).toBe('2024-12-31');
  });
});
