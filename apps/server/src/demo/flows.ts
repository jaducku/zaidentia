import {
  approvalRequests,
  approvalSteps,
  contractSignatures,
  contracts,
  contractVersions,
  notifications,
  outboundMessages,
  riskEvents,
  supplierFinancials,
} from '@zaidentia/db';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { t, tr } from '../i18n/content.js';
import { BUYER_OF } from './catalog.js';
import { addDays, at, type DemoContext, type SupplierRef } from './util.js';

/** Approves a pending request through every step of its line. */
export async function approveAll(ctx: DemoContext, requestId: string, comment?: string) {
  const { approvals } = ctx.svc;
  const mgr = ctx.staff.get('mgr')!.actor;
  const exec = ctx.staff.get('exec')!.actor;
  await approvals.decide({ requestId, decision: 'approve', comment }, mgr);
  const after = await approvals.get(requestId, mgr);
  if (after.status === 'pending') await approvals.decide({ requestId, decision: 'approve' }, exec);
}

/** Moves an approval that the seed just ran to the day it belongs to. */
export async function backdateApproval(
  ctx: DemoContext,
  requestId: string,
  submitted: string,
  decided: string | null,
) {
  const { db } = ctx;
  await db
    .update(approvalRequests)
    .set({
      createdAt: at(submitted, 10, 12),
      updatedAt: at(decided ?? submitted, 16),
      ...(decided ? { decidedAt: at(decided, 16, 40) } : {}),
    })
    .where(eq(approvalRequests.id, requestId));
  if (decided) {
    const steps = await db.select().from(approvalSteps).where(eq(approvalSteps.requestId, requestId));
    for (const s of steps)
      if (s.decidedAt)
        await db
          .update(approvalSteps)
          .set({ decidedAt: at(decided, 13 + s.stepNo, 5 * s.stepNo) })
          .where(eq(approvalSteps.id, s.id));
  }
}

// ------------------------------------------------------------------------------- risk

const FIN: Record<
  SupplierRef['fin'],
  { margin: number; debt: number; current: number; rating: string; trend: number }
> = {
  strong: { margin: 0.11, debt: 0.38, current: 1.9, rating: 'AA', trend: 1.06 },
  ok: { margin: 0.055, debt: 0.55, current: 1.35, rating: 'BBB', trend: 1.03 },
  weak: { margin: -0.012, debt: 0.81, current: 0.86, rating: 'B', trend: 0.88 },
  distressed: { margin: -0.09, debt: 1.04, current: 0.55, rating: 'CCC', trend: 0.7 },
};

