import {
  contracts,
  correctiveActions,
  type EvaluationCriterion,
  files,
  outboundMessages,
  rfxEvents,
  rfxLines,
  rfxQuoteLines,
  rfxQuotes,
  rfxRounds,
  rfxSuppliers,
  roles,
  supplierDocuments,
  suppliers,
  userRoles,
} from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { computeScorecard, metricScore, ranks, validateSheet } from '../src/modules/evaluation/scoring.js';
import { addDays, today } from '../src/modules/pricing/price.service.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

const crit = (over: Partial<EvaluationCriterion>): EvaluationCriterion => ({
  key: 'K',
  area: 'quality',
  name: 'n',
  description: null,
  weight: 50,
  method: 'rating',
  source: null,
  unit: null,
  higherIsBetter: true,
  bands: [],
  elseScore: 0,
  ...over,
});
const GRADES = [
  { grade: 'A', min: 90, label: '우수', consequence: null },
  { grade: 'B', min: 70, label: '보통', consequence: null },
  { grade: 'C', min: 0, label: '미흡', consequence: null },
];

it('maps metric values through bands in both directions', () => {
  const ppm = crit({
    method: 'metric',
    source: 'manual',
    higherIsBetter: false,
    bands: [
      { at: 50, score: 100 },
      { at: 200, score: 80 },
    ],
    elseScore: 20,
  });
  expect(metricScore(ppm, 10)).toBe(100);
  expect(metricScore(ppm, 50)).toBe(100);
  expect(metricScore(ppm, 51)).toBe(80);
  expect(metricScore(ppm, 9999)).toBe(20);
  const otd = crit({ method: 'metric', source: 'manual', bands: [{ at: 95, score: 100 }], elseScore: 10 });
  expect(metricScore(otd, 95)).toBe(100);
  expect(metricScore(otd, 94.9)).toBe(10);
});

it('scores a scorecard with N/A rescaling, adjustments and grades', () => {
  const criteria = [
    crit({ key: 'R', weight: 40 }),
    crit({
      key: 'M',
      weight: 40,
      method: 'metric',
      source: 'rfx_response_rate',
      bands: [{ at: 90, score: 100 }],
    }),
    crit({ key: 'X', weight: 20 }),
  ];
  const entries = new Map([
    [
      'R',
      [
        { evaluatorId: 'a', rating: 5, value: null, na: false },
        { evaluatorId: 'b', rating: 4, value: null, na: false },
      ],
    ],
  ]);
  // M has no data (N/A), X is missing: total over R only.
  const r1 = computeScorecard(criteria, GRADES, {
    entries,
    metrics: { rfx_response_rate: { value: null, detail: '없음' } },
    adjustments: {},
  });
  expect(r1.criteria.find((c) => c.key === 'R')).toMatchObject({ rating: 4.5, score: 90, points: 36 });
  expect(r1.criteria.find((c) => c.key === 'M')).toMatchObject({ na: true, score: null });
  expect(r1.missing).toEqual(['X']);
  expect(r1.total).toBe(90);
  expect(r1.grade).toBe('A');
  const r2 = computeScorecard(criteria, GRADES, {
    entries,
    metrics: { rfx_response_rate: { value: 50, detail: '' } },
    adjustments: { X: { score: 40, na: false, reason: 'r', by: 'x', at: '', from: null } },
  });
  // (90×40 + 0×40 + 40×20) / 100
  expect(r2.total).toBe(44);
  expect(r2.complete).toBe(true);
  expect(r2.grade).toBe('C');
  expect(r2.criteria.find((c) => c.key === 'X')?.origin).toBe('adjusted');
});

