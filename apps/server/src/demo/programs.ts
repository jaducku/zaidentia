import {
  carResponses,
  correctiveActions,
  esgCampaigns,
  esgResponses,
  evaluationCycles,
  evaluationObjections,
  evaluationScorecards,
  ncrs,
} from '@zaidentia/db';
import { ALL_PERMISSIONS, type Mineral, type SmelterStatus } from '@zaidentia/shared';
import { msg } from '@zaidentia/shared/i18n';
import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import { t, tr } from '../i18n/content.js';
import type { Actor } from '../modules/actor.js';
import { measureMetrics } from '../modules/evaluation/metrics.js';
import { approveAll, backdateApproval } from './flows.js';
import {
  addDays,
  at,
  type DemoContext,
  earlierOf,
  rewindNumber,
  type SupplierRef,
  simplePdf,
} from './util.js';

/** A staff member acting with every permission (the seed plays all roles). */
export const power = (ctx: DemoContext, key: string): Actor => ({
  ...ctx.staff.get(key)!.actor,
  permissions: new Set(ALL_PERMISSIONS),
});

const approvedSuppliers = (ctx: DemoContext) =>
  [...ctx.sup.values()].filter((s) => s.status === 'approved' && s.userId);

// -------------------------------------------------------------------------------- ESG

const ELECTRONICS = ['CP-SEM', 'CP-MEM', 'CP-DSP', 'CP-PWR', 'CP-INP', 'CP-CON', 'CP-PCB', 'SV-EMS'];
const SMELTERS: Record<Mineral, Array<[name: string, id: string, country: string]>> = {
  tin: [
    ['Malaya Tin Smelting Works', 'CID009101', 'Malaysia'],
    ['Bangka Timah Refinery Unit 2', 'CID009114', 'Indonesia'],
  ],
  tantalum: [
    ['Jiujiang Tantalum Materials', 'CID009203', 'China'],
    ['Ulba Rare Metals Plant', 'CID009217', 'Kazakhstan'],
  ],
  tungsten: [
    ['Hunan Tungsten Powder Works', 'CID009305', 'China'],
    ['Alpine Tungsten Carbide GmbH', 'CID009322', 'Austria'],
  ],
  gold: [
    ['Kyushu Precious Metals Refinery', 'CID009408', 'Japan'],
    ['Geneva Bullion Refiners SA', 'CID009431', 'Switzerland'],
  ],
  cobalt: [
    ['Quzhou Cobalt New Materials', 'CID009507', 'China'],
    ['Kokkola Cobalt Chemicals Oy', 'CID009519', 'Finland'],
  ],
  mica: [['Jharkhand Mica Processing', 'CID009603', 'India']],
};

function esgAnswers(ctx: DemoContext, s: SupplierRef, year: number) {
  const { rng } = ctx;
  const q = s.esg;
  const yes = (pHigh: number, pMid: number, pLow: number) =>
    rng.next() < (q === 'high' ? pHigh : q === 'mid' ? pMid : pLow);
  const v = (value: boolean | number | string | null, comment?: string) => ({
    value,
    comment: comment ?? null,
  });
  const has14001 = s.certs.includes('iso14001');
  const has45001 = s.certs.includes('iso45001');
  const e3 =
    q === 'high'
      ? rng.pick(['verified', 'verified', 'measured'])
      : q === 'mid'
        ? rng.pick(['measured', 'measured', 'planned'])
        : rng.pick(['planned', 'none']);
  const accident = s.key === 'bright' || (q === 'low' && rng.next() < 0.2);
  const sanction = s.key === 'saigon' || s.key === 'everwin';
  const answers: Record<string, { value: boolean | number | string | null; comment: string | null }> = {
    E1: v(q !== 'low' || rng.next() < 0.4),
    E2: v(has14001),
    E3: v(e3),
    E4: v(
      e3 === 'verified' || e3 === 'measured'
        ? Math.round((s.revenue / 1000) * rng.between(1.4, 3.2) * (year % 2 ? 1.04 : 1))
        : null,
    ),
    E5: v(yes(0.95, 0.6, 0.15)),
    E6: v(yes(1, 0.95, 0.7)),
    E7: v(yes(1, 0.98, 0.85)),
    S1: v(yes(1, 1, 0.85)),
    S2: v(
      yes(0.98, 0.85, 0.45),
      q === 'low'
        ? tr('성수기 일부 라인에서 연장근로 한도 초과 사례가 있어 교대조를 증원하고 있습니다.')
        : undefined,
    ),
    S3: v(true),
    S4: v(yes(1, 0.9, 0.55)),
    S5: v(has45001),
    S6: v(
      accident,
      accident
        ? tr('2건의 협착 사고(중상해)가 있었으며 설비 인터록을 보강하고 전 라인 안전 진단을 마쳤습니다.')
        : undefined,
    ),
    S7: v(yes(0.9, 0.5, 0.1)),
    G1: v(yes(1, 0.9, 0.6)),
    G2: v(yes(1, 0.85, 0.4)),
    G3: v(
      sanction,
      sanction ? tr('폐수 배출 기준 초과로 과태료 처분을 받았고 처리 설비를 증설했습니다.') : undefined,
    ),
    G4: v(yes(1, 0.95, 0.7)),
    G5: v(
      q === 'high'
        ? t`${year + 4}년까지 Scope 1·2 배출량 30% 감축(기준 ${year - 3}년), 재생에너지 사용 비율 40% 목표로 추진 중입니다.`
        : null,
    ),
  };
  return answers;
}