export async function seedRisk(ctx: DemoContext) {
  const { db, rng } = ctx;
  const y = Number(ctx.today.slice(0, 4));
  const analyst = ctx.staff.get('buyerEms')!.id;
  for (const s of ctx.sup.values()) {
    if (s.status === 'prospect') continue;
    const f = FIN[s.fin];
    for (const [i, year] of [y - 2, y - 1].entries()) {
      const revenue = Math.round((s.revenue / (i === 0 ? f.trend : 1)) * rng.between(0.98, 1.02));
      const margin = f.margin + (i === 1 && s.fin === 'weak' ? -0.02 : 0) + rng.between(-0.008, 0.008);
      const assets = Math.round(revenue * rng.between(0.85, 1.15));
      const liabilities = Math.round(
        assets * Math.min(1.1, f.debt + (i === 1 && s.fin === 'weak' ? 0.05 : 0)),
      );
      const currentAssets = Math.round(assets * 0.46);
      const operatingProfit = Math.round(revenue * margin);
      await db
        .insert(supplierFinancials)
        .values({
          supplierId: s.id,
          fiscalYear: year,
          revenue,
          operatingProfit,
          netIncome: Math.round(operatingProfit * (operatingProfit > 0 ? 0.78 : 1.15)),
          totalAssets: assets,
          totalLiabilities: liabilities,
          currentAssets,
          currentLiabilities: Math.round(currentAssets / f.current),
          creditRating: i === 1 && s.key === 'bright' ? 'CCC' : f.rating,
          ratedBy: s.country === 'KR' ? tr('한국기업데이터') : 'D&B',
          source: s.country === 'KR' ? tr('DART 감사보고서') : tr('협력사 제출 감사보고서 (원화 환산)'),
          updatedBy: analyst,
          createdAt: at(`${year + 1}-04-${10 + (s.name.length % 15)}`),
        })
        .onConflictDoNothing();
    }
  }

  const events: Array<{
    sup: string;
    category: (typeof riskEvents.$inferInsert)['category'];
    severity: (typeof riskEvents.$inferInsert)['severity'];
    status: 'open' | 'monitoring' | 'closed';
    daysAgo: number;
    title: string;
    description: string;
    source: string;
    impact: string;
    mitigation: string;
    notes?: Array<[number, string]>;
    close?: string;
  }> = [
    {
      sup: 'bright',
      category: 'financial',
      severity: 'high',
      status: 'open',
      daysAgo: 26,
      title: tr('신용등급 하향 및 유동성 악화'),
      description: tr(
        '주요 고객 물량 이탈로 2분기 연속 영업 적자. 신용등급 B+ → B- 하향, 원자재 대금 지급 지연 정황.',
      ),
      source: tr('D&B 신용 모니터링 알림, 현지 사무소 확인'),
      impact: tr(
        'USB-C 어댑터 65W 물량의 30% 공급 (월 약 1,500대). 대체 공급원(Taoyuan Power) 증량 시 4주 소요.',
      ),
      mitigation: tr('Taoyuan Power 물량 100% 전환 시뮬레이션, 안전재고 3주 → 5주 상향, 선급금 지급 금지'),
      notes: [
        [20, tr('Taoyuan Power에 증량 가능 물량 문의 — 월 2,000대 추가 가능 회신')],
        [9, tr('현지 실사 결과 생산 라인 가동률 55% 수준 확인')],
      ],
    },
    {
      sup: 'bright',
      category: 'quality',
      severity: 'high',
      status: 'open',
      daysAgo: 12,
      title: tr('어댑터 절연·리플 불량 반복'),
      description: tr(
        '최근 4개월 수입검사 불합격 로트 급증. 트랜스 절연 테이프 변경(4M 미신고)이 원인으로 추정.',
      ),
      source: tr('수입검사 이력, NCR'),
      impact: tr('65W 어댑터 라인 투입 지연, 전수 선별 공수 발생'),
      mitigation: tr('시정조치 요구(CAR) 발행, 4M 변경 신고 절차 재교육, 출하검사 성적서 전수 첨부'),
    },
    {
      sup: 'vertex',
      category: 'delivery',
      severity: 'high',
      status: 'monitoring',
      daysAgo: 64,
      title: tr('GPU 할당 물량 축소'),
      description: tr('AI 서버향 수요 급증으로 모바일 GPU 웨이퍼 할당 축소. 확정 납기 대비 2~3주 지연 반복.'),
      source: tr('협력사 통보 (QBR), 분기 할당 회의'),
      impact: tr('ZB-7650 16형 노트북 생산 계획 차질 (월 1,500대 중 최대 400대)'),
      mitigation: tr('분기 할당 물량 계약 명문화 협의, 16주 롤링 포캐스트 제공, 내장 그래픽 SKU 믹스 확대'),
      notes: [[30, tr('4분기 할당 물량 1,300대/월 확정, 부족분은 1월 이월 합의')]],
    },
    {
      sup: 'hsinchu',
      category: 'geopolitical',
      severity: 'medium',
      status: 'monitoring',
      daysAgo: 118,
      title: tr('파운드리 단일 거점 의존 (대만)'),
      description: tr(
        'BMC·EC·PD 컨트롤러 전량을 대만 내 단일 파운드리에서 생산. 지정학 긴장 고조 시 공급 중단 가능성.',
      ),
      source: tr('공급망 매핑 (Tier-2 실사)'),
      impact: tr('전 제품군 공통 부품 (EC, PD 컨트롤러, BMC, TPM)'),
      mitigation: tr('전략 재고 8주 확보, 대체 칩셋 사전 검증(Second source qualification) 착수'),
    },
    {
      sup: 'taihu',
      category: 'geopolitical',
      severity: 'medium',
      status: 'open',
      daysAgo: 37,
      title: tr('서버 섀시 대미 관세 대상 품목 확대'),
      description: tr(
        '중국산 서버 섀시·랙 통합품이 추가 관세 대상에 포함될 예정. 북미향 출하분 원가 상승 예상.',
      ),
      source: tr('통상 뉴스, 관세사 자문'),
      impact: tr('북미향 ZR-760/660 원가 대당 약 60~90달러 상승'),
      mitigation: tr('멕시코 과달라하라 공장 조기 가동 협의, 말레이시아(Penang IM) L10 이관 견적 비교'),
    },
    {
      sup: 'sunrise',
      category: 'compliance',
      severity: 'medium',
      status: 'open',
      daysAgo: 22,
      title: tr('코발트 제련소 정보 미확인'),
      description: tr('ESG 자가진단의 광물 신고에서 코발트 제련소 1곳이 RMI 적합 목록에서 확인되지 않음.'),
      source: tr('ESG 자가진단 응답 검토'),
      impact: tr('54Wh 배터리 팩 — 고객사 책임광물 보고(CMRT/EMRT) 대응 필요'),
      mitigation: tr('제련소 변경 또는 RMAP 심사 참여 계획 제출 요청'),
    },
    {
      sup: 'pacific',
      category: 'disaster',
      severity: 'high',
      status: 'closed',
      daysAgo: 420,
      title: tr('태국 코랏 공장 침수'),
      description: tr('집중호우로 코랏 공장 일부 라인 침수, 3주간 생산 중단.'),
      source: tr('협력사 긴급 통보'),
      impact: tr('엔터프라이즈 HDD 12TB 2개월간 납기 지연'),
      mitigation: tr('싱가포르 창고 재고 우선 배정, 고객 납기 재협의'),
      notes: [[400, tr('생산 재개, 지연 물량 6주 내 만회 계획 접수')]],
      close: tr('생산 정상화 및 지연 물량 전량 입고 확인. 배수 설비 보강 완료 보고서 접수.'),
    },
    {
      sup: 'everwin',
      category: 'labor',
      severity: 'low',
      status: 'closed',
      daysAgo: 300,
      title: tr('춘절 이후 인력 복귀 지연'),
      description: tr('춘절 연휴 이후 CNC 라인 인력 복귀율 70% 수준으로 생산 차질.'),
      source: tr('협력사 주간 보고'),
      impact: tr('A/C 커버 납기 1~2주 지연, 외관 불량률 상승'),
      mitigation: tr('임시 인력 투입, 검사 강화'),
      close: tr('인력 충원 완료, 납기 정상화.'),
    },
    {
      sup: 'goldway',
      category: 'compliance',
      severity: 'critical',
      status: 'closed',
      daysAgo: 250,
      title: tr('재마킹 의심 IC 납품 (위조 부품)'),
      description: tr(
        '스팟 구매한 PD 컨트롤러 2,000개에서 재마킹 흔적 및 데이트코드 불일치 확인. X-ray·디캡 분석 결과 위조 판정.',
      ),
      source: tr('수입검사, 외부 시험소 분석 성적서'),
      impact: tr('해당 로트 전량 격리·폐기, 라인 투입 전 차단'),
      mitigation: tr('거래 차단, 브로커 구매 금지 정책 재공지, 공인 대리점 외 구매 시 임원 승인 의무화'),
      close: tr('거래 차단 완료, 전량 폐기 및 대금 환수.'),
    },
    {
      sup: 'saigon',
      category: 'cyber',
      severity: 'low',
      status: 'closed',
      daysAgo: 160,
      title: tr('랜섬웨어 감염으로 ERP 중단'),
      description: tr('랜섬웨어 감염으로 ERP·MES 3일간 중단. 출하 서류 수기 처리.'),
      source: tr('협력사 통보'),
      impact: tr('LCD 베젤 출하 3일 지연'),
      mitigation: tr('백업 복구 확인, 보안 점검 체크리스트 제출 요청'),
      close: tr('시스템 복구 및 보안 패치 완료 확인.'),
    },
    {
      sup: 'formosa',
      category: 'disaster',
      severity: 'low',
      status: 'monitoring',
      daysAgo: 9,
      title: tr('쿤산 지역 동절기 전력 제한'),
      description: tr('장쑤성 전력 수급 경보로 산업용 전력 순환 제한 예고 (주 1일).'),
      source: tr('현지 정부 공고, 협력사 통보'),
      impact: tr('노트북 L10 조립 주간 캐파 약 15% 감소 가능'),
      mitigation: tr('자가 발전기 가동 계획 확인, 충칭 공장 물량 분산 검토'),
    },
  ];
  const reporter = ctx.staff.get('buyerMech')!;
  for (const e of events) {
    const sup = ctx.sup.get(e.sup);
    if (!sup) continue;
    const occurred = addDays(ctx.today, -e.daysAgo);
    const created = await ctx.svc.risk.createEvent(
      {
        supplier: sup.code,
        category: e.category,
        severity: e.severity,
        title: e.title,
        description: e.description,
        occurredOn: occurred,
        source: e.source,
        impact: e.impact,
        mitigation: e.mitigation,
      },
      ctx.staff.get(BUYER_OF[e.sup] ?? 'buyerMech')!.actor.permissions.has('risk:write')
        ? ctx.staff.get(BUYER_OF[e.sup] ?? 'buyerMech')!.actor
        : ctx.staff.get('admin')!.actor,
    );
    const id = created.event.id;
    const notes = (e.notes ?? []).map(([ago, text]) => ({
      at: at(addDays(ctx.today, -ago), 11).toISOString(),
      by: reporter.name,
      text,
    }));
    if (e.close)
      notes.push({
        at: at(addDays(occurred, 45), 15).toISOString(),
        by: reporter.name,
        text: t`종결: ${e.close}`,
      });
    await db
      .update(riskEvents)
      .set({
        status: e.status,
        notes,
        createdAt: at(addDays(occurred, 1), 9, 30),
        updatedAt: at(
          e.close ? addDays(occurred, 45) : addDays(ctx.today, -(e.notes?.at(-1)?.[0] ?? e.daysAgo - 1)),
          15,
        ),
        ...(e.close
          ? { closedAt: at(addDays(occurred, 45), 15), closedBy: reporter.id, closeComment: e.close }
          : {}),
      })
      .where(eq(riskEvents.id, id));
  }
}

