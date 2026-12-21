import { avlEntries, outboundMessages, roles, suppliers, userRoles } from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { measureMetrics } from '../src/modules/evaluation/metrics.js';
import { addDays, today } from '../src/modules/pricing/price.service.js';
import { aqlPlan, fixedPlan, fullPlan } from '../src/modules/quality/sampling.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

describe('ISO 2859-1 sampling (general level II, normal, single)', () => {
  it('picks the code letter and follows the arrows', () => {
    const cases: Array<[number, number, string, number, number, number]> = [
      [1000, 2.5, 'J', 80, 5, 6],
      [3000, 1.0, 'K', 125, 3, 4],
      [500, 1.0, 'H', 50, 1, 2],
      [2000, 0.25, 'L', 200, 1, 2],
      [100, 6.5, 'F', 20, 3, 4],
      [1000, 0.065, 'L', 200, 0, 1],
      [50, 0.4, 'G', 32, 0, 1],
    ];
    for (const [lot, aql, letter, n, ac, re] of cases) {
      const p = aqlPlan(lot, aql);
      expect([lot, aql, p.codeLetter, p.sampleSize, p.accept, p.reject]).toEqual([
        lot,
        aql,
        letter,
        n,
        ac,
        re,
      ]);
    }
    // Sample size never exceeds the lot.
    const small = aqlPlan(10, 1.0);
    expect(small.sampleSize).toBe(10);
    expect([small.accept, small.reject]).toEqual([0, 1]);
    expect(fixedPlan(30, 50, 1)).toMatchObject({ mode: 'fixed', sampleSize: 30, accept: 1, reject: 2 });
    expect(fullPlan(42)).toMatchObject({ mode: 'full', sampleSize: 42, accept: 0, reject: 1 });
  });
});