function mineralsOf(ctx: DemoContext, s: SupplierRef) {
  const { rng } = ctx;
  const electronic = s.cats.some((c) => ELECTRONICS.includes(c));
  if (!electronic)
    return {
      metals: [] as Mineral[],
      policy: null,
      smelters: [],
      note: tr('제품에 3TG·코발트·운모를 사용하지 않습니다.'),
    };
  const battery = ['sunrise', 'nuri', 'bright'].includes(s.key);
  const metals: Mineral[] = battery ? ['tin', 'gold', 'cobalt'] : ['tin', 'tantalum', 'tungsten', 'gold'];
  const smelters = metals.flatMap((metal) => {
    const pool = SMELTERS[metal];
    const picked = s.esg === 'low' ? pool.slice(0, 1) : pool;
    return picked.map(([name, smelterId, country], i) => {
      let status: SmelterStatus = i === 1 && rng.next() < 0.25 ? 'active' : 'conformant';
      if (s.key === 'sunrise' && metal === 'cobalt') status = i === 0 ? 'unknown' : 'active';
      if (s.key === 'bright' && metal === 'tin') status = 'non_conformant';
      const unknown = status === 'unknown';
      return {
        metal,
        name: unknown ? tr('2차 협력사 확인 중 (양극재 공급사 미회신)') : name,
        smelterId: unknown ? null : smelterId,
        country: unknown ? null : country,
        status,
      };
    });
  });
  return {
    metals,
    policy: s.esg !== 'low',
    smelters,
    note:
      s.key === 'sunrise' ? tr('코발트 제련소는 양극재 공급사에 CMRT 회신을 요청해 둔 상태입니다.') : null,
  };
}

type EsgStage = 'accepted' | 'submitted' | 'returned' | 'draft' | 'requested';

async function fillEsg(ctx: DemoContext, responseId: string, s: SupplierRef, year: number, stage: EsgStage) {
  const { esg } = ctx.svc;
  if (stage === 'requested') return;
  const portal = ctx.portal(s.key);
  const answers = esgAnswers(ctx, s, year);
  if (stage === 'draft') {
    // Started but not finished: the environment section only, no evidence yet.
    const partial = Object.fromEntries(
      Object.entries(answers).filter(([k]) => k.startsWith('E') && k !== 'E2'),
    );
    await esg.portalSave(responseId, { answers: partial }, portal);
    return;
  }
  await esg.portalSave(responseId, { answers, minerals: mineralsOf(ctx, s) }, portal);
  const evidence: Record<string, [string, string]> = {
    E1: ['Environmental Policy', 'environmental-policy.pdf'],
    E2: ['ISO 14001 Certificate', 'iso14001-certificate.pdf'],
    S5: ['ISO 45001 Certificate', 'iso45001-certificate.pdf'],
  };
  for (const [key, [title, name]] of Object.entries(evidence)) {
    if (answers[key]?.value !== true) continue;
    await esg.portalUpload(
      responseId,
      key,
      { data: simplePdf([title, s.name, `Fiscal year ${year}`]), name },
      portal,
    );
  }
  await esg.portalSubmit(responseId, portal);
  if (stage === 'submitted') return;
  const reviewer = power(ctx, 'qa1');
  if (stage === 'returned') {
    await esg.reviewResponse(
      {
        responseId,
        decision: 'returned',
        comment:
          s.esg === 'low'
            ? tr(
                'S2 근로시간 관리 항목의 개선 계획과 일정이 빠져 있습니다. 교대조 운영 계획을 의견란에 적어 다시 제출해 주세요.',
              )
            : tr(
                'E4 온실가스 배출량이 전년 대비 크게 달라졌습니다. 산정 범위(사업장)와 근거 자료를 첨부해 주세요.',
              ),
      },
      reviewer,
    );
    return;
  }
  await esg.reviewResponse(
    {
      responseId,
      decision: 'accepted',
      comment: s.esg === 'low' ? tr('취약 항목은 하반기 현장 점검에서 확인 예정입니다.') : null,
    },
    reviewer,
  );
}

