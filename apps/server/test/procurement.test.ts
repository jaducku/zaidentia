import { outboundMessages, poLines, purchaseOrders, roles, suppliers, userRoles } from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { measureMetrics } from '../src/modules/evaluation/metrics.js';
import { addDays, today } from '../src/modules/pricing/price.service.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

describeDb('Purchase orders and supplier collaboration', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let manager: Actor;
  let quality: Actor;
  const run = Date.now() % 1e6;
  const item: Record<string, { id: string; code: string }> = {};
  const sup: Record<string, { id: string; code: string; name: string }> = {};
  const portal: Record<string, Actor> = {};
  const d = (n: number) => addDays(today(), n);

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db);
    manager = await makeActor(db, { permissions: ['rfx:read', 'po:read', 'approval:act'] });
    const [role] = await db.select().from(roles).where(eq(roles.code, 'purchasing_manager'));
    await db.insert(userRoles).values({ userId: manager.userId!, roleId: role!.id });
    quality = await makeActor(db, { permissions: ['po:read', 'quality:read'] });
    for (const key of ['BRK', 'PIN', 'NUT']) {
      const it = await svc.items.create(
        { name: `${key}-${run}`, itemType: 'component', uom: 'EA', attributes: {} } as never,
        buyer,
      );
      item[key] = { id: it.id, code: it.code };
    }
    for (const [i, key] of ['S1', 'S2', 'NP'].entries()) {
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
      if (key !== 'NP')
        portal[key] = await makeActor(db, {
          supplierId: s.id,
          permissions: ['portal:access'],
          channel: 'portal',
        });
    }
    // Price master: BRK 1,000 (500+ → 950); PIN 50.
    for (const [it, price, minQty] of [
      ['BRK', 1000, 0],
      ['BRK', 950, 500],
      ['PIN', 50, 0],
    ] as const) {
      await svc.prices.set(
        {
          itemId: item[it]!.id,
          supplierId: sup.S1!.id,
          unitPrice: price,
          currency: 'KRW',
          minQty,
          validFrom: d(-30),
          reason: '연간 단가 계약',
        } as never,
        buyer,
      );
    }
  });

  it('orders from the price master, approves, confirms with deviations, ships, receives and closes', async () => {
    await expect(
      svc.orders.create(
        { supplier: sup.S1!.id, lines: [{ item: item.NUT!.code, qty: 10, needDate: d(10) }] } as never,
        buyer,
      ),
    ).rejects.toThrow(/단가 마스터/);
    await expect(
      svc.orders.create(
        { supplier: sup.S1!.id, lines: [{ item: item.BRK!.code, qty: 1, needDate: d(1) }] } as never,
        quality,
      ),
    ).rejects.toThrow();

    let po = await svc.orders.create(
      {
        supplier: sup.S1!.code,
        lines: [
          { item: item.BRK!.code, qty: 600, needDate: d(10) },
          { item: item.PIN!.code, qty: 1000, needDate: d(10) },
        ],
        paymentTerms: '월말 마감 익월 말',
        note: '납품 시 성적서 동봉',
      } as never,
      buyer,
    );
    expect(po.status).toBe('draft');
    expect(po.lines.map((l) => [l.unitPrice, l.amount])).toEqual([
      [950, 570_000],
      [50, 50_000],
    ]);
    expect(po.totalAmount).toBe(620_000);
    // Draft edits: add a NUT line at a given price, then drop it again.
    po = await svc.orders.update(
      { poId: po.id, addLines: [{ item: item.NUT!.code, qty: 5, unitPrice: 30, needDate: d(10) }] } as never,
      buyer,
    );
    expect(po.lines).toHaveLength(3);
    po = await svc.orders.update({ poId: po.id, removeLines: [3] } as never, buyer);
    expect(po.totalAmount).toBe(620_000);

    // Manual order → approval → issued; the supplier is mailed.
    po = await svc.orders.submit({ poId: po.id }, buyer);
    expect(po.status).toBe('approving');
    const approval = await svc.approvals.get(po.approvalRequestId!, manager);
    expect(approval.subjectType).toBe('purchase_order');
    expect((approval.snapshot as { lines: Array<{ masterPrice: number }> }).lines[0]!.masterPrice).toBe(950);
    await svc.approvals.decide({ requestId: approval.id, decision: 'approve' }, manager);
    po = await svc.orders.get(po.id, buyer);
    expect(po.status).toBe('issued');
    expect(po.ackDueDate).toBe(d(3));
    const mails = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, 'purchase_order'), eq(outboundMessages.relatedId, po.id)));
    expect(mails.some((m) => m.subject.startsWith('[발주]'))).toBe(true);

    // Portal: other suppliers cannot see it; S1 proposes a later date and a split.
    await expect(svc.orders.portalGet(po.id, portal.S2!)).rejects.toThrow();
    let pv = await svc.orders.portalGet(po.id, portal.S1!);
    expect(pv.can.confirm).toBe(true);
    await expect(
      svc.orders.portalConfirm(
        po.id,
        { revision: 0, lines: [{ lineNo: 1, promisedDate: d(10) }] },
        portal.S1!,
      ),
    ).rejects.toThrow(/라인 2/);
    pv = await svc.orders.portalConfirm(
      po.id,
      {
        revision: 0,
        lines: [
          { lineNo: 1, promisedDate: d(12) },
          {
            lineNo: 2,
            promisedDate: d(10),
            split: [
              { qty: 600, date: d(10) },
              { qty: 400, date: d(20) },
            ],
          },
        ],
        note: '프레스 금형 정비 일정',
      },
      portal.S1!,
    );
    expect(pv.status).toBe('issued');
    expect(pv.can.confirm).toBe(false);
    expect(pv.openChange?.kind).toBe('confirmation');
    po = await svc.orders.get(po.id, buyer);
    expect(po.can.decide).toBe(true);
    expect(po.changes[0]!.lines.join(' ')).toMatch(/확약 .* \(요청 .*\).*분할 600 .* \/ 400/);
    await expect(
      svc.orders.decideChange({ changeId: po.changes[0]!.id, decision: 'rejected' }, buyer),
    ).rejects.toThrow(/사유/);
    po = await svc.orders.decideChange(
      { changeId: po.changes[0]!.id, decision: 'accepted', response: '수용' },
      buyer,
    );
    expect(po.status).toBe('confirmed');
    expect(po.revision).toBe(1);
    expect(po.lines.map((l) => [l.lineNo, l.qty, l.needDate, l.promisedDate])).toEqual([
      [1, 600, d(10), d(12)],
      [2, 600, d(10), d(10)],
      [3, 400, d(10), d(20)],
    ]);
    expect(po.warnings.join(' ')).toMatch(/늦게 확약된 라인: 1, 3/);

    // ASN: limited to what is still to ship.
    await expect(
      svc.orders.portalCreateAsn(po.id, { shipDate: today(), lines: [{ lineNo: 1, qty: 601 }] }, portal.S1!),
    ).rejects.toThrow(/출하 가능 수량 600/);
    pv = await svc.orders.portalCreateAsn(
      po.id,
      {
        shipDate: today(),
        eta: d(1),
        carrier: '한진택배',
        trackingNo: '1234',
        lines: [
          { lineNo: 1, qty: 600, lotNo: 'L-01' },
          { lineNo: 2, qty: 600 },
        ],
      },
      portal.S1!,
    );
    const asn = pv.asns[0]!;
    expect(asn.status).toBe('shipped');
    expect(pv.lines[0]!.inTransitQty).toBe(600);
    expect(pv.lines[0]!.shippableQty).toBe(0);
    po = await svc.orders.get(po.id, buyer);
    expect(po.can.cancel).toBe(false);

    // Receipt with rejects; a line cannot take more than ordered.
    await expect(
      svc.orders.receive(
        { poId: po.id, asnId: asn.id, lines: [{ lineNo: 1, acceptedQty: 601, rejectedQty: 0 }] } as never,
        buyer,
      ),
    ).rejects.toThrow(/남은 발주 수량/);
    await expect(
      svc.orders.receive(
        { poId: po.id, asnId: asn.id, lines: [{ lineNo: 1, acceptedQty: 590, rejectedQty: 10 }] } as never,
        buyer,
      ),
    ).rejects.toThrow(/불합격 사유/);
    po = await svc.orders.receive(
      {
        poId: po.id,
        asnId: asn.id,
        lines: [
          { lineNo: 1, acceptedQty: 590, rejectedQty: 10, rejectReason: '버(burr)' },
          { lineNo: 2, acceptedQty: 600, rejectedQty: 0 },
        ],
      } as never,
      buyer,
    );
    expect(po.asns[0]!.status).toBe('received');
    expect(po.lines.map((l) => [l.receivedQty, l.rejectedQty, l.state])).toEqual([
      [590, 10, 'partial'],
      [600, 0, 'received'],
      [0, 0, 'open'],
    ]);
    expect(po.receipts[0]!.lines[0]!.lotNo).toBe('L-01');
    expect(po.status).toBe('confirmed');

    // Supplier asks to delay line 3; buyer rejection needs a reason; then accepts a second ask.
    pv = await svc.orders.portalProposeChange(
      po.id,
      { revision: 1, reason: '소재 입고 지연', changes: [{ op: 'update', lineNo: 3, promisedDate: d(25) }] },
      portal.S1!,
    );
    await expect(
      svc.orders.portalProposeChange(
        po.id,
        { revision: 1, reason: '또', changes: [{ op: 'update', lineNo: 3, promisedDate: d(26) }] },
        portal.S1!,
      ),
    ).rejects.toThrow(/검토를 기다/);
    po = await svc.orders.get(po.id, buyer);
    po = await svc.orders.decideChange(
      { changeId: po.changes[0]!.id, decision: 'rejected', response: '라인 정지 위험' },
      buyer,
    );
    expect(po.lines[2]!.promisedDate).toBe(d(20));
    await expect(
      svc.orders.portalProposeChange(
        po.id,
        { revision: 1, reason: 'x', changes: [{ op: 'update', lineNo: 3, needDate: d(25) }] },
        portal.S1!,
      ),
    ).rejects.toThrow(/요청 납기일은 발주사만/);

    // Buyer change on a confirmed order: replacement for the rejects + less of line 3; supplier accepts.
    po = await svc.orders.proposeChange(
      {
        poId: po.id,
        reason: '생산 계획 변경',
        changes: [
          { op: 'update', lineNo: 3, qty: 300, needDate: d(18) },
          { op: 'add', item: item.PIN!.code, qty: 200, needDate: d(15) },
        ],
      } as never,
      buyer,
    );
    expect(po.revision).toBe(1);
    expect(po.changes[0]).toMatchObject({ initiator: 'buyer', status: 'open' });
    pv = await svc.orders.portalGet(po.id, portal.S1!);
    expect(pv.can.respond).toBe(true);
    await expect(
      svc.orders.portalRespond(po.id, pv.openChange!.id, { decision: 'rejected' }, portal.S1!),
    ).rejects.toThrow(/사유/);
    pv = await svc.orders.portalRespond(po.id, pv.openChange!.id, { decision: 'accepted' }, portal.S1!);
    expect(pv.revision).toBe(2);
    expect(pv.lines.map((l) => [l.lineNo, l.qty, l.needDate, l.promisedDate, l.unitPrice])).toEqual([
      [1, 600, d(10), d(12), 950],
      [2, 600, d(10), d(10), 50],
      [3, 300, d(18), d(18), 50],
      [4, 200, d(15), d(15), 50],
    ]);
    expect(pv.totalAmount).toBe(570_000 + 30_000 + 15_000 + 10_000);

    // Receive the rest without a notice → the order closes by itself.
    po = await svc.orders.receive(
      {
        poId: po.id,
        receivedOn: today(),
        lines: [
          { lineNo: 1, acceptedQty: 10, rejectedQty: 0 },
          { lineNo: 3, acceptedQty: 300, rejectedQty: 0 },
          { lineNo: 4, acceptedQty: 200, rejectedQty: 0 },
        ],
      } as never,
      buyer,
    );
    expect(po.status).toBe('closed');
    expect(po.progress).toBe(100);

    // OTD and PPM metrics for evaluations.
    const m = await measureMetrics(db, new Set(['po_otd', 'receipt_ppm'] as const), [sup.S1!.id], {
      start: d(-1),
      end: d(30),
    });
    expect(m.get(sup.S1!.id)!.po_otd!.value).toBe(100);
    expect(m.get(sup.S1!.id)!.receipt_ppm!.value).toBe(Math.round((10 / 1710) * 1e6));
  });

  it('issues orders that repeat an RFx award without approval, and enforces the awarded quantity', async () => {
    const rfx = await svc.rfx.create(
      {
        rfxType: 'rfq',
        title: `브래킷 ${run}`,
        dueAt: inMinutes(60).toISOString(),
        currency: 'KRW',
        lines: [
          { itemId: item.BRK!.id, qty: 100, needBy: d(14) },
          { itemId: item.PIN!.id, qty: 500 },
        ],
        supplierIds: [sup.S1!.id, sup.S2!.id],
        supplierCodes: [],
        inviteAvl: false,
      } as never,
      buyer,
    );
    await svc.rfx.publish(rfx.id, buyer);
    const [l1, l2] = rfx.lines;
    await svc.rfx.portalSubmitQuote(
      rfx.id,
      {
        lines: [
          { lineId: l1!.id, noBid: false, unitPrice: 900 },
          { lineId: l2!.id, noBid: false, unitPrice: 60 },
        ],
      } as never,
      portal.S1!,
    );
    await svc.rfx.portalSubmitQuote(
      rfx.id,
      {
        lines: [
          { lineId: l1!.id, noBid: false, unitPrice: 990 },
          { lineId: l2!.id, noBid: false, unitPrice: 45 },
        ],
      } as never,
      portal.S2!,
    );
    await svc.rfx.open(rfx.id, buyer);
    const proposed = await svc.rfx.proposeAward(
      {
        rfxId: rfx.id,
        awards: [
          { lineId: l1!.id, supplierId: sup.S1!.id, qty: 100 },
          { lineId: l2!.id, supplierId: sup.S2!.id, qty: 500 },
        ],
        reason: '라인별 최저가',
      },
      buyer,
    );
    await svc.approvals.decide({ requestId: proposed.approval!.id, decision: 'approve' }, manager);

    await expect(svc.orders.create({ fromRfxId: rfx.id } as never, buyer)).rejects.toThrow(/supplier를 지정/);
    let po = await svc.orders.create({ fromRfxId: rfx.id, supplier: sup.S1!.code } as never, buyer);
    expect(po.source).toBe('rfx');
    expect(po.lines.map((l) => [l.qty, l.unitPrice, l.needDate])).toEqual([[100, 900, d(14)]]);
    po = await svc.orders.submit({ poId: po.id }, buyer);
    expect(po.status).toBe('issued');
    expect(po.approvalRequestId).toBeNull();
    await expect(
      svc.orders.create({ fromRfxId: rfx.id, supplier: sup.S1!.code } as never, buyer),
    ).rejects.toThrow(/모두 발주/);

    // A raised price needs approval again.
    const po2 = await svc.orders.create(
      { fromRfxId: rfx.id, supplier: sup.S2!.code, needDate: d(20) } as never,
      buyer,
    );
    await svc.orders.update({ poId: po2.id, updateLines: [{ lineNo: 1, unitPrice: 48 }] } as never, buyer);
    expect((await svc.orders.submit({ poId: po2.id }, buyer)).status).toBe('approving');

    // While unconfirmed, a buyer change applies at once and resets the confirmation deadline.
    po = await svc.orders.proposeChange(
      {
        poId: po.id,
        reason: '분할 납품',
        changes: [
          {
            op: 'split',
            lineNo: 1,
            parts: [
              { qty: 60, date: d(14) },
              { qty: 40, date: d(21) },
            ],
          },
        ],
      } as never,
      buyer,
    );
    expect(po.status).toBe('issued');
    expect(po.revision).toBe(1);
    expect(po.lines.map((l) => [l.qty, l.needDate, l.promisedDate])).toEqual([
      [60, d(14), null],
      [40, d(21), null],
    ]);
    await expect(
      svc.orders.portalConfirm(
        po.id,
        { revision: 0, lines: [{ lineNo: 1, promisedDate: d(14) }] },
        portal.S1!,
      ),
    ).rejects.toThrow(/변경되었습니다/);
    const pv = await svc.orders.portalConfirm(
      po.id,
      {
        revision: 1,
        lines: [
          { lineNo: 1, promisedDate: d(13) },
          { lineNo: 2, promisedDate: d(21) },
        ],
      },
      portal.S1!,
    );
    expect(pv.status).toBe('confirmed');
    expect(pv.openChange).toBeNull();

    // Cancel needs nothing shipped; the supplier is told.
    const c = await svc.orders.cancel({ poId: po.id, reason: '프로젝트 보류' }, buyer);
    expect(c.status).toBe('cancelled');
    expect((await svc.orders.portalList(portal.S1!)).find((x) => x.id === po.id)?.statusLabel).toBe('취소됨');
  });

  it('reminds suppliers about confirmation and deliveries, and escalates late lines', async () => {
    let po = await svc.orders.create(
      {
        supplier: sup.S1!.code,
        lines: [
          { item: item.PIN!.code, qty: 100, needDate: d(2) },
          { item: item.PIN!.code, qty: 100, needDate: d(9) },
        ],
      } as never,
      buyer,
    );
    po = await svc.orders.submit({ poId: po.id }, buyer);
    await svc.approvals.decide({ requestId: po.approvalRequestId!, decision: 'approve' }, manager);
    await db.update(purchaseOrders).set({ ackDueDate: today() }).where(eq(purchaseOrders.id, po.id));
    await svc.orders.tick();
    expect(
      (await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)))[0]!.reminderStage,
    ).toBe('ack:0');

    await svc.orders.portalConfirm(
      po.id,
      {
        revision: 0,
        lines: [
          { lineNo: 1, promisedDate: d(2) },
          { lineNo: 2, promisedDate: d(9) },
        ],
      },
      portal.S1!,
    );
    await svc.orders.tick();
    let lines = await db.select().from(poLines).where(eq(poLines.poId, po.id));
    expect(lines.find((l) => l.lineNo === 1)!.reminderStage).toBe('due');
    expect(lines.find((l) => l.lineNo === 2)!.reminderStage).toBeNull();
    await db
      .update(poLines)
      .set({ promisedDate: d(-1) })
      .where(and(eq(poLines.poId, po.id), eq(poLines.lineNo, 1)));
    await svc.orders.tick();
    await svc.orders.tick();
    lines = await db.select().from(poLines).where(eq(poLines.poId, po.id));
    expect(lines.find((l) => l.lineNo === 1)!.reminderStage).toBe('late');
    const mails = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, 'purchase_order'), eq(outboundMessages.relatedId, po.id)));
    expect(mails.filter((m) => m.subject.startsWith('[납기 지연]')).length).toBe(2); // supplier + owner, once
    expect(mails.filter((m) => m.subject.startsWith('[납기 임박]')).length).toBe(1);

    const due = await svc.orders.delivery(
      { overdueOnly: true, supplier: sup.S1!.code, page: 1, pageSize: 50 },
      buyer,
    );
    expect(due.items.some((r) => r.poId === po.id && r.lineNo === 1 && r.overdueDays === 1)).toBe(true);
    const late = await svc.orders.list({ overdue: true, page: 1, pageSize: 50 } as never, buyer);
    expect(late.items.some((p) => p.id === po.id)).toBe(true);

    // Short close stops the reminders.
    const closed = await svc.orders.close({ poId: po.id, reason: '대체 품목으로 전환' }, buyer);
    expect(closed.status).toBe('closed');
  });
});
