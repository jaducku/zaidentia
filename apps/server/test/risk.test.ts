import {
  avlEntries,
  esgCampaigns,
  esgResponses,
  outboundMessages,
  roles,
  supplierRiskScores,
  suppliers,
  userRoles,
  users,
} from '@zaidentia/db';
import { and, eq, like } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { measureMetrics } from '../src/modules/evaluation/metrics.js';
import { addDays, today } from '../src/modules/pricing/price.service.js';
import { STANDARD_ESG_QUESTIONS } from '../src/modules/risk/library.js';
import {
  combine,
  esgMissing,
  eventsDimension,
  financialFactors,
  mineralFactor,
  overall,
  scoreEsg,
  supplyDimension,
} from '../src/modules/risk/scoring.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

describe('risk scoring', () => {
  it('scores financial statements by fixed bands', () => {
    const healthy = {
      fiscalYear: 2025,
      revenue: 50_000,
      operatingProfit: 4_000,
      totalAssets: 40_000,
      totalLiabilities: 15_000,
      currentAssets: 20_000,
      currentLiabilities: 8_000,
      creditRating: 'A',
    };
    const f = financialFactors(healthy, { ...healthy, fiscalYear: 2024, revenue: 48_000 });
    expect(f.map((x) => x.score)).toEqual([0, 0, 0, 0, 0]);
    expect(combine(f).score).toBe(0);

    const weak = {
      ...healthy,
      revenue: 30_000,
      operatingProfit: -2_000,
      totalLiabilities: 36_000, // equity 4,000 → debt ratio 900%
      currentAssets: 6_000, // current ratio 75%
      creditRating: 'B',
    };
    const w = financialFactors(weak, { ...healthy, fiscalYear: 2024 }); // revenue -40%
    expect(w.map((x) => x.score)).toEqual([100, 60, 70, 80, 70]);
    // 0.5 × 100 + 0.5 × 76
    expect(combine(w).score).toBe(88);
    expect(combine(w).drivers[0]).toMatch(/부채비율 900%/);
    // Negative equity is the worst case; no data → no factor.
    expect(financialFactors({ ...healthy, totalLiabilities: 41_000 }, null)[0]).toMatchObject({ score: 100 });
    expect(financialFactors(null, null)).toEqual([]);
  });

  it('combines dimensions and keeps one critical area from being averaged away', () => {
    expect(supplyDimension(0, 5).score).toBe(0);
    expect(supplyDimension(3, 25)).toMatchObject({ score: 70 }); // max(60, 50) + 10
    expect(eventsDimension([]).score).toBe(0);
    expect(
      eventsDimension([
        { code: 'A', title: '화재', severity: 'critical' },
        { code: 'B', title: '지연', severity: 'low' },
      ]).score,
    ).toBe(100);
    const none = { score: null, drivers: [] };
    const low = { score: 10, drivers: [] };
    expect(
      overall({
        financial: none,
        supply: low,
        performance: low,
        compliance: none,
        events: { score: 0, drivers: [] },
      }),
    ).toEqual({ score: 7.5, level: 'low' });
    // A critical event lifts the overall to at least 85 even when everything else is fine.
    expect(
      overall({
        financial: low,
        supply: low,
        performance: low,
        compliance: low,
        events: { score: 100, drivers: [] },
      }),
    ).toEqual({ score: 85, level: 'critical' });
    expect(mineralFactor({ metals: ['tin'], smelters: [] })?.score).toBe(50);
    expect(mineralFactor({ metals: ['tin'], smelters: [{ status: 'non_conformant' }] })?.score).toBe(80);
    expect(mineralFactor({ metals: ['tin'], smelters: [{ status: 'conformant' }] })?.score).toBe(0);
  });

  it('scores the standard ESG questionnaire out of 100', () => {
    expect(STANDARD_ESG_QUESTIONS.reduce((s, q) => s + q.points, 0)).toBe(100);
    const all: Record<string, { value: boolean | string | number | null }> = {};
    for (const q of STANDARD_ESG_QUESTIONS) {
      all[q.key] = {
        value:
          q.type === 'yes_no'
            ? q.yesIsGood
            : q.type === 'choice'
              ? q.options![0]!.value
              : q.type === 'number'
                ? 120
                : 'ok',
      };
    }
    expect(scoreEsg(STANDARD_ESG_QUESTIONS, all)).toMatchObject({ score: 100, rating: 'A' });
    // A serious accident (S6 yes) and no GHG measurement cost their points.
    const worse = { ...all, S6: { value: true }, E3: { value: 'none' } };
    const s = scoreEsg(STANDARD_ESG_QUESTIONS, worse);
    expect(s.score).toBe(82);
    expect(s.sections.environment).toBe(75);
    // ISO 14001 "yes" needs a certificate file.
    expect(esgMissing(STANDARD_ESG_QUESTIONS, all, new Map())).toContain('E2 증빙 파일 필요');
    expect(esgMissing(STANDARD_ESG_QUESTIONS, {}, new Map())).toContain('E1 응답 필요');
  });
});