export async function seedEsg(ctx: DemoContext) {
  const { db, rng } = ctx;
  const { esg } = ctx.svc;
  const owner = power(ctx, 'qa1');
  // Open work belongs to the account people log in with.
  const demoUser = power(ctx, 'admin');
  const y = Number(ctx.today.slice(0, 4));
  const targets = approvedSuppliers(ctx);
  const responsesOf = async (campaignId: string) =>
    db
      .select({ id: esgResponses.id, supplierId: esgResponses.supplierId })
      .from(esgResponses)
      .where(eq(esgResponses.campaignId, campaignId));

  // This year's campaign is still collecting answers.
  const launched = addDays(ctx.today, -19);
  const current = await esg.createCampaign(
    {
      name: t`${y}년 협력사 ESG 자가진단`,
      questionnaire: 'STD-ESG',
      suppliers: targets.map((s) => s.id),
      dueDate: addDays(ctx.today, 11),
      message: tr(
        '공급망 실사 대응을 위한 연간 ESG 자가진단입니다. 인증서 등 증빙을 첨부해 주시고, 분쟁광물(3TG)·코발트 제련소 목록은 최신 CMRT/EMRT 기준으로 작성해 주세요.',
      ),
    },
    demoUser,
  );
  await esg.launchCampaign({ campaignId: current.id }, demoUser);
  ctx.live.add(current.id);
  const stageOf = (s: SupplierRef, i: number): EsgStage => {
    if (s.key === 'sunrise') return 'submitted';
    if (s.key === 'bright') return 'returned';
    if (s.key === 'saigon') return 'draft';
    if (s.key === 'everwin') return 'returned';
    if (['goldway', 'lumens', 'keytron'].includes(s.key)) return 'requested';
    return (
      [
        'accepted',
        'accepted',
        'accepted',
        'submitted',
        'accepted',
        'draft',
        'accepted',
        'requested',
        'accepted',
        'submitted',
      ] as const
    )[i % 10]!;
  };
  for (const [i, r] of (await responsesOf(current.id)).entries()) {
    const s = targets.find((x) => x.id === r.supplierId)!;
    const stage = stageOf(s, i);
    await fillEsg(ctx, r.id, s, y, stage);
    const submitted = addDays(launched, rng.int(2, 15));
    await db
      .update(esgResponses)
      .set({
        createdAt: at(launched, 9, 30),
        ...(stage === 'accepted' || stage === 'submitted' || stage === 'returned'
          ? { submittedAt: at(submitted, rng.int(9, 17), rng.int(0, 59)) }
          : {}),
        ...(stage === 'accepted' || stage === 'returned'
          ? { reviewedAt: at(addDays(submitted, rng.int(1, 3)), rng.int(10, 17), rng.int(0, 59)) }
          : {}),
      })
      .where(eq(esgResponses.id, r.id));
    if (stage === 'submitted') ctx.live.add(r.id);
  }
  await db
    .update(esgCampaigns)
    .set({ createdAt: at(addDays(launched, -3), 14), launchedAt: at(launched, 9, 30) })
    .where(eq(esgCampaigns.id, current.id));

  // Last year's campaign is closed; a few suppliers never answered.
  const lastLaunch = `${y - 1}-09-01`;
  const previous = await esg.createCampaign(
    {
      name: t`${y - 1}년 협력사 ESG 자가진단`,
      questionnaire: 'STD-ESG',
      suppliers: targets.filter((s) => !['thermal', 'greenpack'].includes(s.key)).map((s) => s.id),
      dueDate: addDays(ctx.today, 1),
      message: tr('연간 ESG 자가진단입니다. 증빙과 분쟁광물 제련소 목록을 함께 제출해 주세요.'),
    },
    owner,
  );
  await esg.launchCampaign({ campaignId: previous.id }, owner);
  for (const r of await responsesOf(previous.id)) {
    const s = targets.find((x) => x.id === r.supplierId)!;
    const skipped = ['keytron', 'saigon'].includes(s.key);
    if (!skipped) await fillEsg(ctx, r.id, s, y - 1, 'accepted');
    const submitted = addDays(lastLaunch, rng.int(5, 28));
    await db
      .update(esgResponses)
      .set({
        createdAt: at(lastLaunch, 9, 30),
        ...(skipped
          ? {}
          : {
              submittedAt: at(submitted, rng.int(9, 17), rng.int(0, 59)),
              reviewedAt: at(addDays(submitted, rng.int(2, 6)), rng.int(10, 17), rng.int(0, 59)),
            }),
      })
      .where(eq(esgResponses.id, r.id));
  }
  await esg.closeCampaign({ campaignId: previous.id }, owner);
  await db
    .update(esgCampaigns)
    .set({
      code: `ESG-${y - 1}-001`,
      dueDate: `${y - 1}-09-30`,
      createdAt: at(`${y - 1}-08-27`, 14),
      launchedAt: at(lastLaunch, 9, 30),
      closedAt: at(`${y - 1}-10-08`, 17),
    })
    .where(eq(esgCampaigns.id, previous.id));
  await rewindNumber(ctx, 'esg_campaign', String(y));
}

// ------------------------------------------------------------------------- evaluations

const clampRating = (n: number) => Math.max(1, Math.min(5, Math.round(n)));

/** Qualitative ratings an evaluator would give, from the supplier's seeded behaviour. */
function ratingsOf(ctx: DemoContext, s: SupplierRef) {
  const { rng } = ctx;
  const n = () => rng.between(-0.55, 0.55);
  const base = s.rating + 0.45;
  const quality = base - (s.lotReject > 0.04 ? 1 : s.lotReject > 0.02 ? 0.4 : 0);
  const delivery = base - (s.otd < 0.85 ? 1 : s.otd < 0.9 ? 0.5 : 0);
  return {
    Q3: clampRating(quality + n()),
    Q4: clampRating(quality + 0.3 + n()),
    C2: clampRating(base - (s.fin === 'weak' ? 0.5 : 0) + n()),
    D2: clampRating(delivery + n()),
    T2: clampRating(base + n()),
    X1: clampRating(base + n()),
  };
}

const FEEDBACK: Record<string, string> = {
  bright: msg(
    '어댑터 절연·리플 불량이 반복되어 로트 불합격률이 기준을 크게 넘었고 납기 준수율도 최하위입니다. 출하검사 전수화와 근본 원인 대책을 시정조치 요구서로 요청합니다. 다음 평가에서도 E등급이면 물량 축소를 검토합니다.',
  ),
  saigon: msg(
    '사출 외관(웰드라인·색차) 불량과 납기 지연이 이어지고 있습니다. 금형 온도 관리와 건조 조건 표준화, 2교대 전환 계획을 제출해 주세요.',
  ),
  vertex: msg(
    '품질은 안정적이나 할당(allocation) 이슈로 납기 준수율이 낮습니다. 12주 확정 구간 운영과 주간 공급 계획 공유를 요청합니다.',
  ),
  everwin: msg(
    'CNC 가공 치수 산포와 아노다이징 색차 불량이 늘었습니다. 공정능력(Cpk) 개선 계획과 금형·지그 점검 결과를 제출해 주세요.',
  ),
  sunrise: msg('셀 용량 편차와 납기 지연이 있습니다. 분쟁광물(코발트) 제련소 확인도 조속히 마무리해 주세요.'),
  hefei: msg('패널 휘점·무라 불량률 개선이 필요합니다. 출하 전 에이징 조건 강화 결과를 공유해 주세요.'),
  pacific: msg('HDD 납기 변동이 큽니다. 안전재고(허브) 운영 방안을 협의하고자 합니다.'),
  lumens: msg('카메라 모듈 수율과 환경 인증 갱신 일정을 확인해 주세요.'),
};

interface CyclePlan {
  name: string;
  template: 'STD-ANNUAL' | 'STD-QUARTER';
  start: string;
  end: string;
  suppliers: SupplierRef[];
  /** Day the result went out; null leaves the cycle in scoring. */
  published: string | null;
  /** Runs while the result is fresh, before the cycle is moved to its dates. */
  whilePublished?: (cycle: CycleView) => Promise<void>;
  /** Staff key of the cycle's owner (default: a buyer). */
  owner?: string;
}

