import {
  esgCampaignCancelInput,
  esgCampaignCreateInput,
  esgCampaignGetInput,
  esgCampaignLaunchInput,
  esgCampaignListInput,
  esgCampaignRefInput,
  esgCampaignUpdateInput,
  esgFileOpenInput,
  esgMineralsReportInput,
  esgQuestionnaireGetInput,
  esgQuestionnaireListInput,
  esgQuestionnaireSaveInput,
  esgResponseRefInput,
  esgResponseReviewInput,
  RISK_DIMENSIONS,
  RISK_LEVEL_LABELS,
  RISK_SEVERITY_LABELS,
  riskDashboardInput,
  riskEventCloseInput,
  riskEventCreateInput,
  riskEventListInput,
  riskEventUpdateInput,
  riskFinancialListInput,
  riskFinancialSetInput,
  riskGetInput,
  riskListInput,
  riskRecomputeInput,
  riskSingleSourceInput,
  SMELTER_STATUS_LABELS,
  type SmelterStatus,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import type { CampaignSummary } from '../../modules/risk/esg.service.js';
import type { FinancialView, RiskEventView, RiskSummary } from '../../modules/risk/risk.service.js';
import { signFileLink } from '../../platform/signed-link.js';
import { defineTool } from '../types.js';

const VIEW = 'risk';
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const DRAFT = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const OUTWARD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const n = (v: number | null) =>
  v === null ? '-' : v.toLocaleString(intlLocale(), { maximumFractionDigits: 1 });

function riskLine(r: RiskSummary) {
  const moved =
    r.previousLevel && r.previousLevel !== r.level ? t` (이전 ${RISK_LEVEL_LABELS[r.previousLevel]})` : '';
  return t`${r.supplier.code} ${r.supplier.name} — ${r.levelLabel} ${r.score}점${moved}${
    r.openEvents ? t` · 이벤트 ${r.openEvents}건` : ''
  }${r.topDrivers.length ? ` · ${r.topDrivers[0]}` : ''}`;
}

function riskText(r: RiskSummary) {
  const lines = [riskLine(r)];
  for (const d of RISK_DIMENSIONS) {
    const dim = r.dimensions[d];
    lines.push(
      `  ${dim.label}: ${dim.score === null ? t`데이터 없음` : t`${dim.score}점`}${
        dim.drivers.length ? ` — ${dim.drivers.slice(0, 3).join('; ')}` : ''
      }`,
    );
  }
  lines.push(t`  계산 ${r.computedAt.slice(0, 16).replace('T', ' ')}`);
  return lines.join('\n');
}

function eventLine(e: RiskEventView) {
  return `${e.code} [${e.severityLabel}] ${e.statusLabel} · ${e.supplier.name} · ${e.categoryLabel} · ${e.title} · ${e.occurredOn} · eventId=${e.id}`;
}

function eventText(prefix: string, e: RiskEventView) {
  const parts = [`${prefix}${eventLine(e)}`, e.description];
  if (e.impact) parts.push(t`영향: ${e.impact}`);
  if (e.mitigation) parts.push(t`대응: ${e.mitigation}`);
  if (e.source) parts.push(t`출처: ${e.source}`);
  if (e.notes.length)
    parts.push(t`경과:\n${e.notes.map((x) => `  ${x.at.slice(0, 10)} ${x.by ?? ''}: ${x.text}`).join('\n')}`);
  if (e.status !== 'closed') parts.push(t`[종결]은 사용자가 화면에서 누릅니다.`);
  return parts.join('\n');
}

function finLine(f: FinancialView) {
  return t`${f.fiscalYear}년 매출 ${n(f.revenue)} · 영업이익 ${n(f.operatingProfit)} (백만원) · 부채비율 ${
    f.ratios.debtRatio === null ? '-' : `${f.ratios.debtRatio}%`
  } · 유동비율 ${f.ratios.currentRatio === null ? '-' : `${f.ratios.currentRatio}%`} · 영업이익률 ${
    f.ratios.operatingMargin === null ? '-' : `${f.ratios.operatingMargin}%`
  }${f.creditRating ? t` · 신용등급 ${f.creditRating}${f.ratedBy ? `(${f.ratedBy})` : ''}` : ''}`;
}

function campaignLine(c: CampaignSummary) {
  const p = c.progress;
  return t`${c.code} ${c.statusLabel} · ${c.name} · ${c.questionnaire.code} v${c.questionnaire.version} · 대상 ${p.total} / 제출 ${
    p.submitted + p.accepted
  } / 확정 ${p.accepted}${p.returned ? t` / 보완 ${p.returned}` : ''}${p.expired ? t` / 미응답 마감 ${p.expired}` : ''}${
    c.dueDate ? t` · 기한 ${c.dueDate}` : ''
  }${c.averageScore !== null ? t` · 평균 ${c.averageScore}점` : ''} · campaignId=${c.id}`;
}

const riskData = (risk: unknown) => ({ kind: 'risk_supplier' as const, risk });

export const riskTools = [
  // ---------------------------------------------------------------- risk scores
  defineTool({
    name: 'risk_dashboard',
    title: '공급 리스크 현황',
    description:
      '협력사 리스크 등급 분포, 리스크가 높은 협력사, 최근 등급 상승, 진행중인 리스크 이벤트, 단일 공급원 품목, ESG 자가진단 진행 상황을 한눈에 보여줍니다.',
    permission: 'risk:read',
    input: riskDashboardInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (_input, { services, actor }) => {
      const d = await services.risk.dashboard(actor);
      const ev = Object.entries(d.openEvents)
        .map(([k, v]) => `${RISK_SEVERITY_LABELS[k as keyof typeof RISK_SEVERITY_LABELS]} ${v}`)
        .join(', ');
      return {
        text: [
          t`평가 협력사 ${d.scored}곳 — 심각 ${d.byLevel.critical} · 높음 ${d.byLevel.high} · 보통 ${d.byLevel.medium} · 낮음 ${d.byLevel.low}`,
          d.top.length
            ? t`리스크 상위:\n${d.top
                .slice(0, 5)
                .map((r) => `  ${riskLine(r)}`)
                .join('\n')}`
            : '',
          d.rising.length
            ? t`최근 30일 등급 상승:\n${d.rising.map((r) => `  ${riskLine(r)}`).join('\n')}`
            : '',
          t`진행중 리스크 이벤트: ${ev || t`없음`}`,
          t`단일 공급원 품목 ${d.singleSource.items}개 (공급원 리스크 높음 이상 ${d.singleSource.risky}개)`,
          d.esg.openCampaigns.length
            ? t`진행중 ESG 자가진단: ${d.esg.openCampaigns
                .map(
                  (c) =>
                    t`${c.code} 제출 ${c.submitted}/${c.total}${c.toReview ? t` (검토 대기 ${c.toReview})` : ''}`,
                )
                .join(', ')}`
            : t`진행중 ESG 자가진단 없음`,
          d.esg.averageScore !== null
            ? t`ESG 확정 협력사 ${d.esg.acceptedSuppliers}곳 평균 ${d.esg.averageScore}점`
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
        data: { kind: 'risk_dashboard', dashboard: d },
      };
    },
  }),

  defineTool({
    name: 'risk_list',
    title: '협력사 리스크 목록',
    description:
      '협력사를 리스크 점수(0~100, 높을수록 위험) 순으로 보여줍니다. levels로 등급 필터, dimension(financial 재무, supply 공급 집중, performance 품질·납기, compliance 컴플라이언스·ESG, events 리스크 이벤트)을 주면 그 영역 점수 순.',
    permission: 'risk:read',
    input: riskListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.risk.list(input, actor);
      return {
        text: page.items.length
          ? t`협력사 ${page.total}곳:\n${page.items.map((r) => `  ${riskLine(r)}`).join('\n')}`
          : t`해당하는 협력사가 없습니다. 리스크 점수는 승인·거래정지 협력사에 대해 6시간마다 계산됩니다.`,
        data: { kind: 'risk_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'risk_get',
    title: '협력사 리스크 보기',
    description:
      '협력사 한 곳의 리스크 점수와 영역별 근거, 리스크 이벤트, 재무 정보, 단일 공급원 품목, ESG 자가진단 결과, 분쟁광물 신고를 보여줍니다.',
    permission: 'risk:read',
    input: riskGetInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ supplier }, { services, actor }) => {
      const r = await services.risk.get(supplier, actor);
      const parts = [riskText(r)];
      const open = r.events.filter((e) => e.status !== 'closed');
      if (open.length) parts.push(t`진행중 이벤트:\n${open.map((e) => `  ${eventLine(e)}`).join('\n')}`);
      if (r.financials.length) parts.push(t`재무:\n${r.financials.map((f) => `  ${finLine(f)}`).join('\n')}`);
      if (r.singleSourceItems.length)
        parts.push(
          t`단일 공급원 품목: ${r.singleSourceItems.map((s) => `${s.item.code} ${s.item.name}`).join(', ')}`,
        );
      if (r.esg.length)
        parts.push(
          `ESG: ${r.esg
            .map(
              (e) =>
                `${e.campaignCode} ${e.statusLabel}${e.score !== null ? t` ${e.score}점 ${e.rating}` : ''}`,
            )
            .join(', ')}`,
        );
      return { text: parts.join('\n'), data: riskData(r) };
    },
  }),

  defineTool({
    name: 'risk_recompute',
    title: '리스크 다시 계산',
    description:
      '협력사 리스크 점수를 지금 다시 계산합니다 (평소 6시간마다 자동). supplier를 생략하면 전체를 계산합니다.',
    permission: 'risk:write',
    input: riskRecomputeInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.risk.recompute(input, actor);
      if ('detail' in r && r.detail)
        return { text: t`다시 계산했습니다:\n${riskText(r.detail)}`, data: riskData(r.detail) };
      return {
        text: t`협력사 ${r.recomputed}곳을 다시 계산했습니다 (등급 변동 ${'changed' in r ? r.changed : 0}곳).`,
        data: { kind: 'risk_recomputed', ...r },
      };
    },
  }),

  defineTool({
    name: 'risk_single_source',
    title: '단일 공급원 품목',
    description:
      'AVL에 승인(조건부 포함)된 공급원이 하나뿐인 사용중 품목을 공급원의 리스크 점수 순으로 보여줍니다. riskyOnly=true면 공급원이 리스크 높음·심각인 품목만.',
    permission: 'risk:read',
    input: riskSingleSourceInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.risk.singleSource(input, actor);
      return {
        text: page.items.length
          ? t`단일 공급원 품목 ${page.total}개:\n${page.items
              .map(
                (s) =>
                  `  ${s.item.code} ${s.item.name} ← ${s.supplier.name} (${s.avlStatusLabel})${
                    s.risk ? t` · 리스크 ${s.risk.levelLabel} ${s.risk.score}` : ''
                  }${s.openEvents ? t` · 이벤트 ${s.openEvents}건` : ''}`,
              )
              .join('\n')}\n대체 공급원 발굴은 RFx(rfx_create)나 AVL 등록(avl_upsert)으로 진행하세요.`
          : t`단일 공급원 품목이 없습니다.`,
        data: { kind: 'risk_single_source', page, query: input },
      };
    },
  }),

  // ---------------------------------------------------------------- events
  defineTool({
    name: 'risk_event_list',
    title: '리스크 이벤트 목록',
    description:
      '협력사 리스크 이벤트(재해, 부도·회생, 제재, 품질 사고 등)를 보여줍니다. open=true면 대응중·모니터링만.',
    permission: 'risk:read',
    input: riskEventListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.risk.listEvents(input, actor);
      return {
        text: page.items.length
          ? t`리스크 이벤트 ${page.total}건:\n${page.items.map((e) => `  ${eventLine(e)}`).join('\n')}`
          : t`해당하는 리스크 이벤트가 없습니다.`,
        data: { kind: 'risk_event_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'risk_event_create',
    title: '리스크 이벤트 등록',
    description:
      '협력사에 생긴 리스크 이벤트를 기록하고 리스크 점수를 바로 다시 계산합니다. 뉴스·협력사 통보·내부 확인 내용을 사용자가 알려주면 등록하세요. 등급이 높음 이상으로 오르면 리스크 관리자에게 메일이 갑니다.',
    permission: 'risk:write',
    input: riskEventCreateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.risk.createEvent(input, actor);
      return {
        text: t`등록했습니다: ${eventLine(r.event)}${r.risk ? t`\n${r.risk.supplier.name} 리스크: ${r.risk.levelLabel} ${r.risk.score}점` : ''}`,
        data: { kind: 'risk_event', ...r },
      };
    },
  }),

  defineTool({
    name: 'risk_event_update',
    title: '리스크 이벤트 갱신',
    description:
      '리스크 이벤트의 심각도·상태(open 대응중, monitoring 모니터링)·영향·대응 계획을 고치거나 경과 메모(note)를 남깁니다. 종결은 화면에서 합니다.',
    permission: 'risk:write',
    input: riskEventUpdateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.risk.updateEvent(input, actor);
      return { text: eventText(t`갱신했습니다: `, r.event), data: { kind: 'risk_event', ...r } };
    },
  }),

  defineTool({
    name: 'risk_event_close',
    title: '리스크 이벤트 종결',
    description: '리스크 이벤트를 종결하고 리스크 점수를 다시 계산합니다. 화면에서 실행합니다.',
    permission: 'risk:write',
    input: riskEventCloseInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const r = await services.risk.closeEvent(input, actor);
      return { text: eventText(t`종결했습니다: `, r.event), data: { kind: 'risk_event', ...r } };
    },
  }),

  // ---------------------------------------------------------------- financials
  defineTool({
    name: 'risk_financial_list',
    title: '협력사 재무 정보',
    description:
      '협력사 재무 정보를 보여줍니다. 협력사를 생략하면 전체 협력사의 최근 회계연도 재무 목록(검색 q, 등록 여부 coverage, 페이지)을, 협력사를 주면 그 협력사의 연도별 재무와 부채비율·유동비율·영업이익률·신용등급을 보여줍니다.',
    permission: 'risk:read',
    input: riskFinancialListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      if (!input.supplier) {
        const { supplier: _s, ...query } = input;
        const page = await services.risk.listFinancialsAll(input, actor);
        const lines = page.items.map(
          (r) =>
            `- ${r.supplier.name} (${r.supplier.code}) ${r.latest ? finLine(r.latest) : t`재무 정보 없음`}`,
        );
        return {
          text: page.total
            ? [t`협력사 재무 ${page.total}곳 (${page.page}쪽):`, ...lines].join('\n')
            : t`조건에 맞는 협력사가 없습니다.`,
          data: { kind: 'risk_financial_list', page, query },
        };
      }
      const r = await services.risk.listFinancials(input.supplier, actor);
      return {
        text: r.financials.length
          ? t`${r.supplier.name} 재무:\n${r.financials.map((f) => `  ${finLine(f)}`).join('\n')}`
          : t`${r.supplier.name}의 재무 정보가 없습니다. 감사보고서·DART 수치를 알려주시면 등록합니다 (risk_financial_set).`,
        data: { kind: 'risk_financials', ...r },
      };
    },
  }),

  defineTool({
    name: 'risk_financial_set',
    title: '재무 정보 등록',
    description:
      '협력사의 회계연도 재무제표 요약을 등록하거나 고칩니다 (금액 단위: 백만원). 매출·영업이익·자산·부채·유동자산·유동부채와 신용등급을 넣으면 재무 리스크가 계산됩니다. 사용자가 준 감사보고서·DART 자료의 수치만 쓰고 추정하지 마세요.',
    permission: 'risk:write',
    input: riskFinancialSetInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.risk.setFinancial(input, actor);
      const f = r.financials.find((x) => x.fiscalYear === input.fiscalYear)!;
      return {
        text: t`저장했습니다: ${r.supplier.name} ${finLine(f)}${
          r.risk
            ? t`\n재무 리스크 ${r.risk.dimensions.financial.score ?? '-'}점 · 종합 ${r.risk.levelLabel} ${r.risk.score}점`
            : ''
        }`,
        data: { kind: 'risk_financials', ...r },
      };
    },
  }),
];