it('ranks ties and validates sheets', () => {
  const r = ranks([
    { id: 'a', total: 80 },
    { id: 'b', total: 90 },
    { id: 'c', total: 80 },
    { id: 'd', total: null },
  ]);
  expect([r.get('b'), r.get('a'), r.get('c'), r.get('d')]).toEqual([1, 2, 2, undefined]);
  expect(() => validateSheet([crit({ weight: 60 })], GRADES, [])).toThrow(/100/);
  expect(() => validateSheet([crit({ weight: 100 })], GRADES.slice(0, 2), [])).toThrow(/0점/);
  expect(() => validateSheet([crit({ weight: 100 })], GRADES, ['Z'])).toThrow(/Z/);
  expect(() => validateSheet([crit({ weight: 100 })], GRADES, ['C'])).not.toThrow();
});

describeDb('Supplier evaluation and CAR', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let qa: Actor;
  let outsider: Actor;
  let manager: Actor;
  let exec: Actor;
  let portalA: Actor;
  let portalB: Actor;
  const run = Date.now() % 1e6;
  const sup: Record<string, { id: string; code: string; name: string }> = {};
  const day = today();
  const due = addDays(day, 7);

  const mailsTo = (relatedType: string, relatedId: string) =>
    db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, relatedType), eq(outboundMessages.relatedId, relatedId)));

  const addRole = async (actor: Actor, code: string) => {
    const [role] = await db.select().from(roles).where(eq(roles.code, code));
    await db.insert(userRoles).values({ userId: actor.userId!, roleId: role!.id });
  };

  const addDoc = async (supplierId: string, docType: string) => {
    const [f] = await db
      .insert(files)
      .values({
        originalName: `${docType}.pdf`,
        contentType: 'application/pdf',
        size: 1,
        sha256: 'x',
        storage: 'db',
      })
      .returning();
    await db.insert(supplierDocuments).values({
      supplierId,
      docType,
      fileId: f!.id,
      status: 'verified',
      issuedOn: '2025-01-01',
      expiresOn: '2028-12-31',
    });
  };

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db);
    qa = await makeActor(db, {
      permissions: ['evaluation:read', 'evaluation:write', 'car:read', 'car:write', 'supplier:read'],
    });
    outsider = await makeActor(db, { permissions: ['evaluation:read', 'evaluation:write'] });
    manager = await makeActor(db, { permissions: ['evaluation:read', 'evaluation:manage', 'approval:act'] });
    exec = await makeActor(db, { permissions: ['evaluation:read', 'approval:act'] });
    await addRole(buyer, 'buyer');
    await addRole(qa, 'quality');
    await addRole(manager, 'purchasing_manager');
    await addRole(exec, 'executive');
    for (const [i, key] of ['A', 'B', 'C'].entries()) {
      const s = await svc.suppliers.create(
        {
          name: `평가사${key}-${run}`,
          bizRegNo: bizRegNo(run * 10 + i + 900),
          contacts: [],
          categoryIds: [],
        } as never,
        buyer,
      );
      await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s.id));
      sup[key] = { id: s.id, code: s.code, name: s.name };
    }
    portalA = await makeActor(db, {
      supplierId: sup.A!.id,
      permissions: ['portal:access'],
      channel: 'portal',
    });
    portalB = await makeActor(db, {
      supplierId: sup.B!.id,
      permissions: ['portal:access'],
      channel: 'portal',
    });

    // Measured data: certificates, a signed master agreement, and one opened RFx.
    await addDoc(sup.A!.id, 'iso9001');
    await addDoc(sup.A!.id, 'iso14001');
    await addDoc(sup.C!.id, 'iatf16949');
    await db.insert(contracts).values({
      code: `CTR-T-${run}`,
      title: '기본거래계약',
      kind: 'master',
      status: 'active',
      supplierId: sup.A!.id,
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      signedAt: new Date(),
    });
    const item = await svc.items.create(
      { name: `평가품목-${run}`, itemType: 'component', uom: 'EA', attributes: {} },
      buyer,
    );
    const [rfx] = await db
      .insert(rfxEvents)
      .values({
        code: `RFQ-T-${run}`,
        rfxType: 'rfq',
        title: '평가용 견적',
        status: 'opened',
        publishedAt: new Date(),
      })
      .returning();
    await db.insert(rfxRounds).values({ rfxId: rfx!.id, round: 1, dueAt: new Date(), openedAt: new Date() });
    const [line] = await db
      .insert(rfxLines)
      .values({ rfxId: rfx!.id, lineNo: 1, itemId: item.id, qty: 100, uom: 'EA' })
      .returning();
    for (const [key, price] of [
      ['A', 100],
      ['B', 110],
      ['C', null],
    ] as const) {
      await db
        .insert(rfxSuppliers)
        .values({ rfxId: rfx!.id, supplierId: sup[key]!.id, status: price ? 'quoted' : 'invited' });
      if (price === null) continue;
      const [q] = await db
        .insert(rfxQuotes)
        .values({ rfxId: rfx!.id, supplierId: sup[key]!.id, round: 1, currency: 'KRW' })
        .returning();
      await db
        .insert(rfxQuoteLines)
        .values({ quoteId: q!.id, rfxLineId: line!.id, unitPrice: price, leadTimeDays: 10 });
    }
  });

  it('runs a cycle from scoring through approval, publication, objection and CARs', async () => {
    const templates = await svc.evaluations.listTemplates({ includeInactive: false }, buyer);
    expect(templates.map((t) => t.code)).toEqual(expect.arrayContaining(['STD-ANNUAL', 'STD-QUARTER']));

    let cycle = await svc.evaluations.createCycle(
      {
        name: `2026 하반기 정기평가 ${run}`,
        templateCode: 'STD-ANNUAL',
        periodStart: '2026-07-01',
        periodEnd: '2026-12-31',
        dueDate: due,
        objectionDays: 14,
        suppliers: [sup.A!.code, sup.B!.id, sup.C!.code],
        allApproved: false,
        evaluators: [
          { area: 'quality', users: [qa.userId!] },
          { area: 'cost', users: [buyer.userId!] },
        ],
      },
      buyer,
    );
    expect(cycle.status).toBe('draft');
    expect(cycle.supplierCount).toBe(3);
    expect(cycle.warnings.join()).toMatch(/납기/);
    await expect(svc.evaluations.startCycle({ cycleId: cycle.id }, buyer)).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    // A user without evaluation:write in any role cannot be an evaluator.
    await expect(
      svc.evaluations.updateCycle(
        { cycleId: cycle.id, setEvaluators: [{ area: 'delivery', users: [outsider.userId!] }] },
        buyer,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    cycle = await svc.evaluations.updateCycle(
      {
        cycleId: cycle.id,
        setEvaluators: [
          { area: 'delivery', users: [buyer.userId!] },
          { area: 'development', users: [buyer.userId!] },
        ],
      },
      buyer,
    );
    expect(cycle.warnings).toEqual([]);
    cycle = await svc.evaluations.startCycle({ cycleId: cycle.id }, buyer);
    expect(cycle.status).toBe('scoring');
    expect(cycle.progress.expected).toBe(3 * 3 + 3 * 4); // QA: Q1,Q3,Q4 · buyer: C2,D1,D2,T2
    expect((await mailsTo('evaluation_cycle', cycle.id)).length).toBe(2);

    const sheet = await svc.evaluations.sheet({ cycleId: cycle.id }, qa);
    expect(sheet.criteria.map((c) => c.key)).toEqual(['Q1', 'Q3', 'Q4']);
    await expect(svc.evaluations.sheet({ cycleId: cycle.id }, outsider)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const e = (s: string, criterionKey: string, v: { rating?: number; value?: number; na?: boolean }) => ({
      supplier: s,
      criterionKey,
      ...v,
    });
    await expect(
      svc.evaluations.saveScores({ cycleId: cycle.id, entries: [e(sup.A!.code, 'C2', { rating: 3 })] }, qa),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      svc.evaluations.saveScores({ cycleId: cycle.id, entries: [e(sup.A!.code, 'Q2', { rating: 3 })] }, qa),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(
      svc.evaluations.saveScores({ cycleId: cycle.id, entries: [e(sup.A!.code, 'Q1', {})] }, qa),
    ).rejects.toMatchObject({ code: 'VALIDATION' });

    const saved = await svc.evaluations.saveScores(
      {
        cycleId: cycle.id,
        entries: [
          e(sup.A!.code, 'Q1', { value: 30 }),
          e(sup.A!.code, 'Q3', { rating: 5 }),
          e(sup.A!.code, 'Q4', { rating: 4 }),
          e(sup.B!.code, 'Q1', { value: 800 }),
          e(sup.B!.code, 'Q3', { rating: 2 }),
          e(sup.B!.code, 'Q4', { rating: 2 }),
          e(sup.C!.code, 'Q1', { value: 300 }),
          e(sup.C!.code, 'Q3', { rating: 4 }),
        ],
      },
      qa,
    );
    expect(saved.progress).toEqual({ entered: 8, expected: 9 });
    const buyerEntries = [
      ['A', 4, 99, 5, 4],
      ['B', 2, 88, 2, 3],
      ['C', 4, 93, 4, null],
    ] as const;
    await svc.evaluations.saveScores(
      {
        cycleId: cycle.id,
        entries: buyerEntries.flatMap(([k, c2, d1, d2, t2]) => [
          e(sup[k]!.code, 'C2', { rating: c2 }),
          e(sup[k]!.code, 'D1', { value: d1 }),
          e(sup[k]!.code, 'D2', { rating: d2 }),
          e(sup[k]!.code, 'T2', t2 === null ? { na: true } : { rating: t2 }),
        ]),
      },
      buyer,
    );

    // Reminders go only to evaluators with unfinished sheets, once per stage.
    const before = (await mailsTo('evaluation_cycle', cycle.id)).length;
    expect((await svc.evaluations.tick(addDays(due, -3))).reminded).toBeGreaterThanOrEqual(1);
    const reminders = (await mailsTo('evaluation_cycle', cycle.id)).slice(before);
    expect(reminders.map((m) => m.subject)).toEqual([expect.stringContaining('마감 3일 전')]);
    await svc.evaluations.tick(addDays(due, -2));
    expect((await mailsTo('evaluation_cycle', cycle.id)).length).toBe(before + 1);

    cycle = await svc.evaluations.closeCycle({ cycleId: cycle.id }, buyer);
    expect(cycle.status).toBe('review');
    const byCode = (code: string) => cycle.scorecards.find((s) => s.supplier.code === code)!;
    expect(byCode(sup.A!.code)).toMatchObject({ total: 92, grade: 'A', rank: 1, complete: true });
    expect(byCode(sup.B!.code)).toMatchObject({ total: 38, grade: 'E', complete: true });
    expect(byCode(sup.C!.code)).toMatchObject({ complete: false, missing: 1 });
    await expect(svc.evaluations.submitCycle({ cycleId: cycle.id }, buyer)).rejects.toMatchObject({
      code: 'VALIDATION',
    });

    const scA = await svc.evaluations.scorecard({ scorecardId: byCode(sup.A!.code).id }, buyer);
    const ofA = (k: string) => scA.criteria.find((c) => c.key === k)!;
    expect(ofA('Q2')).toMatchObject({ value: 100, score: 100, origin: 'auto' });
    expect(ofA('C1')).toMatchObject({ value: 100, score: 100 });
    expect(ofA('T1').valueDetail).toMatch(/1건 초대, 1건/);
    expect(ofA('E1')).toMatchObject({ value: 50, score: 60 });
    expect(ofA('E2')).toMatchObject({ value: 50, score: 60 });

    const cId = byCode(sup.C!.code).id;
    await svc.evaluations.adjust(
      {
        scorecardId: cId,
        criterionKey: 'Q4',
        score: 80,
        na: false,
        revert: false,
        reason: '품질팀 구두 확인',
      },
      buyer,
    );
    const scC = await svc.evaluations.adjust(
      {
        scorecardId: cId,
        criterionKey: 'Q4',
        score: 80,
        na: false,
        revert: false,
        reason: '품질팀 확인 결과 반영',
      },
      buyer,
    );
    expect(scC.criteria.find((c) => c.key === 'C1')).toMatchObject({ na: true });
    expect(scC.criteria.find((c) => c.key === 'T1')).toMatchObject({ value: 0, score: 30 });
    expect(scC.criteria.find((c) => c.key === 'Q4')?.adjustment).toMatchObject({ score: 80, from: null });
    expect(scC).toMatchObject({ total: 61.76, grade: 'D', complete: true });

    const bId = byCode(sup.B!.code).id;
    await svc.evaluations.setFeedback(
      { scorecardId: bId, feedback: '불량률과 납기가 기준에 크게 못 미칩니다.' },
      buyer,
    );

    cycle = await svc.evaluations.submitCycle({ cycleId: cycle.id, reason: '하반기 평가 결과 확정' }, buyer);
    expect(cycle.status).toBe('approving');
    const approval = await svc.approvals.get(cycle.approval!.id, manager);
    expect(approval.snapshot).toMatchObject({ supplierCount: 3, carTargets: expect.any(Array) });
    expect((approval.snapshot.carTargets as unknown[]).length).toBe(2);
    expect(approval.steps.map((s) => s.roleCode)).toEqual(['purchasing_manager', 'executive']);
    await svc.approvals.decide({ requestId: approval.id, decision: 'approve' }, manager);
    await svc.approvals.decide({ requestId: approval.id, decision: 'approve' }, exec);

    cycle = await svc.evaluations.getCycle(cycle.id, buyer);
    expect(cycle.status).toBe('published');
    const grades = await db.select({ id: suppliers.id, grade: suppliers.grade }).from(suppliers);
    expect(grades.find((g) => g.id === sup.A!.id)?.grade).toBe('A');
    expect(grades.find((g) => g.id === sup.C!.id)?.grade).toBe('D');

    // CAR drafts for D and E, prefilled with the weak criteria.
    const cars = await db.select().from(correctiveActions).where(eq(correctiveActions.source, 'evaluation'));
    const carB = cars.find((c) => c.supplierId === sup.B!.id)!;
    const carC = cars.find((c) => c.supplierId === sup.C!.id)!;
    expect(cars.filter((c) => c.supplierId === sup.A!.id)).toEqual([]);
    expect(carB).toMatchObject({ status: 'draft', severity: 'major', ownerId: buyer.userId });
    expect(carC).toMatchObject({ status: 'draft', severity: 'minor' });
    expect(carB.findings.map((f) => f.criterionKey)).toEqual(expect.arrayContaining(['Q2', 'Q1', 'E1']));

    // Portal: own published result only, no internal remarks.
    const listA = await svc.evaluations.portalList(portalA);
    expect(listA).toEqual([expect.objectContaining({ grade: 'A', total: 92 })]);
    await expect(svc.evaluations.portalGet(bId, portalA)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const pB = await svc.evaluations.portalGet(bId, portalB);
    expect(pB.feedback).toMatch(/불량률/);
    expect(JSON.stringify(pB)).not.toMatch(/comment|evaluator/);
    expect(pB.canObject).toBe(true);
    await svc.evaluations.portalAcknowledge(bId, portalB);
    const objected = await svc.evaluations.portalObject(
      bId,
      { criterionKey: 'Q1', body: '하반기 불량 800PPM에는 고객 설계 변경 건이 포함되어 있습니다.' },
      portalB,
    );
    expect(objected.canObject).toBe(false);
    await expect(
      svc.evaluations.portalObject(bId, { body: '추가 이의 신청합니다.' }, portalB),
    ).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    const internal = await svc.evaluations.scorecard({ scorecardId: bId }, buyer);
    expect(internal.can.resolve).toBe(true);
    const resolved = await svc.evaluations.resolveObjection(
      {
        objectionId: internal.objections[0]!.id,
        decision: 'accepted',
        response: '설계 변경 건을 제외해 재산정했습니다.',
        adjust: { criterionKey: 'Q1', score: 80, na: false },
      },
      buyer,
    );
    expect(resolved).toMatchObject({ total: 44, grade: 'E' });
    expect(resolved.objections[0]).toMatchObject({ status: 'accepted' });
    const bMails = await mailsTo('evaluation_scorecard', bId);
    expect(bMails.map((m) => m.subject)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('평가 결과'),
        expect.stringContaining('이의신청 수용'),
      ]),
    );
    expect(bMails.length).toBe(2);

    // CAR for a supplier without a portal account cannot be issued.
    await expect(svc.cars.issue({ carId: carC.id }, buyer)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(
      (await svc.cars.cancel({ carId: carC.id, reason: '포털 계정 개설 후 재발행' }, buyer)).status,
    ).toBe('cancelled');

    let car = await svc.cars.issue({ carId: carB.id, responseDueDate: addDays(day, 10) }, buyer);
    expect(car).toMatchObject({ status: 'issued', responseDueDate: addDays(day, 10) });
    await expect(svc.cars.portalGet(carB.id, portalA)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await svc.cars.portalList(portalB)).toEqual([expect.objectContaining({ actionNeeded: true })]);
    const pdf = Buffer.from('%PDF-1.4\n% test\n');
    const att = await svc.cars.portalUpload(carB.id, { data: pdf, name: '원인분석.pdf' }, portalB);
    const plan = {
      containment: '재고 전수 선별',
      rootCause: '금형 마모',
      correctiveAction: '금형 교체',
      preventiveAction: '타수 관리',
      owner: '품질팀장',
      targetDate: addDays(day, 30),
      attachmentIds: [att.id],
    };
    let portalView = await svc.cars.portalSubmitPlan(carB.id, plan, portalB);
    expect(portalView.status).toBe('plan_submitted');
    expect(portalView.responses[0]!.attachments.map((a) => a.name)).toEqual(['원인분석.pdf']);
    car = await svc.cars.review(
      { carId: carB.id, decision: 'rejected', comment: '근본 원인 분석이 부족합니다.' },
      buyer,
    );
    expect(car.status).toBe('issued');
    portalView = await svc.cars.portalSubmitPlan(
      carB.id,
      { ...plan, rootCause: '금형 마모 + 타수 관리 부재 (5Why)', attachmentIds: [] },
      portalB,
    );
    expect(portalView.responses.map((r) => r.round)).toEqual([1, 2]);
    car = await svc.cars.review({ carId: carB.id, decision: 'accepted', comment: '계획 승인' }, buyer);
    expect(car).toMatchObject({ status: 'in_progress', completionDueDate: addDays(day, 30) });
    await expect(svc.cars.portalSubmitPlan(carB.id, plan, portalB)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    await svc.cars.portalSubmitCompletion(
      carB.id,
      { result: '금형 교체 완료, 이후 3주 불량 0', attachmentIds: [] },
      portalB,
    );
    car = await svc.cars.review({ carId: carB.id, decision: 'accepted', comment: '효과 확인, 종결' }, buyer);
    expect(car.status).toBe('closed');
    expect(car.responses.map((r) => `${r.kind}${r.round}:${r.decision}`)).toEqual([
      'plan1:rejected',
      'plan2:accepted',
      'completion1:accepted',
    ]);
    const supplierCarMails = await mailsTo('car', carB.id);
    expect(supplierCarMails.length).toBeGreaterThanOrEqual(5);
  });

  it('reminds CAR due dates, guards templates and cancels cycles', async () => {
    const car = await svc.cars.create(
      {
        supplier: sup.A!.code,
        title: '포장 불량 개선',
        source: 'quality',
        severity: 'minor',
        description: '입고 포장 파손이 반복되고 있습니다.',
        findings: [{ title: '포장 파손 3건' }],
      },
      buyer,
    );
    const due2 = addDays(day, 2);
    await svc.cars.issue({ carId: car.id, responseDueDate: due2 }, buyer);
    expect((await svc.cars.tick(day)).reminded).toBeGreaterThanOrEqual(1);
    const n1 = (await mailsTo('car', car.id)).length;
    await svc.cars.tick(day);
    expect((await mailsTo('car', car.id)).length).toBe(n1);
    await svc.cars.tick(addDays(due2, 1));
    const overdue = (await mailsTo('car', car.id)).slice(n1);
    expect(overdue.map((m) => m.subject)).toEqual([
      expect.stringContaining('기한 초과'),
      expect.stringContaining('기한 초과'),
    ]);
    const listed = await svc.cars.list({ supplier: sup.A!.code, page: 1, pageSize: 20 }, buyer);
    expect(listed.items.map((c) => c.code)).toContain(car.code);
    await expect(svc.cars.update({ carId: car.id, title: '바꿈' }, buyer)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });

    await expect(
      svc.evaluations.saveTemplate(
        {
          code: `T-${run}`,
          name: '잘못된 평가표',
          criteria: [
            {
              key: 'A1',
              area: 'quality',
              name: '품질',
              weight: 60,
              method: 'rating',
              higherIsBetter: true,
              bands: [],
              elseScore: 0,
            },
          ],
          grades: [
            { grade: 'A', min: 80, label: '좋음' },
            { grade: 'B', min: 0, label: '나쁨' },
          ],
        },
        buyer,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    const t = await svc.evaluations.saveTemplate(
      {
        code: `T-${run}`,
        name: '간이 평가표',
        criteria: [
          {
            key: 'a1',
            area: 'quality',
            name: '품질',
            weight: 60,
            method: 'rating',
            higherIsBetter: true,
            bands: [],
            elseScore: 0,
          },
          {
            key: 'a2',
            area: 'esg',
            name: '환경 인증',
            weight: 40,
            method: 'metric',
            source: 'esg_cert',
            higherIsBetter: true,
            bands: [{ at: 100, score: 100 }],
            elseScore: 0,
          },
        ],
        grades: [
          { grade: 'A', min: 80, label: '좋음' },
          { grade: 'B', min: 0, label: '나쁨' },
        ],
        carGrades: ['B'],
      },
      buyer,
    );
    expect(t.criteria.map((c) => c.key)).toEqual(['A1', 'A2']);
    const t2 = await svc.evaluations.saveTemplate({ templateId: t.id, name: '간이 평가표 v2' }, buyer);
    expect(t2.revision).toBe(2);
    await expect(svc.evaluations.saveTemplate({ templateId: t.id, name: 'x y' }, qa)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const cycle = await svc.evaluations.createCycle(
      {
        name: '수시 평가',
        templateId: t.id,
        periodStart: '2026-01-01',
        periodEnd: '2026-06-30',
        dueDate: due,
        objectionDays: 0,
        allApproved: true,
        evaluators: [{ area: 'quality', users: [qa.userId!] }],
      },
      buyer,
    );
    expect(cycle.supplierCount).toBeGreaterThanOrEqual(3);
    const cancelled = await svc.evaluations.cancelCycle({ cycleId: cycle.id, reason: '기간 재설정' }, buyer);
    expect(cancelled.status).toBe('cancelled');
    await expect(svc.evaluations.startCycle({ cycleId: cycle.id }, buyer)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
  });
});