type CycleView = Awaited<ReturnType<DemoContext['svc']['evaluations']['getCycle']>>;

async function runCycle(ctx: DemoContext, plan: CyclePlan) {
  const { db } = ctx;
  const { evaluations } = ctx.svc;
  const owner = power(ctx, plan.owner ?? 'buyerEms');
  const evaluator = {
    quality: power(ctx, 'qa1'),
    cost: power(ctx, 'buyerSemi'),
    delivery: power(ctx, 'buyerMech'),
    development: power(ctx, plan.published === null ? 'admin' : 'buyerEms'),
  };
  let cycle = await evaluations.createCycle(
    {
      name: plan.name,
      templateCode: plan.template,
      periodStart: plan.start,
      periodEnd: plan.end,
      dueDate: addDays(ctx.today, 9),
      objectionDays: 14,
      suppliers: plan.suppliers.map((s) => s.id),
      allApproved: false,
      evaluators: Object.entries(evaluator).map(([area, a]) => ({
        area: area as 'quality',
        users: [a.userId!],
      })),
    },
    owner,
  );
  cycle = await evaluations.startCycle({ cycleId: cycle.id }, owner);
  const measured = await measureMetrics(
    db,
    new Set(['po_otd', 'receipt_ppm'] as const),
    plan.suppliers.map((s) => s.id),
    {
      start: plan.start,
      end: plan.end,
    },
  );
  const scoring = plan.published === null;
  for (const [area, actor] of Object.entries(evaluator)) {
    // An unfinished cycle: quality is done, two buyers are half way, the third has not started.
    if (scoring && area === 'development') continue;
    const sheet = await evaluations.sheet({ cycleId: cycle.id, area: area as 'quality' }, actor);
    const keys = sheet.criteria.map((c) => c.key);
    if (!keys.length) continue;
    const entries = plan.suppliers.flatMap((s, i) => {
      if (scoring && area !== 'quality' && i % 2) return [];
      const r = ratingsOf(ctx, s) as Record<string, number>;
      const m = measured.get(s.id) ?? {};
      return keys.map((criterionKey) => {
        if (criterionKey === 'Q1') {
          const ppm = m.receipt_ppm?.value;
          return ppm === undefined || ppm === null
            ? { supplier: s.id, criterionKey, na: true }
            : { supplier: s.id, criterionKey, value: Math.round(ppm) };
        }
        if (criterionKey === 'D1') {
          const otd = m.po_otd?.value;
          return otd === undefined || otd === null
            ? { supplier: s.id, criterionKey, na: true }
            : { supplier: s.id, criterionKey, value: Math.round(otd * 10) / 10 };
        }
        return { supplier: s.id, criterionKey, rating: r[criterionKey] ?? clampRating(s.rating) };
      });
    });
    for (let i = 0; i < entries.length; i += 400)
      await evaluations.saveScores({ cycleId: cycle.id, entries: entries.slice(i, i + 400) }, actor);
  }
  if (scoring) {
    ctx.live.add(cycle.id);
    const started = addDays(ctx.today, -5);
    await db
      .update(evaluationCycles)
      .set({ createdAt: at(addDays(started, -2), 15), startedAt: at(started, 9, 10) })
      .where(eq(evaluationCycles.id, cycle.id));
    return cycle;
  }

  cycle = await evaluations.closeCycle({ cycleId: cycle.id }, owner);
  for (const sc of cycle.scorecards) {
    const s = plan.suppliers.find((x) => x.id === sc.supplier.id)!;
    if (!sc.complete) throw new Error(`demo evaluation ${plan.name}: ${s.name} is incomplete`);
    const feedback = FEEDBACK[s.key];
    const text = feedback && tr(feedback);
    if (text && ['C', 'D', 'E'].includes(sc.grade ?? ''))
      await evaluations.setFeedback({ scorecardId: sc.id, feedback: text }, owner);
  }
  cycle = await evaluations.submitCycle({ cycleId: cycle.id, reason: t`${plan.name} 결과 확정` }, owner);
  const requestId = cycle.approval!.id;
  await approveAll(ctx, requestId, tr('등급 분포와 시정조치 대상 확인했습니다.'));

  if (plan.whilePublished) await plan.whilePublished(await evaluations.getCycle(cycle.id, owner));
  const published = plan.published!;
  const started = addDays(published, -16);
  await backdateApproval(ctx, requestId, addDays(published, -3), published);
  await db
    .update(evaluationCycles)
    .set({
      dueDate: addDays(published, -6),
      createdAt: at(addDays(started, -3), 15),
      startedAt: at(started, 9, 10),
      closedAt: at(addDays(published, -5), 17, 30),
      publishedAt: at(published, 16, 45),
    })
    .where(eq(evaluationCycles.id, cycle.id));
  await db
    .update(evaluationScorecards)
    .set({ metricsAt: at(addDays(published, -5), 17, 30) })
    .where(eq(evaluationScorecards.cycleId, cycle.id));
  return evaluations.getCycle(cycle.id, owner);
}

/** Half-year before the one that contains `day`, and the one before that. */
function pastHalves(day: string) {
  const y = Number(day.slice(0, 4));
  const second = Number(day.slice(5, 7)) >= 7;
  const half = (year: number, h: 1 | 2) => ({
    year,
    h,
    label: h === 1 ? t`${year}년 상반기` : t`${year}년 하반기`,
    start: `${year}-${h === 1 ? '01-01' : '07-01'}`,
    end: `${year}-${h === 1 ? '06-30' : '12-31'}`,
  });
  return second ? [half(y - 1, 2), half(y, 1)] : [half(y - 1, 1), half(y - 1, 2)];
}