export const esgTools = [
  // ---------------------------------------------------------------- questionnaires
  defineTool({
    name: 'esg_questionnaire_list',
    title: 'ESG 설문지 목록',
    description: 'ESG 자가진단 설문지(최신 버전)를 보여줍니다. 기본으로 표준 설문 STD-ESG가 있습니다.',
    permission: 'risk:read',
    input: esgQuestionnaireListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (_input, { services, actor }) => {
      const list = await services.esg.listQuestionnaires(actor);
      return {
        text: list.length
          ? t`ESG 설문지:\n${list
              .map(
                (q) =>
                  t`  ${q.code} v${q.version} ${q.name} — ${q.questionCount}문항 ${q.totalPoints}점${
                    q.includeMinerals ? t` · 분쟁광물 포함` : ''
                  }${q.active ? '' : t` · 사용 안 함`} · 발송 ${q.campaigns}회`,
              )
              .join('\n')}`
          : t`등록된 ESG 설문지가 없습니다.`,
        data: { kind: 'esg_questionnaire_list', questionnaires: list },
      };
    },
  }),

  defineTool({
    name: 'esg_questionnaire_get',
    title: 'ESG 설문지 보기',
    description: 'ESG 설문지의 문항, 배점, 증빙 요구를 보여줍니다. version을 생략하면 최신 버전.',
    permission: 'risk:read',
    input: esgQuestionnaireGetInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const q = await services.esg.getQuestionnaire(input, actor);
      return {
        text: t`${q.code} v${q.version} ${q.name} (${q.questionCount}문항, ${q.totalPoints}점${q.includeMinerals ? t`, 분쟁광물 신고 포함` : ''})\n${q.questions
          .map(
            (x) =>
              `  ${x.key} [${x.section}] ${x.text} — ${x.type}${x.points ? t` ${x.points}점` : ''}${
                x.evidence !== 'none' ? t` · 증빙 ${x.evidence}` : ''
              }`,
          )
          .join('\n')}`,
        data: { kind: 'esg_questionnaire', questionnaire: q },
      };
    },
  }),

  defineTool({
    name: 'esg_questionnaire_save',
    title: 'ESG 설문지 저장',
    description:
      'ESG 설문지를 만들거나 고칩니다. 이미 발송에 쓰인 버전은 보존되고 새 버전이 만들어집니다. 문항: key, section(environment|social|governance), text, type(yes_no|choice|number|text), points(배점), yesIsGood, options(choice 보기와 점수), evidence(none|optional|on_yes|required). 점수는 받은 점수 합 ÷ 배점 합 × 100입니다.',
    permission: 'risk:manage',
    input: esgQuestionnaireSaveInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const q = await services.esg.saveQuestionnaire(input, actor);
      return {
        text: t`ESG 설문지 ${q.code} ${q.saved}: ${q.name} (${q.questionCount}문항, ${q.totalPoints}점)`,
        data: { kind: 'esg_questionnaire', questionnaire: q },
      };
    },
  }),

  // ---------------------------------------------------------------- campaigns
  defineTool({
    name: 'esg_campaign_list',
    title: 'ESG 자가진단 캠페인',
    description: 'ESG 자가진단 캠페인(협력사에 설문을 보낸 회차)과 응답 진행률을 보여줍니다.',
    permission: 'risk:read',
    input: esgCampaignListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.esg.listCampaigns(input, actor);
      return {
        text: page.items.length
          ? t`ESG 캠페인 ${page.total}개:\n${page.items.map((c) => `  ${campaignLine(c)}`).join('\n')}`
          : t`ESG 자가진단 캠페인이 없습니다. esg_campaign_create로 만드세요.`,
        data: { kind: 'esg_campaign_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'esg_campaign_get',
    title: 'ESG 캠페인 보기',
    description: '캠페인의 협력사별 응답 상태·점수·등급과 분쟁광물 신고 요약을 보여줍니다.',
    permission: 'risk:read',
    input: esgCampaignGetInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const c = await services.esg.getCampaign(input, actor);
      const buttons = [
        c.can.launch && t`[발송]`,
        c.can.close && t`[마감]`,
        c.can.cancel && t`[취소]`,
        c.responses.some((r) => r.status === 'submitted') && c.can.review && t`[응답 검토]`,
      ].filter(Boolean);
      return {
        text: `${campaignLine(c)}\n${c.responses
          .map(
            (r) =>
              `  ${r.supplier.name} — ${r.statusLabel}${r.score !== null ? t` ${r.score}점 ${r.rating}` : ''}${
                r.noPortalAccount ? t` · 포털 계정 없음` : ''
              } · responseId=${r.id}`,
          )
          .join('\n')}${buttons.length ? t`\n${buttons.join(' ')}은(는) 사용자가 화면에서 누릅니다.` : ''}`,
        data: { kind: 'esg_campaign', campaign: c },
      };
    },
  }),

  defineTool({
    name: 'esg_campaign_create',
    title: 'ESG 캠페인 작성',
    description:
      'ESG 자가진단 캠페인을 작성합니다 (작성중 상태, 아직 발송 안 함). questionnaire는 설문지 코드(기본 STD-ESG), suppliers 또는 allApproved=true로 대상 지정. 발송은 사용자가 화면에서 합니다.',
    permission: 'risk:write',
    input: esgCampaignCreateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const c = await services.esg.createCampaign(input, actor);
      const noPortal = c.responses.filter((r) => r.noPortalAccount).map((r) => r.supplier.name);
      return {
        text: t`작성했습니다: ${campaignLine(c)}${
          noPortal.length ? t`\n포털 계정이 없는 협력사(응답 불가): ${noPortal.join(', ')}` : ''
        }\n[발송]은 사용자가 화면에서 누릅니다.`,
        data: { kind: 'esg_campaign', campaign: c },
      };
    },
  }),

  defineTool({
    name: 'esg_campaign_update',
    title: 'ESG 캠페인 수정',
    description:
      '작성중·진행중 캠페인의 이름, 기한, 안내문, 대상 협력사를 고칩니다. 진행중 캠페인에 협력사를 추가하면 그 협력사에 요청 메일이 바로 나갑니다. 응답을 시작한 협력사는 뺄 수 없습니다.',
    permission: 'risk:write',
    input: esgCampaignUpdateInput,
    annotations: OUTWARD,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const c = await services.esg.updateCampaign(input, actor);
      return { text: t`수정했습니다: ${campaignLine(c)}`, data: { kind: 'esg_campaign', campaign: c } };
    },
  }),

  defineTool({
    name: 'esg_campaign_launch',
    title: 'ESG 캠페인 발송',
    description: '대상 협력사에 ESG 자가진단 요청 메일을 보내고 포털 응답을 엽니다. 화면에서 실행합니다.',
    permission: 'risk:write',
    input: esgCampaignLaunchInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const c = await services.esg.launchCampaign(input, actor);
      return { text: t`발송했습니다: ${campaignLine(c)}`, data: { kind: 'esg_campaign', campaign: c } };
    },
  }),

  defineTool({
    name: 'esg_campaign_close',
    title: 'ESG 캠페인 마감',
    description:
      '캠페인을 마감합니다. 미제출 응답은 기한 마감 처리되어 컴플라이언스 리스크에 반영됩니다. 화면에서 실행합니다.',
    permission: 'risk:write',
    input: esgCampaignRefInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const c = await services.esg.closeCampaign(input, actor);
      return { text: t`마감했습니다: ${campaignLine(c)}`, data: { kind: 'esg_campaign', campaign: c } };
    },
  }),

  defineTool({
    name: 'esg_campaign_cancel',
    title: 'ESG 캠페인 취소',
    description: '캠페인을 취소합니다. 진행중이면 협력사에 취소 메일이 갑니다. 화면에서 실행합니다.',
    permission: 'risk:write',
    input: esgCampaignCancelInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const c = await services.esg.cancelCampaign(input, actor);
      return { text: t`취소했습니다: ${campaignLine(c)}`, data: { kind: 'esg_campaign', campaign: c } };
    },
  }),

  // ---------------------------------------------------------------- responses
  defineTool({
    name: 'esg_response_get',
    title: 'ESG 응답 보기',
    description: '협력사의 ESG 자가진단 응답(문항별 답·점수·증빙), 분쟁광물 제련소 신고를 보여줍니다.',
    permission: 'risk:read',
    input: esgResponseRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ responseId }, { services, actor }) => {
      const r = await services.esg.getResponse(responseId, actor);
      const parts = [
        `${r.campaign.code} ${r.supplier.name} — ${r.statusLabel}${r.round > 1 ? t` (${r.round}차)` : ''}${
          r.score !== null
            ? t` · ${r.score}점 ${r.rating}등급`
            : r.draftScore !== null
              ? t` · 작성중 ${r.draftScore}점`
              : ''
        }`,
        ...r.questions.map(
          (q) =>
            `  ${q.key} ${q.text} → ${q.answer === null ? t`(미응답)` : q.answer === true ? t`예` : q.answer === false ? t`아니오` : (q.options?.find((o) => o.value === q.answer)?.label ?? String(q.answer))}${
              q.earned !== null ? ` [${q.earned}/${q.points}]` : ''
            }${q.files.length ? t` · 증빙 ${q.files.length}` : ''}${q.comment ? ` · ${q.comment}` : ''}`,
        ),
      ];
      if (r.minerals)
        parts.push(
          t`분쟁광물: ${r.minerals.metalLabels.join(', ') || t`사용 안 함`} · 제련소 ${r.minerals.smelters.length}곳 (${Object.entries(
            r.minerals.smelters.reduce<Record<string, number>>((a, s) => {
              a[s.status] = (a[s.status] ?? 0) + 1;
              return a;
            }, {}),
          )
            .map(([k, v]) => `${SMELTER_STATUS_LABELS[k as SmelterStatus]} ${v}`)
            .join(', ')})`,
        );
      if (r.can.review) parts.push(t`[확정]/[보완 요청]은 사용자가 화면에서 누릅니다.`);
      return { text: parts.join('\n'), data: { kind: 'esg_response', response: r } };
    },
  }),

  defineTool({
    name: 'esg_response_review',
    title: 'ESG 응답 확정·보완 요청',
    description:
      '제출된 ESG 응답을 확정하거나 보완을 요청합니다. 확정하면 리스크 점수에 반영됩니다. 화면에서 실행합니다.',
    permission: 'risk:manage',
    input: esgResponseReviewInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const r = await services.esg.reviewResponse(input, actor);
      return {
        text: `${r.supplier.name} ${r.campaign.code}: ${r.statusLabel}${r.score !== null ? t` (${r.score}점 ${r.rating})` : ''}`,
        data: { kind: 'esg_response', response: r },
      };
    },
  }),

  defineTool({
    name: 'esg_file_open',
    title: 'ESG 증빙 열기',
    description: '협력사가 올린 ESG 증빙 파일의 다운로드 링크(5분 유효)를 만듭니다.',
    permission: 'risk:read',
    input: esgFileOpenInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ responseId, fileId }, { services, actor }) => {
      const file = await services.esg.responseFile(responseId, fileId, actor);
      const url = signFileLink(services.options.fileLinkKey, services.options.publicUrl, file.id);
      return {
        text: t`${file.originalName} 링크 (5분간 유효): ${url}`,
        data: { kind: 'risk_file_link', responseId, fileId, url, fileName: file.originalName },
      };
    },
  }),

  defineTool({
    name: 'esg_minerals_report',
    title: '분쟁광물 보고서',
    description:
      '협력사가 신고한 분쟁광물(주석·탄탈럼·텅스텐·금, 코발트·운모) 사용 여부와 제련소 RMAP 상태를 모아 보여줍니다. issuesOnly=true면 미참여·부적합·확인 불가 제련소나 신고 누락이 있는 것만. 고객 CMRT/EMRT 회신 준비에 씁니다.',
    permission: 'risk:read',
    input: esgMineralsReportInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.esg.mineralsReport(input, actor);
      const totals = r.totals;
      return {
        text: [
          t`분쟁광물 신고 대상 협력사 ${totals.suppliers}곳 · 신고 ${totals.declared}곳 · 문제 ${totals.withIssues}곳 · 제련소 ${totals.smelters}곳 (${Object.entries(
            totals.byStatus,
          )
            .map(([k, v]) => `${SMELTER_STATUS_LABELS[k as SmelterStatus]} ${v}`)
            .join(', ')})`,
          ...r.suppliers
            .filter((s) => s.issues.length)
            .slice(0, 20)
            .map((s) => `  ${s.supplier.name}: ${s.issues.join(', ')}`),
          ...r.smelters
            .filter((s) => s.status === 'non_conformant' || s.status === 'unknown')
            .slice(0, 20)
            .map(
              (s) =>
                t`  제련소 ${s.name}${s.smelterId ? ` (${s.smelterId})` : ''} ${s.metalLabel} — ${s.statusLabel} · ${s.suppliers.join(', ')}`,
            ),
        ].join('\n'),
        data: { kind: 'esg_minerals', report: r },
      };
    },
  }),
];
