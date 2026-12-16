import {
  carCancelInput,
  carCreateInput,
  carIssueInput,
  carListInput,
  carRefInput,
  carReviewInput,
  carUpdateInput,
  EVALUATION_RATING_LABELS,
  evaluationAdjustInput,
  evaluationCycleActionInput,
  evaluationCycleCancelInput,
  evaluationCycleCreateInput,
  evaluationCycleListInput,
  evaluationCycleRefInput,
  evaluationCycleUpdateInput,
  evaluationFeedbackInput,
  evaluationObjectionResolveInput,
  evaluationScorecardRefInput,
  evaluationScoreSaveInput,
  evaluationSheetInput,
  evaluationTemplateListInput,
  evaluationTemplateRefInput,
  evaluationTemplateSaveInput,
} from '@zaidentia/shared';
import { t, tx } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import type { CarDetail } from '../../modules/evaluation/car.service.js';
import type {
  CriterionView,
  CycleDetail,
  EvaluationTemplateView,
  ScorecardDetail,
  SheetView,
} from '../../modules/evaluation/evaluation.service.js';
import { signFileLink } from '../../platform/signed-link.js';
import { defineTool } from '../types.js';

const VIEW = 'performance';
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

const pts = (n: number | null | undefined) => (n === null || n === undefined ? '-' : String(n));

function criterionLine(c: CriterionView) {
  const how =
    c.method === 'rating'
      ? t`5점 척도`
      : c.source === 'manual'
        ? c.higherIsBetter
          ? t`측정값 입력(${c.unit ?? ''}, 높을수록 좋음: ${c.bands.map((b) => `≥${b.at}→${b.score}`).join(' ')} 그 외 ${c.elseScore})`
          : t`측정값 입력(${c.unit ?? ''}, 낮을수록 좋음: ${c.bands.map((b) => `≤${b.at}→${b.score}`).join(' ')} 그 외 ${c.elseScore})`
        : t`자동 측정: ${c.sourceLabel}`;
  return t`  ${c.key} [${c.areaLabel}] ${c.name} ${c.weight}점 — ${how}`;
}

function templateText(prefix: string, tpl: EvaluationTemplateView) {
  return [
    `${prefix}${tpl.code} ${tpl.name} r${tpl.revision}${tpl.active ? '' : t` (사용 중지)`} · templateId=${tpl.id}`,
    t`영역 배점: ${tpl.areas.map((a) => `${a.label} ${a.weight}`).join(', ')}`,
    ...tpl.criteria.map(criterionLine),
    t`등급: ${tpl.grades.map((g) => t`${g.grade}(${g.label}) ${g.min}점 이상`).join(', ')} · CAR 대상: ${tpl.carGrades.join(', ') || t`없음`}`,
  ].join('\n');
}

function cycleText(prefix: string, d: CycleDetail) {
  const head = t`${prefix}${d.code} ${d.name} — ${d.statusLabel} · 평가표 ${d.template.code} r${d.template.revision} · cycleId=${d.id}`;
  const lines = [
    head,
    t`평가 기간 ${d.periodStart} ~ ${d.periodEnd} · 입력 마감 ${d.dueDate}${d.overdue ? t` (지남)` : ''} · 협력사 ${d.supplierCount}곳 · 입력 진행 ${d.progress.entered}/${d.progress.expected} (${d.progress.percent}%)`,
    t`평가자: ${d.evaluators
      .filter((e) => e.needed || e.users.length)
      .map(
        (e) =>
          `${e.areaLabel} ${e.users.map((u) => `${u.name}(${u.entered}/${u.expected})`).join(', ') || t`미지정`}`,
      )
      .join(' · ')}`,
  ];
  if (d.scorecards.some((s) => s.total !== null)) {
    lines.push(
      t`평균 ${pts(d.average)}점 · 등급 분포 ${Object.entries(d.gradeCounts)
        .map(([g, n]) => `${g} ${n}`)
        .join(', ')}`,
      ...d.scorecards.map(
        (s) =>
          t`  ${s.rank ?? '-'}. ${s.supplier.name} (${s.supplier.code}) ${pts(s.total)}점 ${s.grade ?? '-'}${s.previousGrade ? t` (직전 ${s.previousGrade})` : ''}${s.complete ? '' : t` · 미입력 ${s.missing}`}${s.weak ? t` · 약점 ${s.weak}` : ''}${s.openObjections ? t` · 이의신청 대기` : ''}${s.cars ? ` · CAR ${s.cars}` : ''} · scorecardId=${s.id}`,
      ),
    );
  } else {
    lines.push(t`대상: ${d.scorecards.map((s) => s.supplier.name).join(', ') || t`없음`}`);
  }
  if (d.warnings.length) lines.push(...d.warnings.map((w) => `! ${w}`));
  const next: string[] = [];
  if (d.can.start) next.push(t`[평가 시작]`);
  if (d.can.close) next.push(t`[입력 마감]`);
  if (d.can.submit) next.push(t`[결재 올리기]`);
  if (next.length) lines.push(t`${next.join(', ')}은(는) 사용자가 화면에서 누릅니다.`);
  if (d.approval) lines.push(t`결재 ${d.approval.code}: ${d.approval.statusLabel}`);
  if (d.can.score)
    lines.push(t`평가자로 지정되어 있습니다: evaluation_sheet로 평가표를 열어 점수를 입력하세요.`);
  return lines.join('\n');
}