export async function seedEvaluations(ctx: DemoContext) {
  const { db, rng } = ctx;
  const { evaluations } = ctx.svc;
  const owner = power(ctx, 'buyerEms');
  const all = approvedSuppliers(ctx);
  const [older, newer] = pastHalves(ctx.today) as [
    ReturnType<typeof pastHalves>[number],
    ReturnType<typeof pastHalves>[number],
  ];

  const acknowledge = async (cycle: CycleView, published: string, share: number) => {
    for (const sc of cycle.scorecards) {
      const s = all.find((x) => x.id === sc.supplier.id)!;
      if (rng.next() > share) continue;
      await evaluations.portalAcknowledge(sc.id, ctx.portal(s.key));
      await db
        .update(evaluationScorecards)
        .set({ acknowledgedAt: at(addDays(published, rng.int(0, 5)), rng.int(9, 18), rng.int(0, 59)) })
        .where(eq(evaluationScorecards.id, sc.id));
    }
  };
  const cardOf = (cycle: CycleView, key: string) =>
    cycle.scorecards.find((sc) => sc.supplier.id === ctx.sup.get(key)!.id);

  // Two regular cycles in the past.
  const olderPublished = addDays(older.end, 26);
  const first = await runCycle(ctx, {
    name: t`${older.label} 정기평가`,
    template: 'STD-ANNUAL',
    start: older.start,
    end: older.end,
    suppliers: all.filter((s) => !['greenpack', 'thermal'].includes(s.key)),
    published: olderPublished,
  });
  await acknowledge(first, olderPublished, 1);
  await closeEvaluationCars(ctx, first.id, olderPublished);

  const newerPublished = earlierOf(addDays(newer.end, 24), addDays(ctx.today, -30));
  const second = await runCycle(ctx, {
    name: t`${newer.label} 정기평가`,
    template: 'STD-ANNUAL',
    start: newer.start,
    end: newer.end,
    suppliers: all,
    published: newerPublished,
    whilePublished: async (cycle) => {
      // One supplier contested its delivery score and was heard.
      const contested = cardOf(cycle, 'pacific');
      if (contested) {
        await evaluations.portalObject(
          contested.id,
          {
            criterionKey: 'D1',
            body: tr(
              '납기 지연으로 집계된 발주 중 3건은 귀사 요청으로 입고일을 2주 늦춘 건입니다. 변경 합의 메일을 첨부하오니 제외 후 재산정을 요청드립니다.',
            ),
          },
          ctx.portal('pacific'),
        );
        const detail = await evaluations.scorecard({ scorecardId: contested.id }, owner);
        const objection = detail.objections[0]!;
        const d1 = detail.criteria.find((c) => c.key === 'D1');
        await evaluations.resolveObjection(
          {
            objectionId: objection.id,
            decision: 'accepted',
            response: tr(
              '납기 변경 합의 3건을 확인해 제외하고 재산정했습니다. 변경 합의는 앞으로 포털의 발주 변경 요청으로 남겨 주세요.',
            ),
            adjust: { criterionKey: 'D1', score: Math.min(100, (d1?.score ?? 60) + 20), na: false },
          },
          owner,
        );
        await db
          .update(evaluationObjections)
          .set({
            createdAt: at(addDays(newerPublished, 4), 11, 20),
            respondedAt: at(addDays(newerPublished, 8), 15, 5),
          })
          .where(eq(evaluationObjections.id, objection.id));
      }
    },
  });
  await acknowledge(second, newerPublished, 1);
  await closeEvaluationCars(ctx, second.id, newerPublished);

  // A recent quarterly review of the suppliers that scored C or lower: results are out and the
  // objection window is open.
  const low = new Set(
    second.scorecards.filter((sc) => ['C', 'D', 'E'].includes(sc.grade ?? '')).map((sc) => sc.supplier.id),
  );
  const watched = all.filter((s) => low.has(s.id));
  const qEnd = addDays(`${ctx.today.slice(0, 7)}-01`, -1);
  const qStart = `${addDays(`${qEnd.slice(0, 7)}-01`, -140).slice(0, 7)}-01`;
  const quarterPublished = addDays(ctx.today, -6);
  const quarter = await runCycle(ctx, {
    name: t`${qStart.slice(0, 4)}년 ${Number(qStart.slice(5, 7))}~${Number(qEnd.slice(5, 7))}월 중점 관리 협력사 실적평가`,
    template: 'STD-QUARTER',
    start: qStart,
    end: qEnd,
    suppliers: watched,
    published: quarterPublished,
    owner: 'admin',
  });
  await acknowledge(quarter, quarterPublished, 0.6);
  const open = cardOf(quarter, 'everwin');
  if (open) {
    await evaluations.portalObject(
      open.id,
      {
        criterionKey: 'Q1',
        body: tr(
          '불량률에 반영된 C 커버 로트 1건은 도면 리비전 변경(R0.3 → R0.5) 전 재고였습니다. 설계 변경 통보 이전 생산분이므로 PPM 산정에서 제외를 요청드립니다.',
        ),
      },
      ctx.portal('everwin'),
    );
    const [objection] = await db
      .select({ id: evaluationObjections.id })
      .from(evaluationObjections)
      .where(eq(evaluationObjections.scorecardId, open.id));
    await db
      .update(evaluationObjections)
      .set({ createdAt: at(addDays(ctx.today, -2), 10, 40) })
      .where(eq(evaluationObjections.id, objection!.id));
    ctx.live.add(open.id);
    ctx.live.add(quarter.id);
  }

  // And one that the evaluators are still filling in.
  const focus = all.filter((s) => s.cats.some((c) => ['CP-MCH', 'CP-PWR', 'CP-THM', 'CP-INJ'].includes(c)));
  await runCycle(ctx, {
    name: tr('기구·전원 협력사 수시평가 (신모델 양산 전 점검)'),
    template: 'STD-QUARTER',
    start: addDays(ctx.today, -91),
    end: addDays(ctx.today, -1),
    suppliers: focus,
    published: null,
    owner: 'admin',
  });
}