describeDb('Supplier quality: incoming inspection, NCR/8D, PPAP', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let manager: Actor;
  let inspector: Actor;
  let qm: Actor;
  let portal: Actor;
  let other: Actor;
  const run = Date.now() % 1e6;
  const item: Record<string, { id: string; code: string }> = {};
  let sup: { id: string; code: string; name: string };
  let sup2: { id: string };
  const d = (n: number) => addDays(today(), n);

  async function issuedPo(lines: Array<{ item: string; qty: number }>) {
    let po = await svc.orders.create(
      {
        supplier: sup.id,
        lines: lines.map((l) => ({ item: l.item, qty: l.qty, unitPrice: 100, needDate: d(10) })),
      } as never,
      buyer,
    );
    po = await svc.orders.submit({ poId: po.id }, buyer);
    if (po.status === 'approving') {
      await svc.approvals.decide({ requestId: po.approvalRequestId!, decision: 'approve' }, manager);
      po = await svc.orders.get(po.id, buyer);
    }
    expect(po.status).toBe('issued');
    return po;
  }

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db);
    manager = await makeActor(db, { permissions: ['po:read', 'approval:act'] });
    const [role] = await db.select().from(roles).where(eq(roles.code, 'purchasing_manager'));
    await db.insert(userRoles).values({ userId: manager.userId!, roleId: role!.id });
    inspector = await makeActor(db, { permissions: ['po:read', 'quality:read', 'quality:write'] });
    qm = await makeActor(db, { permissions: ['po:read', 'quality:read', 'quality:write', 'quality:manage'] });
    for (const key of ['HSG', 'SHF', 'LBL']) {
      const it = await svc.items.create(
        { name: `${key}-${run}`, itemType: 'component', uom: 'EA', attributes: {} } as never,
        buyer,
      );
      item[key] = { id: it.id, code: it.code };
    }
    const s = await svc.suppliers.create(
      { name: `QS-${run}`, bizRegNo: bizRegNo(run * 10 + 900), contacts: [], categoryIds: [] } as never,
      buyer,
    );
    await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s.id));
    sup = { id: s.id, code: s.code, name: s.name };
    const s2 = await svc.suppliers.create(
      { name: `QS2-${run}`, bizRegNo: bizRegNo(run * 10 + 901), contacts: [], categoryIds: [] } as never,
      buyer,
    );
    await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s2.id));
    sup2 = { id: s2.id };
    portal = await makeActor(db, { supplierId: s.id, permissions: ['portal:access'], channel: 'portal' });
    other = await makeActor(db, { supplierId: s2.id, permissions: ['portal:access'], channel: 'portal' });
  });

  it('inspects receipts, holds the order, dispositions the lot and requests an 8D', async () => {
    // Plans: AQL 1.0 for the housing with a critical dimension; skip for the label.
    await expect(
      svc.quality.savePlan({ item: item.HSG!.code, mode: 'aql', aql: 1.0 } as never, inspector),
    ).rejects.toThrow();
    let plan = await svc.quality.savePlan(
      {
        item: item.HSG!.code,
        mode: 'aql',
        aql: 1.0,
        characteristics: [
          { name: '외경', kind: 'measure', nominal: 20, lsl: 19.9, usl: 20.1, unit: 'mm', critical: true },
          { name: '외관', kind: 'attribute' },
        ],
      } as never,
      qm,
    );
    expect(plan.revision).toBe(1);
    expect(plan.characteristics.map((c) => c.key)).toEqual(['C1', 'C2']);
    plan = await svc.quality.savePlan(
      { item: item.HSG!.code, mode: 'aql', aql: 1.0, characteristics: plan.characteristics } as never,
      qm,
    );
    expect(plan.revision).toBe(2);
    await svc.quality.savePlan({ item: item.LBL!.code, mode: 'skip' } as never, qm);
    // A supplier-specific plan wins over the generic one.
    await svc.quality.savePlan(
      {
        item: item.SHF!.code,
        mode: 'full',
        characteristics: [{ name: '길이', kind: 'measure', usl: 100 }],
      } as never,
      qm,
    );
    await svc.quality.savePlan(
      { item: item.SHF!.code, supplier: sup.id, mode: 'fixed', sampleSize: 5, acceptNo: 0 } as never,
      qm,
    );
    const eff = await svc.quality.getPlan({ item: item.SHF!.code, supplier: sup.id }, inspector);
    expect(eff.plan?.mode).toBe('fixed');
    expect(eff.plans).toHaveLength(2);

    // Receive 500 housings, 20 shafts and 100 labels → lots for housing and shaft only.
    let po = await issuedPo([
      { item: item.HSG!.code, qty: 500 },
      { item: item.SHF!.code, qty: 20 },
      { item: item.LBL!.code, qty: 100 },
    ]);
    po = await svc.orders.receive(
      {
        poId: po.id,
        lines: [
          { lineNo: 1, acceptedQty: 500, rejectedQty: 0, lotNo: 'H-01' },
          { lineNo: 2, acceptedQty: 20, rejectedQty: 0 },
          { lineNo: 3, acceptedQty: 100, rejectedQty: 0 },
        ],
      } as never,
      buyer,
    );
    const rl = po.receipts[0]!.lines;
    expect(rl.map((l) => l.inspection?.status ?? null)).toEqual(['pending', 'pending', null]);
    // All received, but pending inspection holds the order open and blocks a short close.
    expect(po.status).toBe('issued');
    expect(po.warnings.join(' ')).toMatch(/수입검사 대기/);
    await expect(svc.orders.close({ poId: po.id, reason: '마감' } as never, buyer)).rejects.toThrow(
      /수입검사/,
    );

    const pending = await svc.quality.listLots({ statuses: ['pending'], poId: po.id } as never, inspector);
    expect(pending.total).toBe(2);
    const hsgLot = pending.items.find((l) => l.item.id === item.HSG!.id)!;
    expect(hsgLot.sampling).toMatchObject({ codeLetter: 'H', sampleSize: 50, accept: 1, reject: 2 });
    expect(hsgLot.lotNo).toBe('H-01');
    const shfLot = pending.items.find((l) => l.item.id === item.SHF!.id)!;
    expect(shfLot.sampling).toMatchObject({ mode: 'fixed', sampleSize: 5, accept: 0 });

    // The list needs no supplier: free-text search finds lots by lot number, LOT or item, and a lot
    // opens by its number as well as its id.
    const all = await svc.quality.listLots({ page: 1, pageSize: 100 } as never, inspector);
    expect(all.total).toBeGreaterThanOrEqual(2);
    const byLotNo = await svc.quality.listLots(
      { q: 'h-01', poId: po.id, page: 1, pageSize: 20 } as never,
      inspector,
    );
    expect(byLotNo.items.map((l) => l.id)).toEqual([hsgLot.id]);
    const byItem = await svc.quality.listLots(
      { q: item.SHF!.code, poId: po.id, page: 1, pageSize: 20 } as never,
      inspector,
    );
    expect(byItem.items.map((l) => l.id)).toEqual([shfLot.id]);
    const byCode = await svc.quality.listLots({ q: hsgLot.code, page: 1, pageSize: 20 } as never, inspector);
    expect(byCode.items.map((l) => l.id)).toEqual([hsgLot.id]);
    expect((await svc.quality.getLot(hsgLot.code.toLowerCase(), inspector)).id).toBe(hsgLot.id);

    // Shaft passes (generic attribute key when the plan has no characteristics).
    await expect(
      svc.quality.recordInspection(
        { lotId: shfLot.id, results: [{ key: 'GENERAL', inspected: 5, defects: 0 }] } as never,
        manager,
      ),
    ).rejects.toThrow();
    const shf = await svc.quality.recordInspection(
      { lotId: shfLot.id, results: [{ key: 'GENERAL', inspected: 5, defects: 0 }] } as never,
      inspector,
    );
    expect(shf.status).toBe('accepted');

    // Housing: one out-of-spec value on the critical diameter rejects even below Re.
    await expect(
      svc.quality.recordInspection(
        { lotId: hsgLot.id, results: [{ key: 'C1', inspected: 50, defects: 0 }] } as never,
        inspector,
      ),
    ).rejects.toThrow(/외관/);
    const hsg = await svc.quality.recordInspection(
      {
        lotId: hsgLot.id,
        results: [
          { key: 'C1', inspected: 50, defects: 0, values: [20.0, 20.05, 20.12] },
          { key: 'C2', inspected: 50, defects: 0 },
        ],
      } as never,
      inspector,
    );
    expect(hsg.status).toBe('rejected');
    expect(hsg.defects).toBe(1);
    expect(hsg.ncr).not.toBeNull();
    await expect(
      svc.quality.recordInspection(
        { lotId: hsgLot.id, results: [{ key: 'C1', inspected: 1, defects: 0 }] } as never,
        inspector,
      ),
    ).rejects.toThrow(/이미/);

    let ncr = await svc.quality.getNcr(hsg.ncr!.id, inspector);
    expect(ncr).toMatchObject({
      source: 'incoming',
      status: 'open',
      severity: 'critical',
      defectType: 'dimension',
      affectedQty: 500,
      defectQty: 1,
      lotNo: 'H-01',
    });
    expect(ncr.description).toMatch(/치명 특성 "외경"/);
    expect(ncr.can.cancel).toBe(false);
    expect(ncr.can.dispose).toBe(false); // inspector lacks quality:manage
    po = await svc.orders.get(po.id, buyer);
    expect(po.status).toBe('issued');
    expect(po.warnings.join(' ')).toMatch(/처분이 정해지지/);
    await expect(svc.quality.cancelNcr({ ncrId: ncr.id, reason: '착오입니다' }, inspector)).rejects.toThrow(
      /취소할 수 없습니다/,
    );
    await expect(svc.quality.closeNcr({ ncrId: ncr.id, comment: '종결합니다' }, inspector)).rejects.toThrow(
      /처분/,
    );

    // Attach a photo; the supplier cannot see the NCR before it is issued.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    ncr = await svc.quality.addNcrAttachment(
      { ncrId: ncr.id, fileName: 'defect.png', contentBase64: png.toString('base64') },
      inspector,
    );
    expect(ncr.attachments).toHaveLength(1);
    await expect(svc.quality.portalNcrGet(ncr.id, portal)).rejects.toThrow();

    // Issue with an 8D request → CAR issued to the supplier, mails out.
    ncr = await svc.quality.issueNcr(
      { ncrId: ncr.id, request8d: true, message: '긴급 봉쇄 바랍니다.' },
      inspector,
    );
    expect(ncr.status).toBe('issued');
    expect(ncr.car?.status).toBe('issued');
    const car = await svc.cars.get(ncr.car!.id, buyer);
    expect(car.source).toBe('quality');
    expect(car.title).toMatch(/^\[8D\]/);
    const mails = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, 'ncr'), eq(outboundMessages.relatedId, ncr.id)));
    expect(mails.some((m) => m.subject.startsWith('[부적합 통보]') && /8D/.test(m.body))).toBe(true);

    // Portal: the other supplier sees nothing; ours acknowledges with a dispute once.
    await expect(svc.quality.portalNcrGet(ncr.id, other)).rejects.toThrow();
    expect((await svc.quality.portalNcrList(portal)).find((r) => r.id === ncr.id)?.actionNeeded).toBe(true);
    const file = await svc.quality.portalNcrFile(ncr.id, ncr.attachments[0]!.fileId, portal);
    expect(file.originalName).toBe('defect.png');
    await expect(svc.quality.portalNcrAck(ncr.id, { disputed: true }, portal)).rejects.toThrow();
    let pn = await svc.quality.portalNcrAck(
      ncr.id,
      { disputed: true, comment: '측정 지그 편차 확인 요청' },
      portal,
    );
    expect(pn.ack?.disputed).toBe(true);
    expect(pn.canAck).toBe(false);
    await expect(svc.quality.portalNcrAck(ncr.id, { disputed: false }, portal)).rejects.toThrow(/이미/);

    // Sort: 7 bad parts found → rejected on the receipt and the PO line; the order completes.
    await expect(
      svc.quality.disposeNcr({ ncrId: ncr.id, disposition: 'sort', note: '전수 선별' } as never, qm),
    ).rejects.toThrow(/rejectedQty/);
    ncr = await svc.quality.disposeNcr(
      { ncrId: ncr.id, disposition: 'sort', rejectedQty: 7, note: '전수 선별 후 양품만 사용' } as never,
      qm,
    );
    expect(ncr).toMatchObject({ disposition: 'sort', rejectedQty: 7, defectQty: 7 });
    await expect(
      svc.quality.disposeNcr({ ncrId: ncr.id, disposition: 'scrap', note: '폐기' } as never, qm),
    ).rejects.toThrow(/이미/);
    po = await svc.orders.get(po.id, buyer);
    expect(po.lines[0]).toMatchObject({ receivedQty: 493, rejectedQty: 7 });
    expect(po.receipts[0]!.lines[0]!.inspection).toMatchObject({
      status: 'rejected',
      disposition: '선별 (불량만 반품)',
    });
    // Line 1 now short by 7, so the order stays open until the replacement arrives.
    expect(po.status).toBe('issued');
    po = await svc.orders.receive(
      { poId: po.id, lines: [{ lineNo: 1, acceptedQty: 7, rejectedQty: 0 }] } as never,
      buyer,
    );
    // The replacement opens a new lot that must pass too.
    const lot2 = (await svc.quality.listLots({ statuses: ['pending'], poId: po.id } as never, inspector))
      .items[0]!;
    expect(lot2.sampling.sampleSize).toBe(7);
    await svc.quality.recordInspection(
      {
        lotId: lot2.id,
        results: [
          { key: 'C1', inspected: 7, defects: 0, values: [20, 20, 20.01] },
          { key: 'C2', inspected: 7, defects: 0 },
        ],
      } as never,
      inspector,
    );
    po = await svc.orders.get(po.id, buyer);
    expect(po.status).toBe('closed');

    // NCR close waits for the 8D; cancel the CAR, then close.
    await expect(svc.quality.closeNcr({ ncrId: ncr.id, comment: '선별 완료' }, inspector)).rejects.toThrow(
      /8D/,
    );
    await svc.cars.cancel({ carId: car.id, reason: '중복 요청 정리' }, buyer);
    ncr = await svc.quality.closeNcr({ ncrId: ncr.id, comment: '선별 완료, 재발 방지 확인' }, inspector);
    expect(ncr.status).toBe('closed');
    pn = await svc.quality.portalNcrGet(ncr.id, portal);
    expect(pn.statusLabel).toBe('종결');

    // Lot acceptance rate metric: 2 of 3 judged lots accepted.
    const m = await measureMetrics(db, new Set(['inspection_lar'] as const), [sup.id], {
      start: d(-1),
      end: d(1),
    });
    expect(m.get(sup.id)?.inspection_lar?.value).toBeCloseTo(66.7, 1);
  });

  it('return disposition rejects the whole lot; manual NCRs carry claims', async () => {
    let po = await issuedPo([{ item: item.HSG!.code, qty: 80 }]);
    po = await svc.orders.receive(
      { poId: po.id, lines: [{ lineNo: 1, acceptedQty: 80, rejectedQty: 0 }] } as never,
      buyer,
    );
    const lot = (await svc.quality.listLots({ statuses: ['pending'], poId: po.id } as never, inspector))
      .items[0]!;
    // 80 at AQL 1.0: letter E, 13 samples, Ac 0.
    expect(lot.sampling.sampleSize).toBe(13);
    const rejected = await svc.quality.recordInspection(
      {
        lotId: lot.id,
        results: [
          { key: 'C1', inspected: 13, defects: 0 },
          { key: 'C2', inspected: 13, defects: 1, note: '스크래치' },
        ],
      } as never,
      inspector,
    );
    expect(rejected.status).toBe('rejected');
    let ncr = await svc.quality.getNcr(rejected.ncr!.id, inspector);
    expect(ncr.severity).toBe('major');
    ncr = await svc.quality.disposeNcr(
      { ncrId: ncr.id, disposition: 'return', note: '전량 반품' } as never,
      qm,
    );
    expect(ncr.rejectedQty).toBe(80);
    po = await svc.orders.get(po.id, buyer);
    expect(po.lines[0]).toMatchObject({ receivedQty: 0, rejectedQty: 80 });
    expect(po.status).toBe('issued');
    // Issuing needs a portal user; supplier 2 has one too. Manual NCR for supplier 2 with a claim.
    let manual = await svc.quality.createNcr(
      {
        supplier: sup2.id,
        item: item.SHF!.code,
        source: 'customer',
        title: '고객 라인 조립 불량',
        description: '고객사 조립 라인에서 축 길이 초과로 조립 불가 3건',
        defectType: 'dimension',
        severity: 'major',
        defectQty: 3,
        claimAmount: 450_000,
      } as never,
      inspector,
    );
    expect(manual.claimCurrency).toBe('KRW');
    expect(manual.can.cancel).toBe(true);
    manual = await svc.quality.issueNcr({ ncrId: manual.id, request8d: false } as never, inspector);
    expect(manual.car).toBeNull();
    manual = await svc.quality.updateNcr({ ncrId: manual.id, claimAmount: 300_000 } as never, inspector);
    const claimMail = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, 'ncr'), eq(outboundMessages.relatedId, manual.id)));
    expect(claimMail.some((m) => m.subject.startsWith('[부적합 비용 청구 변경]'))).toBe(true);
    manual = await svc.quality.cancelNcr(
      { ncrId: manual.id, reason: '고객 측 조립 지그 문제로 확인' },
      inspector,
    );
    expect(manual.status).toBe('cancelled');
  });

  it('runs PPAP rounds: request, submit, reject, interim and approve into the AVL', async () => {
    let p = await svc.quality.createPpap(
      { supplier: sup.id, item: item.SHF!.code, level: 2, reason: 'new_part', drawingRevision: 'B' } as never,
      inspector,
    );
    expect(p.status).toBe('draft');
    expect(p.elements.map((e) => e.element)).toEqual([1, 2, 9, 10, 14, 18]);
    await expect(
      svc.quality.createPpap(
        { supplier: sup.id, item: item.SHF!.code, level: 3, reason: 'other' } as never,
        inspector,
      ),
    ).rejects.toThrow(/진행 중인 PPAP/);
    p = await svc.quality.updatePpap({ ppapId: p.id, elements: [1, 9, 14] } as never, inspector);
    expect(p.elements.map((e) => e.element)).toEqual([1, 9, 14, 18]);
    await expect(svc.quality.portalPpapGet(p.id, portal)).rejects.toThrow();

    p = await svc.quality.requestPpap({ ppapId: p.id }, inspector);
    expect(p).toMatchObject({ status: 'requested', round: 1, dueDate: d(21) });
    await expect(svc.quality.updatePpap({ ppapId: p.id, level: 3 } as never, inspector)).rejects.toThrow();

    // Supplier uploads; submission needs a file per element (a note will do for physical samples).
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    let pv = await svc.quality.portalPpapUpload(p.id, 1, { data: pdf, name: 'drawing.pdf' }, portal);
    await expect(
      svc.quality.portalPpapUpload(p.id, 1, { data: pdf, name: 'x.pdf' }, other),
    ).rejects.toThrow();
    await expect(svc.quality.portalPpapSubmit(p.id, {}, portal)).rejects.toThrow(/9\. .*14\. .*실물.*18\./);
    pv = await svc.quality.portalPpapUpload(p.id, 9, { data: pdf, name: 'dim.pdf' }, portal);
    pv = await svc.quality.portalPpapUpload(p.id, 18, { data: pdf, name: 'psw.pdf' }, portal);
    const tmp = await svc.quality.portalPpapUpload(p.id, 18, { data: pdf, name: 'psw-old.pdf' }, portal);
    const old = tmp.elements.find((e) => e.element === 18)!.files.find((f) => f.name === 'psw-old.pdf')!;
    pv = await svc.quality.portalPpapRemoveFile(p.id, old.fileId, portal);
    expect(pv.elements.find((e) => e.element === 18)!.files).toHaveLength(1);
    pv = await svc.quality.portalPpapNote(p.id, 14, '샘플 5개 CJ 1234567 발송', portal);
    pv = await svc.quality.portalPpapSubmit(p.id, { note: '1차 제출' }, portal);
    expect(pv.status).toBe('submitted');
    expect(pv.canEdit).toBe(false);
    await expect(svc.quality.portalPpapNote(p.id, 14, '변경', portal)).rejects.toThrow();

    // Round 1: dimensional results rejected → round 2.
    p = await svc.quality.getPpap(p.id, inspector);
    expect(p.can.review).toBe(false);
    const verdict = (bad: number[]) =>
      p.elements
        .filter((e) => e.status === 'submitted')
        .map((e) => ({
          element: e.element,
          status: bad.includes(e.element) ? ('rejected' as const) : ('accepted' as const),
          comment: bad.includes(e.element) ? '측정 위치 누락' : undefined,
        }));
    await expect(
      svc.quality.reviewPpap({ ppapId: p.id, decision: 'approved', elements: verdict([9]) } as never, qm),
    ).rejects.toThrow(/승인할 수 없습니다/);
    await expect(
      svc.quality.reviewPpap(
        { ppapId: p.id, decision: 'rejected', elements: verdict([]), comment: '보완' } as never,
        qm,
      ),
    ).rejects.toThrow(/하나 이상/);
    p = await svc.quality.reviewPpap(
      {
        ppapId: p.id,
        decision: 'rejected',
        elements: verdict([9]),
        comment: '치수 성적서 보완 필요',
      } as never,
      qm,
    );
    expect(p).toMatchObject({ status: 'requested', round: 2, dueDate: d(14) });
    expect(p.elements.map((e) => e.status)).toEqual(['accepted', 'rejected', 'accepted', 'accepted']);

    // Round 2: only element 9 is open; the round-1 file does not count.
    await expect(svc.quality.portalPpapSubmit(p.id, {}, portal)).rejects.toThrow(/9\./);
    await expect(
      svc.quality.portalPpapUpload(p.id, 1, { data: pdf, name: 'again.pdf' }, portal),
    ).rejects.toThrow(/적합 상태/);
    await svc.quality.portalPpapUpload(p.id, 9, { data: pdf, name: 'dim-r2.pdf' }, portal);
    await svc.quality.portalPpapSubmit(p.id, {}, portal);
    p = await svc.quality.getPpap(p.id, inspector);

    // Interim approval while the gauge study is pending: element 9 still rejected → conditional AVL.
    await expect(
      svc.quality.reviewPpap(
        { ppapId: p.id, decision: 'interim', elements: verdict([9]), comment: '임시' } as never,
        qm,
      ),
    ).rejects.toThrow(/interimUntil/);
    p = await svc.quality.reviewPpap(
      {
        ppapId: p.id,
        decision: 'interim',
        elements: verdict([9]),
        comment: '게이지 R&R 확인 전까지 임시 승인',
        interimUntil: d(30),
      } as never,
      qm,
    );
    expect(p).toMatchObject({ status: 'interim', round: 3, interimUntil: d(30) });
    let [avl] = await db
      .select()
      .from(avlEntries)
      .where(and(eq(avlEntries.itemId, item.SHF!.id), eq(avlEntries.supplierId, sup.id)));
    expect(avl).toMatchObject({ status: 'conditional', validTo: d(30) });

    // Interim reminder 14 days before expiry, once.
    expect((await svc.quality.tick(d(17))).reminded).toBe(1);
    expect((await svc.quality.tick(d(18))).reminded).toBe(0);

    // Resubmit element 9 and approve → AVL approved.
    pv = await svc.quality.portalPpapGet(p.id, portal);
    expect(pv.canSubmit).toBe(true);
    await svc.quality.portalPpapUpload(p.id, 9, { data: pdf, name: 'dim-r3.pdf' }, portal);
    await svc.quality.portalPpapSubmit(p.id, {}, portal);
    p = await svc.quality.getPpap(p.id, inspector);
    p = await svc.quality.reviewPpap(
      { ppapId: p.id, decision: 'approved', elements: verdict([]) } as never,
      qm,
    );
    expect(p.status).toBe('approved');
    expect(p.reviews.map((r) => r.decision)).toEqual(['rejected', 'interim', 'approved']);
    [avl] = await db
      .select()
      .from(avlEntries)
      .where(and(eq(avlEntries.itemId, item.SHF!.id), eq(avlEntries.supplierId, sup.id)));
    expect(avl).toMatchObject({ status: 'approved', validTo: null });
    await expect(svc.quality.cancelPpap({ ppapId: p.id, reason: '취소합니다' }, inspector)).rejects.toThrow();

    // Due reminders: 5 days before, then overdue (supplier and owner).
    let q = await svc.quality.createPpap(
      { supplier: sup.id, item: item.HSG!.code, level: 1, reason: 'tooling', dueDate: d(10) } as never,
      inspector,
    );
    q = await svc.quality.requestPpap({ ppapId: q.id }, inspector);
    expect(q.elements.map((e) => e.element)).toEqual([18]);
    expect((await svc.quality.tick(d(4))).reminded).toBe(0);
    expect((await svc.quality.tick(d(5))).reminded).toBe(1);
    expect((await svc.quality.tick(d(6))).reminded).toBe(0);
    expect((await svc.quality.tick(d(11))).reminded).toBe(1);
    expect((await svc.quality.tick(d(12))).reminded).toBe(0);
    const reminders = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, 'ppap'), eq(outboundMessages.relatedId, q.id)));
    expect(reminders.filter((m) => m.subject.startsWith('[PPAP 기한 초과]'))).toHaveLength(2);
    q = await svc.quality.cancelPpap({ ppapId: q.id, reason: '금형 이관 취소' }, inspector);
    expect(q.status).toBe('cancelled');
  });
});