function sheetText(prefix: string, s: SheetView) {
  const cell = (r: SheetView['rows'][number], c: CriterionView) => {
    const e = r.entries[c.key];
    if (!e) return '-';
    if (e.na) return t`해당없음`;
    return c.method === 'rating'
      ? `${e.rating}(${EVALUATION_RATING_LABELS[e.rating ?? 0] ?? ''})`
      : `${e.value}${c.unit ?? ''}`;
  };
  return [
    t`${prefix}${s.cycle.code} ${s.cycle.name} 평가표 — ${s.cycle.statusLabel}, 마감 ${s.cycle.dueDate} · 입력 ${s.progress.entered}/${s.progress.expected}${s.editable ? '' : t` (입력 마감됨)`}`,
    t`항목:`,
    ...s.criteria.map(criterionLine),
    t`협력사별 입력:`,
    ...s.rows.map(
      (r) =>
        `  ${r.supplier.name} (${r.supplier.code}): ${s.criteria.map((c) => `${c.key}=${cell(r, c)}`).join(', ')}`,
    ),
    s.editable
      ? t`evaluation_score_save로 입력: rating 1~5 (5 매우 우수, 4 우수, 3 보통, 2 미흡, 1 매우 미흡), 측정 항목은 value, 해당 없으면 na=true.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function scorecardText(prefix: string, d: ScorecardDetail) {
  const lines = [
    `${prefix}${d.supplier.name} (${d.supplier.code}) — ${d.cycle.code} ${d.cycle.name} [${d.cycle.statusLabel}] · scorecardId=${d.id}`,
    t`종합 ${pts(d.total)}점 ${d.grade ?? '-'}${d.gradeLabel ? `(${d.gradeLabel})` : ''}${d.rank ? t` · ${d.rank}/${d.of}위` : ''}${d.previousGrade ? t` · 직전 ${pts(d.previousScore)}점 ${d.previousGrade}` : ''}${d.complete ? '' : t` · 미입력 항목 있음`}`,
    t`영역: ${d.areas.map((a) => `${a.label} ${pts(a.score)}`).join(', ')}`,
    ...d.criteria.map((c) => {
      const val =
        c.method === 'metric'
          ? t` 측정 ${c.value ?? '-'}${c.unit ?? ''}${c.valueDetail ? ` (${c.valueDetail})` : ''}`
          : c.rating !== null
            ? t` 평균 ${c.rating}/5`
            : '';
      const adj = c.adjustment
        ? t` · 조정됨(${pts(c.adjustment.from)}→${c.adjustment.na ? t`해당없음` : c.adjustment.score}, ${c.adjustment.reason})`
        : '';
      const notes = c.evaluations.filter((e) => e.comment).map((e) => `${e.evaluator}: ${e.comment}`);
      return t`  ${c.key} ${c.name} ${c.weight}점: ${c.na ? t`해당 없음` : t`${pts(c.score)}점`}${val}${c.weak ? t` ⚠약점` : ''}${adj}${notes.length ? t`\n     의견 ${notes.join(' / ')}` : ''}`;
    }),
  ];
  if (d.feedback) lines.push(t`협력사 공개 의견: ${d.feedback}`);
  for (const o of d.objections) {
    lines.push(
      t`이의신청 [${o.statusLabel}]${o.criterionName ? ` ${o.criterionKey} ${o.criterionName}` : ''}: ${o.body}${o.response ? t` → 답변: ${o.response}` : ''} · objectionId=${o.id}`,
    );
  }
  if (d.cars.length)
    lines.push(t`시정조치: ${d.cars.map((c) => `${c.code} ${c.statusLabel} (carId=${c.id})`).join(', ')}`);
  if (d.history.length)
    lines.push(
      t`이력: ${d.history.map((h) => `${h.cycleName} ${pts(h.total)} ${h.grade ?? '-'}`).join(' · ')}`,
    );
  if (d.can.adjust) lines.push(t`점수 조정은 사용자가 화면에서 사유와 함께 합니다.`);
  if (d.can.resolve) lines.push(t`이의신청 처리(수용·기각)는 사용자가 화면에서 합니다.`);
  return lines.join('\n');
}

function carText(prefix: string, d: CarDetail) {
  const lines = [
    `${prefix}${d.code} ${d.title} — ${d.statusLabel} · ${d.severityLabel} · ${d.sourceLabel} · carId=${d.id}`,
    t`협력사: ${d.supplier.name} (${d.supplier.code}) · 담당 ${d.owner ?? '-'}${d.evaluation ? t` · 평가 ${d.evaluation.cycleCode} ${d.evaluation.grade ?? ''}` : ''}`,
    t`기한: 계획 ${d.responseDueDate ?? '-'} · 완료 ${d.completionDueDate ?? '-'}${d.overdueDays ? t` · ${d.overdueDays}일 지연` : ''}`,
    '',
    d.description,
    ...d.findings.map((f, i) => `  ${i + 1}. ${f.title}${f.detail ? ` — ${f.detail}` : ''}`),
  ];
  for (const r of d.responses) {
    const c = r.content;
    lines.push(
      '',
      t`[${r.kindLabel} ${r.round}차] ${r.submittedAt.slice(0, 10)} ${r.submittedBy ?? ''}${r.decision ? ` → ${r.decision === 'accepted' ? tx('decision')`승인` : tx('decision')`반려`}: ${r.reviewComment}` : t` (검토 대기)`}`,
      ...(r.kind === 'plan'
        ? [
            t`  긴급 조치: ${c.containment ?? '-'}`,
            t`  근본 원인: ${c.rootCause ?? '-'}`,
            t`  시정 조치: ${c.correctiveAction ?? '-'}`,
            t`  재발 방지: ${c.preventiveAction ?? '-'}`,
            t`  책임자 ${c.owner ?? '-'} · 목표일 ${c.targetDate ?? '-'}`,
          ]
        : [t`  결과: ${c.result ?? '-'}`]),
      ...(r.attachments.length
        ? [t`  첨부: ${r.attachments.map((a) => `${a.name} (fileId=${a.fileId})`).join(', ')}`]
        : []),
    );
  }
  if (d.can.issue) lines.push('', t`발행은 사용자가 화면에서 [발행]을 눌러야 합니다.`);
  if (d.can.review) lines.push('', t`회신 검토(승인·반려)는 사용자가 화면에서 합니다.`);
  return lines.join('\n');
}

const carOut = (prefix: string, car: CarDetail) => ({
  text: carText(prefix, car),
  data: { kind: 'car', car },
});

export const evaluationTools = [
  defineTool({
    name: 'evaluation_template_list',
    title: '협력사 평가표 목록',
    description: '협력사 평가표(QCDD+ESG 항목, 배점, 등급 기준)를 보여줍니다.',
    permission: 'evaluation:read',
    input: evaluationTemplateListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const templates = await services.evaluations.listTemplates(input, actor);
      return {
        text: templates.length
          ? templates
              .map(
                (tpl) =>
                  t`${tpl.code} ${tpl.name} r${tpl.revision} — ${tpl.areas.map((a) => `${a.label} ${a.weight}`).join(', ')} · 항목 ${tpl.criteria.length}개`,
              )
              .join('\n')
          : t`평가표가 없습니다.`,
        data: { kind: 'evaluation_templates', templates },
      };
    },
  }),

  defineTool({
    name: 'evaluation_template_get',
    title: '협력사 평가표 보기',
    description: '평가표의 항목, 배점, 측정 방식, 구간표, 등급 기준을 보여줍니다.',
    permission: 'evaluation:read',
    input: evaluationTemplateRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const template = await services.evaluations.getTemplate(input, actor);
      return { text: templateText('', template), data: { kind: 'evaluation_template', template } };
    },
  }),

  defineTool({
    name: 'evaluation_template_save',
    title: '협력사 평가표 등록·수정',
    description:
      '평가표를 등록하거나 고칩니다(templateId가 있으면 수정). 배점 합계는 100. 이미 시작한 평가 회차는 시작 당시 평가표를 그대로 씁니다.',
    permission: 'evaluation:manage',
    input: evaluationTemplateSaveInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const template = await services.evaluations.saveTemplate(input, actor);
      return {
        text: templateText(
          input.templateId ? t`평가표를 수정했습니다: ` : t`평가표를 등록했습니다: `,
          template,
        ),
        data: { kind: 'evaluation_template', template },
      };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_list',
    title: '협력사 평가 회차 목록',
    description: '정기·수시 협력사 평가 회차를 보여줍니다. mine=true면 내가 평가자로 지정된 회차만.',
    permission: 'evaluation:read',
    input: evaluationCycleListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.evaluations.listCycles(input, actor);
      return {
        text: page.items.length
          ? t`평가 회차 ${page.total}건:\n${page.items
              .map(
                (c) =>
                  t`  ${c.code} ${c.name} — ${c.statusLabel} · ${c.periodStart}~${c.periodEnd} · 협력사 ${c.supplierCount} · 입력 ${c.progress.percent}% · 마감 ${c.dueDate}${c.overdue ? t`(지남)` : ''} · cycleId=${c.id}`,
              )
              .join('\n')}`
          : t`평가 회차가 없습니다.`,
        data: { kind: 'evaluation_cycles', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_get',
    title: '협력사 평가 회차 보기',
    description: '평가 회차의 진행 현황, 평가자별 입력률, 협력사별 점수·등급·순위를 보여줍니다.',
    permission: 'evaluation:read',
    input: evaluationCycleRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ cycleId }, { services, actor }) => {
      const cycle = await services.evaluations.getCycle(cycleId, actor);
      return { text: cycleText('', cycle), data: { kind: 'evaluation_cycle', cycle } };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_create',
    title: '협력사 평가 회차 만들기',
    description:
      '평가표로 평가 회차를 준비합니다: 평가 기간, 입력 마감일, 대상 협력사(코드 목록 또는 승인 협력사 전체/품목군), 영역별 평가자(이메일). 시작은 사용자가 화면에서 합니다.',
    permission: 'evaluation:manage',
    input: evaluationCycleCreateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const cycle = await services.evaluations.createCycle(input, actor);
      return {
        text: cycleText(t`평가 회차를 만들었습니다: `, cycle),
        data: { kind: 'evaluation_cycle', cycle },
      };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_update',
    title: '협력사 평가 회차 수정',
    description:
      '준비중인 회차의 이름·기간·대상 협력사를 바꾸거나, 마감일 연장과 평가자 교체(평가중에도 가능)를 합니다.',
    permission: 'evaluation:manage',
    input: evaluationCycleUpdateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const cycle = await services.evaluations.updateCycle(input, actor);
      return { text: cycleText(t`수정했습니다: `, cycle), data: { kind: 'evaluation_cycle', cycle } };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_start',
    title: '협력사 평가 시작',
    description: '자동 측정 항목을 계산하고 평가자에게 입력 요청 메일을 보냅니다. 화면에서 실행합니다.',
    permission: 'evaluation:manage',
    input: evaluationCycleActionInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const cycle = await services.evaluations.startCycle(input, actor);
      return { text: cycleText(t`평가를 시작했습니다: `, cycle), data: { kind: 'evaluation_cycle', cycle } };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_close',
    title: '협력사 평가 입력 마감',
    description: '평가자 입력을 마감하고 점수·등급을 집계해 검토 단계로 넘깁니다. 화면에서 실행합니다.',
    permission: 'evaluation:manage',
    input: evaluationCycleActionInput,
    annotations: DRAFT,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const cycle = await services.evaluations.closeCycle(input, actor);
      return { text: cycleText(t`입력을 마감했습니다: `, cycle), data: { kind: 'evaluation_cycle', cycle } };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_submit',
    title: '협력사 평가 결과 결재 상신',
    description:
      '검토를 마친 평가 결과를 결재에 올립니다. 승인되면 협력사에 공개되고 등급이 반영됩니다. 화면에서 실행합니다.',
    permission: 'evaluation:manage',
    input: evaluationCycleActionInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const cycle = await services.evaluations.submitCycle(input, actor);
      return { text: cycleText(t`결재를 올렸습니다: `, cycle), data: { kind: 'evaluation_cycle', cycle } };
    },
  }),

  defineTool({
    name: 'evaluation_cycle_cancel',
    title: '협력사 평가 회차 취소',
    description: '공개 전 평가 회차를 취소합니다. 화면에서 실행합니다.',
    permission: 'evaluation:manage',
    input: evaluationCycleCancelInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const cycle = await services.evaluations.cancelCycle(input, actor);
      return { text: cycleText(t`취소했습니다: `, cycle), data: { kind: 'evaluation_cycle', cycle } };
    },
  }),

  defineTool({
    name: 'evaluation_sheet',
    title: '내 협력사 평가표',
    description:
      '내가 평가자로 지정된 회차의 평가표(협력사 × 내 담당 항목)와 입력 현황을 보여줍니다. cycleId를 모르면 evaluation_cycle_list(mine=true)로 찾으세요.',
    permission: 'evaluation:write',
    input: evaluationSheetInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const sheet = await services.evaluations.sheet(input, actor);
      return { text: sheetText('', sheet), data: { kind: 'evaluation_sheet', sheet } };
    },
  }),

  defineTool({
    name: 'evaluation_score_save',
    title: '협력사 평가 점수 입력',
    description:
      '평가자가 점수를 입력합니다. 5점 척도 항목은 rating(1~5), 측정값 입력 항목은 value, 해당 없으면 na=true. comment는 내부 의견(협력사 비공개). 여러 협력사·항목을 한 번에 넣을 수 있습니다.',
    permission: 'evaluation:write',
    input: evaluationScoreSaveInput,
    annotations: { ...DRAFT, idempotentHint: true },
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const sheet = await services.evaluations.saveScores(input, actor);
      return {
        text: sheetText(t`${input.entries.length}건을 저장했습니다: `, sheet),
        data: { kind: 'evaluation_sheet', sheet },
      };
    },
  }),

  defineTool({
    name: 'evaluation_scorecard_get',
    title: '협력사 평가 결과 보기',
    description:
      '한 협력사의 평가 결과(항목별 점수, 측정값, 평가자 의견, 조정 내역, 이의신청, 시정조치, 과거 이력)를 보여줍니다. supplier만 주면 가장 최근 회차.',
    permission: 'evaluation:read',
    input: evaluationScorecardRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const scorecard = await services.evaluations.scorecard(input, actor);
      return { text: scorecardText('', scorecard), data: { kind: 'evaluation_scorecard', scorecard } };
    },
  }),

  defineTool({
    name: 'evaluation_feedback',
    title: '평가 종합 의견 작성',
    description: '결과 공개 때 협력사에 함께 보여줄 종합 의견을 쓰거나 고칩니다 (결재 상신 전까지).',
    permission: 'evaluation:manage',
    input: evaluationFeedbackInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const scorecard = await services.evaluations.setFeedback(input, actor);
      return {
        text: scorecardText(t`의견을 저장했습니다: `, scorecard),
        data: { kind: 'evaluation_scorecard', scorecard },
      };
    },
  }),

  defineTool({
    name: 'evaluation_adjust',
    title: '평가 점수 조정',
    description:
      '검토 단계에서 항목 점수를 사유와 함께 조정(또는 해당 없음 처리·조정 취소)합니다. 화면에서 실행합니다.',
    permission: 'evaluation:manage',
    input: evaluationAdjustInput,
    annotations: DRAFT,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const scorecard = await services.evaluations.adjust(input, actor);
      return {
        text: scorecardText(t`조정했습니다: `, scorecard),
        data: { kind: 'evaluation_scorecard', scorecard },
      };
    },
  }),

  defineTool({
    name: 'evaluation_objection_resolve',
    title: '평가 이의신청 처리',
    description:
      '협력사 이의신청을 수용(필요하면 점수 조정)하거나 기각하고 답변을 보냅니다. 화면에서 실행합니다.',
    permission: 'evaluation:manage',
    input: evaluationObjectionResolveInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const scorecard = await services.evaluations.resolveObjection(input, actor);
      return {
        text: scorecardText(t`이의신청을 처리했습니다: `, scorecard),
        data: { kind: 'evaluation_scorecard', scorecard },
      };
    },
  }),
];

export const carTools = [
  defineTool({
    name: 'car_list',
    title: '시정조치 요구(CAR) 목록',
    description: '협력사에 보낸 시정조치 요구를 보여줍니다. overdue=true면 기한이 지난 것만.',
    permission: 'car:read',
    input: carListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.cars.list(input, actor);
      return {
        text: page.items.length
          ? t`시정조치 요구 ${page.total}건:\n${page.items
              .map(
                (c) =>
                  `  ${c.code} ${c.title} — ${c.supplier.name} · ${c.statusLabel} · ${c.severityLabel}${c.dueDate ? t` · 기한 ${c.dueDate}` : ''}${c.overdueDays ? t` (${c.overdueDays}일 지연)` : ''} · carId=${c.id}`,
              )
              .join('\n')}`
          : t`시정조치 요구가 없습니다.`,
        data: { kind: 'car_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'car_get',
    title: '시정조치 요구(CAR) 보기',
    description: '시정조치 요구의 내용, 협력사 개선 계획·완료 보고, 검토 이력, 첨부를 보여줍니다.',
    permission: 'car:read',
    input: carRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ carId }, { services, actor }) => carOut('', await services.cars.get(carId, actor)),
  }),

  defineTool({
    name: 'car_create',
    title: '시정조치 요구(CAR) 작성',
    description:
      '협력사에 보낼 시정조치 요구 초안을 만듭니다. scorecardId를 주면 평가 결과의 약점 항목으로 지적 사항이 채워집니다. 발행은 사용자가 화면에서 합니다.',
    permission: 'car:write',
    input: carCreateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) =>
      carOut(t`초안을 만들었습니다: `, await services.cars.create(input, actor)),
  }),

  defineTool({
    name: 'car_update',
    title: '시정조치 요구(CAR) 수정',
    description:
      '작성중인 요구의 내용을 고치거나, 발행 후에는 계획 회신·완료 기한만 조정합니다(협력사에 알림).',
    permission: 'car:write',
    input: carUpdateInput,
    annotations: OUTWARD,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) =>
      carOut(t`수정했습니다: `, await services.cars.update(input, actor)),
  }),

  defineTool({
    name: 'car_issue',
    title: '시정조치 요구(CAR) 발행',
    description: '협력사에 시정조치 요구를 보냅니다(메일·포털). 화면에서 실행합니다.',
    permission: 'car:write',
    input: carIssueInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      carOut(t`발행했습니다: `, await services.cars.issue(input, actor)),
  }),

  defineTool({
    name: 'car_review',
    title: '시정조치 회신 검토',
    description:
      '협력사의 개선 계획 또는 완료 보고를 승인하거나 반려합니다. 완료 보고 승인은 종결입니다. 화면에서 실행합니다.',
    permission: 'car:write',
    input: carReviewInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      carOut(
        input.decision === 'accepted' ? t`승인했습니다: ` : t`반려했습니다: `,
        await services.cars.review(input, actor),
      ),
  }),

  defineTool({
    name: 'car_cancel',
    title: '시정조치 요구(CAR) 취소',
    description: '시정조치 요구를 취소합니다. 발행한 경우 협력사에 알립니다. 화면에서 실행합니다.',
    permission: 'car:write',
    input: carCancelInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      carOut(t`취소했습니다: `, await services.cars.cancel(input, actor)),
  }),

  defineTool({
    name: 'car_attachment_open',
    title: '시정조치 첨부 열기',
    description: '협력사가 올린 증빙 파일을 여는 5분짜리 링크를 발급합니다.',
    permission: 'car:read',
    input: z.object({ carId: z.uuid(), fileId: z.uuid() }),
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ carId, fileId }, { services, actor }) => {
      const file = await services.cars.attachmentFile(carId, fileId, actor);
      const url = signFileLink(services.options.fileLinkKey, services.options.publicUrl, file.id);
      return {
        text: t`${file.originalName} 링크 (5분간 유효): ${url}`,
        data: { kind: 'car_attachment_link', carId, fileId, url, fileName: file.originalName },
      };
    },
  }),
];