/** Corrective actions that an older evaluation raised ran their course. */
async function closeEvaluationCars(ctx: DemoContext, cycleId: string, published: string) {
  const drafts = await evaluationDrafts(ctx, cycleId);
  for (const [i, car] of drafts.entries()) {
    const s = [...ctx.sup.values()].find((x) => x.id === car.supplierId)!;
    await progressCar(ctx, car.id, s, 'closed', addDays(published, 3 + (i % 4)), {
      rejectFirstPlan: i % 3 === 1,
    });
  }
}

async function evaluationDrafts(ctx: DemoContext, cycleId: string) {
  const cards = await ctx.db
    .select({ id: evaluationScorecards.id })
    .from(evaluationScorecards)
    .where(eq(evaluationScorecards.cycleId, cycleId));
  if (!cards.length) return [];
  return ctx.db
    .select({ id: correctiveActions.id, supplierId: correctiveActions.supplierId })
    .from(correctiveActions)
    .where(
      and(
        eq(correctiveActions.status, 'draft'),
        inArray(
          correctiveActions.scorecardId,
          cards.map((c) => c.id),
        ),
      ),
    );
}

// -------------------------------------------------------------------- corrective actions

interface CarStory {
  containment: string;
  rootCause: string;
  correctiveAction: string;
  preventiveAction: string;
  owner: string;
  result: string;
}

const CAR_STORY: Record<string, CarStory> = {
  bright: {
    containment: msg('창고·운송 중 재고 전량 Hi-pot/리플 전수 재검사, 의심 로트(트랜스 2개 로트) 출하 보류'),
    rootCause: msg(
      '트랜스포머 절연 테이프 공급처 변경 후 두께 편차 발생. 변경점(4M) 신고 없이 투입되었고 출하검사가 샘플링(AQL 1.0)이라 유출됨',
    ),
    correctiveAction: msg(
      '절연 테이프를 승인 공급처로 원복, 변경 로트 전량 폐기. 출하 Hi-pot 검사를 전수로 전환하고 리플 측정 항목 추가',
    ),
    preventiveAction: msg('2차 협력사 4M 변경 신고 절차 재교육, 트랜스 입고검사에 절연 두께 측정 추가'),
    owner: msg('품질보증부 Liu Yang 부장'),
    result: msg(
      '절연 테이프 원복 후 6개 로트(42,000대) 출하 Hi-pot 전수 불량 0건. 4M 변경 신고서 양식과 교육 기록 첨부',
    ),
  },
  saigon: {
    containment: msg('보유 재고 3개 로트 전수 외관 선별, 한도견본 재배포'),
    rootCause: msg(
      '금형 온도 조절기 고장으로 고정측 온도가 설정 대비 12℃ 낮았고, 원료 건조 시간이 표준(4시간)에 못 미침',
    ),
    correctiveAction: msg('온도 조절기 교체와 금형 온도 인터록 설치, 건조기 타이머 잠금'),
    preventiveAction: msg('초·중·종물 외관 검사에 색차계 측정 추가, 금형 예방 보전 주기 단축'),
    owner: 'QA Manager Tran Van Minh',
    result: msg(
      '조치 후 4개 로트 연속 색차 ΔE 0.6 이하, 웰드라인 불량 0건. 측정 데이터와 인터록 설치 사진 첨부',
    ),
  },
  hefei: {
    containment: msg('동일 주차 생산 패널 재에이징(4시간) 후 재검사, 휘점 2개 이상 선별'),
    rootCause: msg('셀 공정 이물(파티클) 관리 한도 초과. 클린룸 FFU 필터 교체 주기 초과가 원인'),
    correctiveAction: msg('FFU 필터 전면 교체, 파티클 모니터링 경보 한도 하향'),
    preventiveAction: msg('출하 에이징 2시간 → 4시간 상향 (3개월 한시), 휘점 검사 자동화 도입'),
    owner: '客户质量部 Wang Lei',
    result: msg('필터 교체 후 휘점 불량률 0.9% → 0.2%'),
  },
  everwin: {
    containment: msg('가공 완료 재고 전수 치수 검사(힌지 보스 위치), 불량 312개 선별'),
    rootCause: msg('CNC 5호기 스핀들 열변위 보정 미적용, 지그 클램프 마모'),
    correctiveAction: msg('열변위 보정 적용, 지그 클램프 교체, 초물 3차원 측정 의무화'),
    preventiveAction: msg('지그 수명 관리대장 운영, Cpk 월간 보고'),
    owner: '质量部 Zhang Hui 经理',
    result: msg('힌지 보스 위치 Cpk 0.92 → 1.58로 개선. 3개월 치수 불량 0건 유지'),
  },
  vertex: {
    containment: msg('확정 발주분 우선 배정, 주간 공급 계획 공유'),
    rootCause: msg('웨이퍼 할당 부족과 패키징 리드타임 증가'),
    correctiveAction: msg('12주 확정 구간 물량에 대한 버퍼 재고 운영'),
    preventiveAction: msg('분기별 수요 예측 합의 회의'),
    owner: 'Sales Operations, Daniel Reyes',
    result: msg('확정 구간 납기 준수율 96% 회복'),
  },
};

const GENERIC_STORY: CarStory = {
  containment: msg('재고 전수 선별과 의심 로트 출하 보류'),
  rootCause: msg('작업 표준 미준수와 공정 검사 누락 (5Why 분석 첨부)'),
  correctiveAction: msg('작업 표준 개정과 작업자 재교육, 공정 검사 항목 추가'),
  preventiveAction: msg('월간 내부 심사 항목에 반영'),
  owner: msg('품질팀장'),
  result: msg('조치 후 3개월간 동일 불량 재발 없음. 교육 기록과 검사 데이터 첨부'),
};