// ------------------------------------------------------------------------------- contracts

interface ContractPlan {
  sup: string;
  template: 'STD-MASTER' | 'STD-QUALITY' | 'STD-NDA';
  /** Days before today the contract started. */
  startedDaysAgo: number;
  /** Days from today to the end (null = open-ended). */
  endsInDays: number | null;
  autoRenew: boolean;
  stage: 'active' | 'signing' | 'approving' | 'changes' | 'draft';
  amount?: number;
  variables?: Record<string, string>;
}

export async function seedContracts(ctx: DemoContext) {
  const { db, rng } = ctx;
  const { contracts: svc } = ctx.svc;
  const plans: ContractPlan[] = [];
  const noQuality = new Set(['bright', 'saigon', 'greenpack', 'sejin']);
  for (const s of ctx.sup.values()) {
    if (s.status !== 'approved') continue;
    const started = rng.int(380, 900);
    let endsIn: number | null = rng.int(200, 700);
    let autoRenew = rng.chance(0.7);
    if (s.key === 'jarl') [endsIn, autoRenew] = [24, false];
    if (s.key === 'keytron') [endsIn, autoRenew] = [58, false];
    if (s.key === 'hanul') [endsIn, autoRenew] = [410, true];
    plans.push({
      sup: s.key,
      template: 'STD-MASTER',
      startedDaysAgo: started,
      endsInDays: endsIn,
      autoRenew,
      stage: 'active',
    });
    if (!noQuality.has(s.key)) {
      const stage =
        s.key === 'nuri'
          ? 'signing'
          : s.key === 'hefei'
            ? 'changes'
            : s.key === 'lumens'
              ? 'approving'
              : 'active';
      plans.push({
        sup: s.key,
        template: 'STD-QUALITY',
        startedDaysAgo: stage === 'active' ? started - rng.int(0, 60) : -14,
        endsInDays: s.key === 'thermal' ? 41 : endsIn === null ? null : endsIn + rng.int(0, 90),
        autoRenew: s.key === 'thermal' ? false : autoRenew,
        stage,
      });
    }
  }
  // Supply agreements with an amount, and NDAs for new development.
  plans.push({
    sup: 'hanul',
    template: 'STD-MASTER',
    startedDaysAgo: 340,
    endsInDays: 390,
    autoRenew: false,
    stage: 'active',
    amount: 68_000_000_000,
  });
  plans.push({
    sup: 'ridge',
    template: 'STD-NDA',
    startedDaysAgo: 210,
    endsInDays: 880,
    autoRenew: false,
    stage: 'active',
    variables: { purpose: tr('차세대 모바일 플랫폼 (2nm) 공동 개발 및 로드맵 공유') },
  });
  plans.push({
    sup: 'saehan',
    template: 'STD-NDA',
    startedDaysAgo: 95,
    endsInDays: 635,
    autoRenew: false,
    stage: 'active',
    variables: { purpose: tr('16형 탠덤 OLED 패널 공동 개발 검토') },
  });
  plans.push({
    sup: 'penang',
    template: 'STD-NDA',
    startedDaysAgo: -7,
    endsInDays: 720,
    autoRenew: false,
    stage: 'draft',
    variables: { purpose: tr('서버 L10 통합 공정 이관 타당성 검토') },
  });

  const titles = {
    'STD-MASTER': tr('물품 기본거래계약서'),
    'STD-QUALITY': tr('품질보증협약서'),
    'STD-NDA': tr('비밀유지계약서'),
  };
  for (const p of plans.sort((a, b) => b.startedDaysAgo - a.startedDaysAgo)) {
    const sup = ctx.sup.get(p.sup)!;
    if (!sup.userId) continue;
    const buyer = ctx.staff.get(BUYER_OF[p.sup] ?? 'buyerMech')!.actor;
    const startDate = addDays(ctx.today, -p.startedDaysAgo);
    const draft = await svc.create(
      {
        templateCode: p.template,
        supplierId: sup.id,
        title: p.amount
          ? t`${ctx.today.slice(0, 4)}년 메모리 장기공급계약 (LTA) - ${tr(sup.name)}`
          : `${titles[p.template]} - ${tr(sup.name)}`,
        startDate,
        endDate: p.endsInDays === null ? null : addDays(ctx.today, p.endsInDays),
        autoRenew: p.autoRenew,
        renewalMonths: p.autoRenew ? 12 : null,
        noticeDays: p.template === 'STD-NDA' ? 30 : 60,
        amount: p.amount ?? null,
        currency: p.amount ? 'KRW' : sup.currency,
        paymentTerms:
          sup.paymentTerms === 'NET30'
            ? tr('월말 마감 후 30일 이내 현금 지급')
            : sup.paymentTerms === 'CASH'
              ? tr('현금 즉시')
              : tr('월말 마감 후 60일 이내 현금 지급'),
        deliveryTerms: tr(sup.deliveryTerms),
        variables: p.variables ?? {},
      },
      buyer,
    );
    if (p.stage === 'draft') continue;
    const signedDay = addDays(startDate, -rng.int(5, 20));
    const sentDay = addDays(signedDay, -rng.int(2, 6));
    const submitDay = addDays(sentDay, -rng.int(1, 4));
    const submitted = await svc.submit(
      {
        contractId: draft.id,
        reason: p.amount
          ? tr('메모리 장기공급계약 체결 (물량·가격 연동 조건)')
          : t`${titles[p.template]} 체결`,
      },
      buyer,
    );
    const approvalId = submitted.approval!.id;
    if (p.stage === 'approving') continue;
    await approveAll(ctx, approvalId);
    if (p.stage === 'signing') continue;
    const portal = ctx.portal(p.sup);
    const view = await svc.portalGet(draft.id, portal);
    if (p.stage === 'changes') {
      await svc.portalRequestChanges(
        draft.id,
        {
          versionNo: view.versionNo,
          comments: [
            {
              clauseKey: null,
              body: tr('불량 발생 시 선별·재작업 비용 청구 상한(월 납품액의 5%)을 명시해 주시기 바랍니다.'),
            },
            { clauseKey: null, body: tr('4M 변경 사전 신고 기한을 90일에서 60일로 조정 요청드립니다.') },
          ],
        },
        portal,
      );
      continue;
    }
    await svc.portalSign(
      draft.id,
      {
        versionNo: view.versionNo,
        sha256: view.sha256,
        signerName: tr(sup.ceo).split(' (')[0]!,
        signerTitle: sup.country === 'KR' ? tr('대표이사') : 'CEO',
        agree: true,
      },
      portal,
      { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0' },
    );
    // Put the whole thing where it belongs in time.
    await backdateApproval(ctx, approvalId, submitDay, sentDay);
    await db
      .update(contracts)
      .set({
        createdAt: at(addDays(submitDay, -3), 14),
        sentAt: at(sentDay, 17),
        signedAt: at(signedDay, 11),
        updatedAt: at(signedDay, 11),
      })
      .where(eq(contracts.id, draft.id));
    await db
      .update(contractVersions)
      .set({ createdAt: at(addDays(submitDay, -3), 14) })
      .where(eq(contractVersions.contractId, draft.id));
    await db
      .update(contractSignatures)
      .set({
        signedAt: sql`case when ${contractSignatures.party} = 'buyer' then ${at(sentDay, 17).toISOString()}::timestamptz else ${at(signedDay, 11).toISOString()}::timestamptz end`,
      })
      .where(eq(contractSignatures.contractId, draft.id));
  }
}

/**
 * Tidies what the service calls of the seed left behind: mail is marked as handled (nothing is
 * sent to the fictional addresses), and only notifications about work that is still open stay
 * unread.
 */
export async function finishDemo(ctx: DemoContext, since: Date) {
  const { db, rng } = ctx;
  await db
    .update(outboundMessages)
    .set({ status: 'sent', sentAt: sql`${outboundMessages.createdAt}` })
    .where(
      and(
        gte(outboundMessages.createdAt, since),
        inArray(outboundMessages.status, ['queued', 'not_configured']),
      ),
    );
  const pending = await db
    .select({ id: approvalRequests.id, subjectId: approvalRequests.subjectId })
    .from(approvalRequests)
    .where(eq(approvalRequests.status, 'pending'));
  const live = new Set(pending.flatMap((p) => [p.id, p.subjectId]));
  const rows = await db
    .select({ id: notifications.id, relatedId: notifications.relatedId })
    .from(notifications)
    .where(and(gte(notifications.createdAt, since), isNull(notifications.readAt)));
  for (const n of rows) {
    if (n.relatedId && (live.has(n.relatedId) || ctx.live.has(n.relatedId))) {
      // Open work: unread, and it arrived over the last two days rather than all at once.
      await db
        .update(notifications)
        .set({ createdAt: new Date(Date.now() - rng.int(8, 2600) * 60_000) })
        .where(eq(notifications.id, n.id));
      continue;
    }
    const when = at(addDays(ctx.today, -rng.int(2, 75)), rng.int(9, 18), rng.int(0, 59));
    await db
      .update(notifications)
      .set({ createdAt: when, readAt: new Date(when.getTime() + rng.int(5, 600) * 60_000), email: 'none' })
      .where(eq(notifications.id, n.id));
  }
}