describeDb('Supplier risk and ESG', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let riskMgr: Actor;
  let reader: Actor;
  let portal: Actor;
  let other: Actor;
  let mgrEmail: string;
  const run = Date.now() % 1e6;
  let sup: { id: string; code: string; name: string };
  let sup2: { id: string; code: string; name: string };
  let itemId: string;

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db, { permissions: ['risk:read', 'risk:write', 'supplier:read'] });
    riskMgr = await makeActor(db, { permissions: ['risk:read', 'risk:write', 'risk:manage'] });
    reader = await makeActor(db, { permissions: ['risk:read'] });
    const [role] = await db.select().from(roles).where(eq(roles.code, 'purchasing_manager'));
    await db.insert(userRoles).values({ userId: riskMgr.userId!, roleId: role!.id });
    mgrEmail = (await db.select().from(users).where(eq(users.id, riskMgr.userId!)))[0]!.email;
    const admin = await makeActor(db);
    const mk = async (name: string, seed: number) => {
      const s = await svc.suppliers.create(
        { name, bizRegNo: bizRegNo(run * 10 + seed), contacts: [], categoryIds: [] } as never,
        admin,
      );
      await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s.id));
      return { id: s.id, code: s.code, name: s.name };
    };
    sup = await mk(`RK-${run}`, 950);
    sup2 = await mk(`RK2-${run}`, 951);
    const it = await svc.items.create(
      { name: `RISK-${run}`, itemType: 'component', uom: 'EA', attributes: {} } as never,
      admin,
    );
    itemId = it.id;
    portal = await makeActor(db, { supplierId: sup.id, permissions: ['portal:access'], channel: 'portal' });
    other = await makeActor(db, { supplierId: sup2.id, permissions: ['portal:access'], channel: 'portal' });
  });

  it('scores a supplier from events, financials, single sourcing and documents', async () => {
    let r = await svc.risk.get(sup.code, reader);
    expect(r.level).toBe('low');
    expect(r.dimensions.financial.score).toBeNull();

    // Only approved source of an active item → single source.
    await db.insert(avlEntries).values({ supplierId: sup.id, itemId, status: 'approved' });
    await svc.risk.refresh([sup.id]);
    r = await svc.risk.get(sup.code, reader);
    expect(r.singleSourceItems.map((s) => s.item.id)).toEqual([itemId]);
    expect(r.dimensions.supply.score).toBe(40);
    const ss = await svc.risk.singleSource({ q: `RISK-${run}`, page: 1, pageSize: 20 }, reader);
    expect(ss.items[0]).toMatchObject({ supplier: { id: sup.id } });
    // A second approved source removes it.
    await db.insert(avlEntries).values({ supplierId: sup2.id, itemId, status: 'approved' });
    expect((await svc.risk.singleSource({ q: `RISK-${run}`, page: 1, pageSize: 20 }, reader)).total).toBe(0);
    await db.delete(avlEntries).where(and(eq(avlEntries.itemId, itemId), eq(avlEntries.supplierId, sup2.id)));

    // Weak financials.
    await expect(
      svc.risk.setFinancial({ supplier: sup.code, fiscalYear: 2025, revenue: 1 } as never, reader),
    ).rejects.toThrow(/권한/);
    await expect(
      svc.risk.setFinancial(
        { supplier: sup.code, fiscalYear: 2025, currentAssets: 10, totalAssets: 5 } as never,
        buyer,
      ),
    ).rejects.toThrow(/유동자산/);
    await svc.risk.setFinancial(
      { supplier: sup.code, fiscalYear: 2024, revenue: 50_000, operatingProfit: 2_000 } as never,
      buyer,
    );
    const fin = await svc.risk.setFinancial(
      {
        supplier: sup.code,
        fiscalYear: 2025,
        revenue: 30_000,
        operatingProfit: -2_000,
        totalAssets: 40_000,
        totalLiabilities: 36_000,
        currentAssets: 6_000,
        currentLiabilities: 8_000,
        creditRating: 'B',
        source: '감사보고서',
      } as never,
      buyer,
    );
    expect(fin.financials[0]!.ratios).toEqual({ debtRatio: 900, currentRatio: 75, operatingMargin: -6.7 });
    expect(fin.risk!.dimensions.financial.score).toBe(88);
    // Weighted average of financial 88, supply 40, events 0 is 50, but never below 88 − 15.
    expect(fin.risk).toMatchObject({ score: 73, level: 'high' });

    // The financials list shows every scored supplier with its latest fiscal year.
    const all = await svc.risk.listFinancialsAll({ q: sup.code, page: 1, pageSize: 20 } as never, buyer);
    expect(all.total).toBe(1);
    expect(all.items[0]).toMatchObject({ years: 2, financialScore: 88, latest: { fiscalYear: 2025 } });
    const missing = await svc.risk.listFinancialsAll(
      { q: sup.code, coverage: ['missing'], page: 1, pageSize: 20 } as never,
      buyer,
    );
    expect(missing.total).toBe(0);

    // A critical event; then closing it brings the events dimension back to 0.
    const ev = await svc.risk.createEvent(
      {
        supplier: sup.code,
        category: 'disaster',
        severity: 'critical',
        title: '2공장 화재',
        description: '사출 라인 3기 전소, 복구 6주 예상',
      } as never,
      buyer,
    );
    expect(ev.event.code).toMatch(/^RSK-\d{4}-\d{4}$/);
    expect(ev.risk!.dimensions.events.score).toBe(100);
    const upd = await svc.risk.updateEvent(
      { eventId: ev.event.id, status: 'monitoring', note: '대체 라인 가동' } as never,
      buyer,
    );
    expect(upd.event.notes.map((n) => n.text)).toEqual(['대체 라인 가동']);
    const closed = await svc.risk.closeEvent({ eventId: ev.event.id, comment: '복구 완료' }, buyer);
    expect(closed.event.status).toBe('closed');
    expect(closed.risk!.dimensions.events.score).toBe(0);
    await expect(svc.risk.closeEvent({ eventId: ev.event.id, comment: '중복' }, buyer)).rejects.toThrow(
      /종결/,
    );

    // Level rises from low to high/critical on the second supplier → risk managers are mailed.
    await svc.risk.refresh([sup2.id]);
    await svc.risk.createEvent(
      {
        supplier: sup2.code,
        category: 'financial',
        severity: 'critical',
        title: '회생절차 신청',
        description: '법원에 회생절차 개시 신청',
      } as never,
      buyer,
    );
    const [row] = await db
      .select()
      .from(supplierRiskScores)
      .where(eq(supplierRiskScores.supplierId, sup2.id));
    expect(row).toMatchObject({ level: 'critical', previousLevel: 'low' });
    const mails = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.toAddress, mgrEmail), like(outboundMessages.subject, `%${sup2.name}%`)));
    expect(mails[0]!.subject).toContain('[리스크 심각]');

    const list = await svc.risk.list(
      { levels: ['critical'], q: `RK2-${run}`, page: 1, pageSize: 20 },
      reader,
    );
    expect(list.items.map((i) => i.supplier.id)).toEqual([sup2.id]);
    const dash = await svc.risk.dashboard(reader);
    expect(dash.byLevel.critical).toBeGreaterThanOrEqual(1);
    expect(dash.rising.some((r) => r.supplier.id === sup2.id)).toBe(true);
  });

  it('runs an ESG self-assessment round with evidence, minerals and review', async () => {
    const qs = await svc.esg.listQuestionnaires(reader);
    expect(qs.find((q) => q.code === 'STD-ESG')).toMatchObject({ totalPoints: 100, includeMinerals: true });

    await expect(
      svc.esg.createCampaign({ name: 'x', questionnaire: 'STD-ESG', suppliers: [sup.code] } as never, reader),
    ).rejects.toThrow(/권한/);
    let c = await svc.esg.createCampaign(
      { name: `2026 ESG ${run}`, questionnaire: 'STD-ESG', suppliers: [sup.code, sup2.code] } as never,
      buyer,
    );
    expect(c.status).toBe('draft');
    expect(c.code).toMatch(/^ESG-\d{4}-\d{3}$/);
    // Draft campaigns are invisible on the portal.
    expect((await svc.esg.portalList(portal)).length).toBe(0);
    c = await svc.esg.launchCampaign({ campaignId: c.id, dueDate: addDays(today(), 20) }, buyer);
    expect(c.status).toBe('open');
    const invite = await db
      .select()
      .from(outboundMessages)
      .where(like(outboundMessages.subject, `%${c.name}%`));
    expect(invite.length).toBe(2);

    const list = await svc.esg.portalList(portal);
    expect(list).toHaveLength(1);
    const rid = list[0]!.id;
    await expect(svc.esg.portalGet(rid, other)).rejects.toThrow();

    // Answer everything well except the GHG question; ISO 14001 yes needs a certificate.
    const answers: Record<string, { value: boolean | string | number | null; comment?: string }> = {};
    for (const q of STANDARD_ESG_QUESTIONS) {
      answers[q.key] = {
        value:
          q.type === 'yes_no'
            ? q.yesIsGood
            : q.type === 'choice'
              ? 'none'
              : q.type === 'number'
                ? null
                : null,
      };
    }
    await expect(
      svc.esg.portalSave(rid, { answers: { E1: { value: 'yes' } } } as never, portal),
    ).rejects.toThrow(/예\/아니오/);
    let view = await svc.esg.portalSave(rid, { answers } as never, portal);
    expect(view.status).toBe('draft');
    await expect(svc.esg.portalSubmit(rid, portal)).rejects.toThrow(/E2 증빙 파일 필요/);
    const pdf = Buffer.from('%PDF-1.4\n% iso14001\n%%EOF\n');
    for (const key of ['E1', 'E2', 'S5']) {
      view = await svc.esg.portalUpload(rid, key, { data: pdf, name: `${key}.pdf` }, portal);
    }
    await expect(svc.esg.portalUpload(rid, 'S1', { data: pdf, name: 'x.pdf' }, portal)).rejects.toThrow(
      /증빙을 받지 않습니다/,
    );
    await expect(svc.esg.portalSubmit(rid, portal)).rejects.toThrow(/분쟁광물/);
    await expect(
      svc.esg.portalSave(
        rid,
        {
          answers: {},
          minerals: { metals: ['tin'], smelters: [{ metal: 'gold', name: 'X', status: 'unknown' }] },
        } as never,
        portal,
      ),
    ).rejects.toThrow(/사용 광물에 없는/);
    view = await svc.esg.portalSave(
      rid,
      {
        answers: {},
        minerals: {
          metals: ['tin', 'tantalum'],
          policy: true,
          smelters: [
            { metal: 'tin', name: 'Thaisarco', smelterId: 'cid001898', country: 'TH', status: 'conformant' },
          ],
        },
      } as never,
      portal,
    );
    await expect(svc.esg.portalSubmit(rid, portal)).rejects.toThrow(/탄탈럼/);
    view = await svc.esg.portalSave(
      rid,
      {
        answers: {},
        minerals: {
          metals: ['tin', 'tantalum'],
          policy: true,
          smelters: [
            { metal: 'tin', name: 'Thaisarco', smelterId: 'cid001898', country: 'TH', status: 'conformant' },
            { metal: 'tantalum', name: '미상 제련소', status: 'unknown' },
          ],
        },
      } as never,
      portal,
    );
    view = await svc.esg.portalSubmit(rid, portal);
    expect(view.status).toBe('submitted');
    expect(view.score).toBeNull(); // hidden from the supplier until accepted
    expect(view.canEdit).toBe(false);

    // Buyer side: the self-score is 90 (E3 "none" loses 10 points).
    const resp = await svc.esg.getResponse(rid, reader);
    expect(resp).toMatchObject({ score: 90, rating: 'A', can: { review: false } });
    await expect(
      svc.esg.reviewResponse({ responseId: rid, decision: 'accepted' } as never, buyer),
    ).rejects.toThrow(/권한/);
    const returned = await svc.esg.reviewResponse(
      {
        responseId: rid,
        decision: 'returned',
        comment: '온실가스 측정 계획을 의견란에 적어 주세요.',
      } as never,
      riskMgr,
    );
    expect(returned).toMatchObject({ status: 'returned', round: 2 });
    view = await svc.esg.portalSave(
      rid,
      { answers: { E3: { value: 'planned', comment: '2027년 측정 착수' } } } as never,
      portal,
    );
    view = await svc.esg.portalSubmit(rid, portal);
    const accepted = await svc.esg.reviewResponse(
      { responseId: rid, decision: 'accepted' } as never,
      riskMgr,
    );
    expect(accepted).toMatchObject({ status: 'accepted', score: 92, rating: 'A' });
    expect(accepted.risk!.dimensions.compliance.drivers.join(' ')).toMatch(/확인 불가 제련소 1곳/);
    view = await svc.esg.portalGet(rid, portal);
    expect(view.score).toBe(92);

    // The evaluation metric picks up the accepted score.
    const m = await measureMetrics(db, new Set(['esg_score']), [sup.id], {
      start: addDays(today(), -30),
      end: today(),
    });
    expect(m.get(sup.id)!.esg_score).toMatchObject({ value: 92 });

    // Minerals roll-up and campaign close: the second supplier never answered → expired.
    const report = await svc.esg.mineralsReport({ issuesOnly: true }, reader);
    expect(report.suppliers.find((s) => s.supplier.id === sup.id)?.issues).toEqual(['확인 불가 1곳']);
    expect(report.smelters.some((s) => s.name === '미상 제련소')).toBe(true);
    const tinOnly = await svc.esg.mineralsReport({ metal: ['tin'] }, reader);
    expect(tinOnly.metal).toEqual(['tin']);
    expect(tinOnly.smelters.every((s) => s.metal === 'tin')).toBe(true);
    const both = await svc.esg.mineralsReport({ metal: ['tin', 'tantalum'] }, reader);
    expect(both.smelters.some((s) => s.metal === 'tantalum')).toBe(true);
    const closed = await svc.esg.closeCampaign({ campaignId: c.id }, buyer);
    expect(closed.progress).toMatchObject({ accepted: 1, expired: 1 });
    const r2 = await svc.risk.get(sup2.code, reader);
    expect(r2.dimensions.compliance.drivers.join(' ')).toMatch(/미응답/);
    await expect(svc.esg.portalSave(rid, { answers: {} } as never, portal)).rejects.toThrow();
  });

  it('versions a questionnaire once it has been sent and reminds suppliers', async () => {
    const q = await svc.esg.getQuestionnaire({ code: 'STD-ESG' }, reader);
    const saved = await svc.esg.saveQuestionnaire(
      {
        code: 'STD-ESG',
        name: q.name,
        questions: q.questions.map((x) => ({ ...x, options: x.options })),
        includeMinerals: true,
        active: true,
      } as never,
      riskMgr,
    );
    expect(saved.version).toBe(q.version + 1);
    expect(saved.saved).toMatch(/새 버전/);
    // Unused latest version is edited in place.
    const again = await svc.esg.saveQuestionnaire(
      {
        code: 'STD-ESG',
        name: `${q.name} (개정)`,
        questions: q.questions,
        includeMinerals: true,
        active: true,
      } as never,
      riskMgr,
    );
    expect(again.version).toBe(saved.version);

    const c = await svc.esg.createCampaign(
      { name: `리마인더 ${run}`, questionnaire: 'STD-ESG', suppliers: [sup2.code] } as never,
      buyer,
    );
    await svc.esg.launchCampaign({ campaignId: c.id, dueDate: addDays(today(), 3) }, buyer);
    const r1 = await svc.esg.tick();
    expect(r1.reminded).toBeGreaterThanOrEqual(1);
    const [resp] = await db
      .select()
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(eq(esgCampaigns.id, c.id));
    expect(resp!.esg_responses.reminderStage).toBe('due:7');
    // Same stage is not sent twice; overdue sends once more.
    const count = async () =>
      (
        await db
          .select()
          .from(outboundMessages)
          .where(like(outboundMessages.subject, `%리마인더 ${run}%`))
      ).length;
    const n1 = await count();
    await svc.esg.tick();
    expect(await count()).toBe(n1);
    await svc.esg.tick(addDays(today(), 10));
    expect(await count()).toBe(n1 + 1);
    const [late] = await db.select().from(esgResponses).where(eq(esgResponses.id, resp!.esg_responses.id));
    expect(late!.reminderStage).toBe('due:0');
    const cancelled = await svc.esg.cancelCampaign({ campaignId: c.id, reason: '중복 발송' }, buyer);
    expect(cancelled.status).toBe('cancelled');
  });
});