/** A story in the installation's language. */
function translateStory(story: CarStory): CarStory {
  return Object.fromEntries(Object.entries(story).map(([k, v]) => [k, tr(v)])) as unknown as CarStory;
}

type CarStage = 'issued' | 'plan_submitted' | 'in_progress' | 'completion_submitted' | 'closed';

/**
 * Walks a drafted or issued corrective action to a stage through the same calls the screens make,
 * then dates each step from the day it was issued.
 */
export async function progressCar(
  ctx: DemoContext,
  carId: string,
  s: SupplierRef,
  stage: CarStage,
  issuedOn: string,
  options: { rejectFirstPlan?: boolean; overdue?: boolean; reviewer?: string } = {},
) {
  const { db } = ctx;
  const { cars } = ctx.svc;
  const reviewer = power(ctx, options.reviewer ?? 'qa1');
  const portal = ctx.portal(s.key);
  const story = translateStory(CAR_STORY[s.key] ?? GENERIC_STORY);
  const [row] = await db.select().from(correctiveActions).where(eq(correctiveActions.id, carId));
  if (row!.status === 'draft') await cars.issue({ carId, responseDueDate: addDays(ctx.today, 7) }, reviewer);
  const order: CarStage[] = ['issued', 'plan_submitted', 'in_progress', 'completion_submitted', 'closed'];
  const reach = (x: CarStage) => order.indexOf(stage) >= order.indexOf(x);
  const target = addDays(ctx.today, 21);
  if (reach('plan_submitted')) {
    const file = await cars.portalUpload(
      carId,
      { data: simplePdf(['8D Report', s.name, story.rootCause]), name: '8D-report.pdf' },
      portal,
    );
    const plan = {
      containment: story.containment,
      rootCause: story.rootCause,
      correctiveAction: story.correctiveAction,
      preventiveAction: story.preventiveAction,
      owner: story.owner,
      targetDate: target,
    };
    if (options.rejectFirstPlan) {
      await cars.portalSubmitPlan(
        carId,
        { ...plan, rootCause: tr('작업자 부주의'), preventiveAction: null, attachmentIds: [] },
        portal,
      );
      await cars.review(
        {
          carId,
          decision: 'rejected',
          comment: tr(
            '근본 원인이 "작업자 부주의"로만 되어 있습니다. 왜 유출되었는지(검출 실패 원인)까지 5Why로 분석해 주세요.',
          ),
        },
        reviewer,
      );
    }
    await cars.portalSubmitPlan(carId, { ...plan, attachmentIds: [file.id] }, portal);
  }
  if (reach('in_progress'))
    await cars.review(
      {
        carId,
        decision: 'accepted',
        comment: tr('원인 분석과 대책이 타당합니다. 완료 후 효과 데이터(3개 로트 이상)를 제출해 주세요.'),
      },
      reviewer,
    );
  if (reach('completion_submitted')) {
    const file = await cars.portalUpload(
      carId,
      {
        data: simplePdf(['Corrective Action Completion', s.name, story.result]),
        name: 'completion-evidence.pdf',
      },
      portal,
    );
    await cars.portalSubmitCompletion(carId, { result: story.result, attachmentIds: [file.id] }, portal);
  }
  if (reach('closed'))
    await cars.review(
      { carId, decision: 'accepted', comment: tr('효과 확인했습니다. 종결합니다.') },
      reviewer,
    );

  // Dates: plan a week after issue, review two days later, completion three to five weeks on.
  const jitter = (s.name.length + s.code.length * 3) % 5;
  const planOn = addDays(issuedOn, (options.rejectFirstPlan ? 4 : 5) + (jitter % 3));
  const steps = await db
    .select()
    .from(carResponses)
    .where(eq(carResponses.carId, carId))
    .orderBy(carResponses.submittedAt);
  let cursor = planOn;
  let completionDue: string | null = null;
  let closedOn: string | null = null;
  for (const r of steps) {
    const submitted =
      r.kind === 'completion' ? addDays(cursor, stage === 'closed' ? 20 + jitter : 12) : cursor;
    const reviewed = r.decision ? addDays(submitted, 2) : null;
    await db
      .update(carResponses)
      .set({ submittedAt: at(submitted, 14, 20), reviewedAt: reviewed ? at(reviewed, 11, 5) : null })
      .where(eq(carResponses.id, r.id));
    cursor = reviewed ? addDays(reviewed, r.decision === 'rejected' ? 3 : 0) : submitted;
    if (r.kind === 'plan' && r.decision === 'accepted') completionDue = addDays(reviewed!, 28);
    if (r.kind === 'completion' && r.decision === 'accepted') closedOn = reviewed;
  }
  await db
    .update(correctiveActions)
    .set({
      createdAt: at(addDays(issuedOn, -1), 16),
      issuedAt: at(issuedOn, 10, 30),
      responseDueDate: addDays(issuedOn, options.overdue ? 7 : 10),
      ...(completionDue ? { completionDueDate: completionDue } : {}),
      ...(closedOn ? { closedAt: at(closedOn, 11, 5) } : {}),
    })
    .where(eq(correctiveActions.id, carId));
  if (stage !== 'closed') ctx.live.add(carId);
}

export async function seedCars(ctx: DemoContext) {
  const { db } = ctx;
  const { cars, quality } = ctx.svc;
  const qa = power(ctx, 'qa1');
  const byId = new Map([...ctx.sup.values()].map((s) => [s.id, s]));

  // Drafts that the latest review raised six days ago (grades D and E): two are out, the rest
  // are still on the buyer's desk.
  const drafts = await db
    .select()
    .from(correctiveActions)
    .where(and(eq(correctiveActions.status, 'draft'), eq(correctiveActions.source, 'evaluation')));
  for (const car of drafts) {
    const s = byId.get(car.supplierId);
    if (!s) continue;
    if (s.key === 'bright' || s.key === 'saigon')
      await progressCar(ctx, car.id, s, 'issued', addDays(ctx.today, -4));
    else {
      await db
        .update(correctiveActions)
        .set({ createdAt: at(addDays(ctx.today, -6), 16, 45) })
        .where(eq(correctiveActions.id, car.id));
      ctx.live.add(car.id);
    }
  }

  // 8D requests on recent nonconformance reports.
  const eightD: Array<[sup: string, stage: CarStage, daysAgo: number]> = [
    ['hefei', 'plan_submitted', 8],
    ['saigon', 'completion_submitted', 27],
    ['everwin', 'closed', 96],
    ['bright', 'in_progress', 26],
  ];
  for (const [key, stage, daysAgo] of eightD) {
    const s = ctx.sup.get(key)!;
    const issuedOn = addDays(ctx.today, -daysAgo);
    // The nearest incoming rejection before that day carries the request.
    const [ncr] = await db
      .select()
      .from(ncrs)
      .where(
        and(
          eq(ncrs.supplierId, s.id),
          eq(ncrs.source, 'incoming'),
          inArray(ncrs.status, ['issued', 'open', 'closed']),
          isNull(ncrs.carId),
          lt(ncrs.createdAt, at(issuedOn, 9)),
        ),
      )
      .orderBy(desc(ncrs.createdAt))
      .limit(1);
    if (!ncr) continue;
    await db
      .update(ncrs)
      .set({
        status: 'open',
        issuedAt: null,
        ackAt: null,
        ackBy: null,
        ackComment: null,
        closedAt: null,
        closeComment: null,
      })
      .where(eq(ncrs.id, ncr.id));
    // The ones waiting for a review sit with the account people log in with.
    const mine = stage === 'plan_submitted' || stage === 'completion_submitted';
    const issued = await quality.issueNcr(
      {
        ncrId: ncr.id,
        request8d: true,
        responseDueDate: addDays(ctx.today, 7),
        message: tr('동일 불량 재발 건입니다. 8D 보고서로 회신 바랍니다.'),
      },
      mine ? power(ctx, 'admin') : qa,
    );
    await db
      .update(ncrs)
      .set({
        issuedAt: at(issuedOn, 10, 30),
        ackAt: daysAgo >= 5 ? at(addDays(issuedOn, 1), 9, 40) : null,
        ackBy: daysAgo >= 5 ? s.userId : null,
      })
      .where(eq(ncrs.id, ncr.id));
    await progressCar(ctx, issued.car!.id, s, stage, issuedOn, {
      rejectFirstPlan: key === 'bright',
      reviewer: mine ? 'admin' : undefined,
    });
    if (stage === 'closed') {
      await quality.closeNcr({ ncrId: ncr.id, comment: tr('8D 완료, 후속 3개 로트 합격 확인') }, qa);
      await db
        .update(ncrs)
        .set({ closedAt: at(addDays(issuedOn, 36), 15) })
        .where(eq(ncrs.id, ncr.id));
    } else {
      ctx.live.add(ncr.id);
    }
  }

  // A delivery-driven request and an audit finding, raised by hand.
  const audit = await cars.create(
    {
      supplier: ctx.sup.get('sunrise')!.id,
      title: tr('정기 공정심사 지적사항 개선 (셀 입고검사·추적성)'),
      source: 'audit',
      severity: 'major',
      description: tr(
        '정기 공정심사에서 확인된 부적합입니다. ① 셀 입고검사 기록에 로트 추적 정보 누락 ② 에이징 공정 온도 기록계 교정 기한 경과 ③ 코발트 제련소 실사 자료 미비. 항목별 개선 계획을 제출해 주세요.',
      ),
      findings: [
        { title: tr('셀 입고검사 로트 추적 정보 누락') },
        { title: tr('에이징 온도 기록계 교정 기한 경과') },
        { title: tr('코발트 제련소 실사 자료 미비') },
      ],
    },
    qa,
  );
  await progressCar(ctx, audit.id, ctx.sup.get('sunrise')!, 'in_progress', addDays(ctx.today, -33));
  const late = await cars.create(
    {
      supplier: ctx.sup.get('pacific')!.id,
      title: tr('엔터프라이즈 HDD 납기 지연 재발 방지'),
      source: 'delivery',
      severity: 'minor',
      description: tr(
        '최근 3개월 확약 납기 대비 평균 6일 지연이 반복되어 서버 조립 라인 계획 변경이 2회 발생했습니다. 허브 재고 운영 등 재발 방지 대책을 제출해 주세요.',
      ),
      findings: [{ title: tr('확약 납기 대비 평균 6일 지연 (최근 3개월)') }],
    },
    power(ctx, 'buyerSemi'),
  );
  await progressCar(ctx, late.id, ctx.sup.get('pacific')!, 'closed', addDays(ctx.today, -120));
  const allocation = await cars.create(
    {
      supplier: ctx.sup.get('vertex')!.id,
      title: tr('GPU 할당 부족에 따른 납기 미준수 개선'),
      source: 'delivery',
      severity: 'major',
      description: tr(
        '최근 9개월 납기 준수율이 70% 수준으로 떨어져 16형 고사양 모델 생산이 3회 중단되었습니다. 확정 구간(12주) 물량 보장 방안과 주간 공급 계획 공유 체계를 제출해 주세요.',
      ),
      findings: [
        { title: tr('납기 준수율 70% 수준 (목표 95%)') },
        { title: tr('확약 납기 변경 통보가 출하 직전에 이루어짐') },
      ],
    },
    power(ctx, 'buyerSemi'),
  );
  await progressCar(ctx, allocation.id, ctx.sup.get('vertex')!, 'issued', addDays(ctx.today, -12), {
    overdue: true,
  });
}
