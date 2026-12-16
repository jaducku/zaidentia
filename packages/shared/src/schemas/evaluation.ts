import { z } from 'zod';
import { t } from '../i18n/index.js';
import {
  CAR_SEVERITIES,
  CAR_SOURCES,
  CAR_STATUSES,
  EVALUATION_AREAS,
  EVALUATION_CYCLE_STATUSES,
  EVALUATION_METRIC_SOURCES,
} from '../labels.js';

const isoDate = z.iso.date().describe('YYYY-MM-DD');
const reason = z.string().trim().min(2).max(1000);
const code = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, '영문·숫자·_.- 만 쓸 수 있습니다');
const page = {
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
};
const supplierRef = z.string().trim().min(1).max(60).describe('협력사 id(uuid) 또는 코드');
const userRef = z.string().trim().min(1).max(200).describe('사용자 id(uuid) 또는 이메일');

// ---------------------------------------------------------------- templates

export const evaluationCriterionInput = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(12)
      .regex(/^[A-Za-z0-9_-]+$/)
      .describe('평가표 안에서 고유한 키 (예: Q1)'),
    area: z
      .enum(EVALUATION_AREAS)
      .describe('quality 품질, cost 가격, delivery 납기, development 기술·협력, esg'),
    name: z.string().trim().min(2).max(200),
    description: z.string().trim().max(2000).nullable().optional(),
    weight: z.number().min(0.5).max(100).describe('배점 (평가표 합계 100)'),
    method: z.enum(['rating', 'metric']).describe('rating: 평가자 5점 척도, metric: 측정값을 구간표로 환산'),
    source: z
      .enum(EVALUATION_METRIC_SOURCES)
      .nullable()
      .optional()
      .describe(
        'metric일 때 값의 출처. manual: 평가자가 값 입력, quality_cert/esg_cert/contract_coverage/rfx_response_rate/rfx_price_index: SRM 데이터로 자동 측정',
      ),
    unit: z.string().trim().max(20).nullable().optional().describe('예: %, PPM, 건'),
    higherIsBetter: z.boolean().default(true),
    bands: z
      .array(z.object({ at: z.number(), score: z.number().min(0).max(100) }))
      .max(10)
      .default([])
      .describe(
        'metric 구간표. 위에서부터 처음 도달한 구간의 점수(0~100). 높을수록 좋으면 값 ≥ at, 아니면 값 ≤ at',
      ),
    elseScore: z.number().min(0).max(100).default(0).describe('어느 구간에도 들지 않을 때 점수'),
  })
  .superRefine((c, ctx) => {
    if (c.method === 'metric' && !c.source) {
      ctx.addIssue({ code: 'custom', message: t`${c.key}: metric 항목에는 source가 필요합니다` });
    }
    if (c.method === 'metric' && !c.bands.length) {
      ctx.addIssue({ code: 'custom', message: t`${c.key}: metric 항목에는 구간표(bands)가 필요합니다` });
    }
  });
export type EvaluationCriterionInput = z.infer<typeof evaluationCriterionInput>;

export const evaluationGradeInput = z.object({
  grade: z.string().trim().min(1).max(4),
  min: z.number().min(0).max(100),
  label: z.string().trim().min(1).max(40),
  consequence: z.string().trim().max(500).nullable().optional(),
});

export const evaluationTemplateListInput = z.object({
  includeInactive: z.boolean().default(false),
});

export const evaluationTemplateRefInput = z
  .object({ templateId: z.uuid().optional(), code: z.string().trim().max(40).optional() })
  .refine((v) => v.templateId || v.code, 'templateId나 code를 주세요');

export const evaluationTemplateSaveInput = z.object({
  templateId: z.uuid().optional().describe('주면 수정, 없으면 새 평가표'),
  code: code.optional().describe('새 평가표에는 필수'),
  name: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  criteria: z.array(evaluationCriterionInput).min(1).max(60).optional().describe('주면 전체 교체'),
  grades: z
    .array(evaluationGradeInput)
    .min(2)
    .max(10)
    .optional()
    .describe('등급 구간 (min 이상이면 그 등급). 0점 구간이 꼭 있어야 함'),
  carGrades: z
    .array(z.string().trim().min(1).max(4))
    .max(10)
    .optional()
    .describe('결과 공개 때 시정조치 요구(CAR) 초안을 만드는 등급'),
  active: z.boolean().optional(),
});
export type EvaluationTemplateSaveInput = z.infer<typeof evaluationTemplateSaveInput>;

// ---------------------------------------------------------------- cycles

const evaluatorAssignment = z.object({
  area: z.enum(EVALUATION_AREAS),
  users: z.array(userRef).min(1).max(20),
});

export const evaluationCycleListInput = z.object({
  statuses: z.array(z.enum(EVALUATION_CYCLE_STATUSES)).optional(),
  mine: z.boolean().default(false).describe('내가 평가자로 지정된 회차만'),
  ...page,
});
export type EvaluationCycleListInput = z.infer<typeof evaluationCycleListInput>;

export const evaluationCycleRefInput = z.object({ cycleId: z.uuid() });

export const evaluationCycleCreateInput = z.object({
  name: z.string().trim().min(2).max(200).describe('예: 2026년 하반기 정기평가'),
  templateId: z.uuid().optional(),
  templateCode: z.string().trim().max(40).optional().describe('templateId 대신 코드 (예: STD-ANNUAL)'),
  periodStart: isoDate.describe('평가 대상 기간 시작'),
  periodEnd: isoDate.describe('평가 대상 기간 끝'),
  dueDate: isoDate.describe('평가자 입력 마감일'),
  objectionDays: z.number().int().min(0).max(60).default(14).describe('결과 공개 후 이의신청 기간(일)'),
  suppliers: z.array(supplierRef).max(500).optional().describe('대상 협력사. 생략하면 allApproved 사용'),
  allApproved: z.boolean().default(false).describe('승인 상태인 모든 협력사를 대상으로'),
  categoryCode: z.string().trim().max(40).optional().describe('allApproved와 함께: 이 품목군 협력사만'),
  evaluators: z.array(evaluatorAssignment).max(10).default([]).describe('영역별 평가자'),
});
export type EvaluationCycleCreateInput = z.infer<typeof evaluationCycleCreateInput>;

export const evaluationCycleUpdateInput = z.object({
  cycleId: z.uuid(),
  name: z.string().trim().min(2).max(200).optional(),
  periodStart: isoDate.optional(),
  periodEnd: isoDate.optional(),
  dueDate: isoDate.optional().describe('평가중에도 연장 가능'),
  objectionDays: z.number().int().min(0).max(60).optional(),
  addSuppliers: z.array(supplierRef).max(500).optional().describe('준비중에만'),
  removeSuppliers: z.array(supplierRef).max(500).optional().describe('준비중에만'),
  setEvaluators: z
    .array(evaluatorAssignment.extend({ users: z.array(userRef).max(20) }))
    .max(10)
    .optional()
    .describe('주어진 영역의 평가자를 교체 (평가중에도 가능; 입력된 점수는 유지)'),
});
export type EvaluationCycleUpdateInput = z.infer<typeof evaluationCycleUpdateInput>;

export const evaluationCycleActionInput = z.object({
  cycleId: z.uuid(),
  reason: reason.optional(),
});
export const evaluationCycleCancelInput = z.object({ cycleId: z.uuid(), reason });

export const evaluationSheetInput = z.object({
  cycleId: z.uuid(),
  area: z.enum(EVALUATION_AREAS).optional().describe('여러 영역 평가자일 때 한 영역만'),
});

export const evaluationScoreSaveInput = z.object({
  cycleId: z.uuid(),
  entries: z
    .array(
      z.object({
        supplier: supplierRef,
        criterionKey: z.string().trim().min(1).max(12),
        rating: z.number().int().min(1).max(5).nullable().optional().describe('rating 항목: 1~5'),
        value: z
          .number()
          .nullable()
          .optional()
          .describe('입력형 metric 항목: 측정값 (예: PPM 320, 납기준수율 96.5)'),
        na: z.boolean().optional().describe('이 협력사에는 해당 없음'),
        comment: z
          .string()
          .trim()
          .max(1000)
          .nullable()
          .optional()
          .describe('내부 의견 (협력사에 공개 안 됨)'),
        clear: z.boolean().optional().describe('입력을 지움'),
      }),
    )
    .min(1)
    .max(500),
});
export type EvaluationScoreSaveInput = z.infer<typeof evaluationScoreSaveInput>;

export const evaluationScorecardRefInput = z.object({
  scorecardId: z.uuid().optional(),
  cycleId: z.uuid().optional(),
  supplier: supplierRef.optional(),
});

export const evaluationFeedbackInput = z.object({
  scorecardId: z.uuid(),
  feedback: z.string().trim().max(4000).nullable().describe('결과와 함께 협력사에 공개되는 종합 의견'),
});

export const evaluationAdjustInput = z.object({
  scorecardId: z.uuid(),
  criterionKey: z.string().trim().min(1).max(12),
  score: z.number().min(0).max(100).nullable().optional().describe('0~100 환산 점수'),
  na: z.boolean().default(false),
  revert: z.boolean().default(false).describe('조정을 취소하고 원래 점수로'),
  reason,
});
export type EvaluationAdjustInput = z.infer<typeof evaluationAdjustInput>;

export const evaluationObjectionResolveInput = z.object({
  objectionId: z.uuid(),
  decision: z.enum(['accepted', 'rejected']),
  response: reason.describe('협력사에게 보내는 답변'),
  adjust: z
    .object({
      criterionKey: z.string().trim().min(1).max(12),
      score: z.number().min(0).max(100).nullable().optional(),
      na: z.boolean().default(false),
    })
    .optional()
    .describe('수용하며 점수를 고칠 때'),
});
export type EvaluationObjectionResolveInput = z.infer<typeof evaluationObjectionResolveInput>;

export const portalObjectionInput = z.object({
  criterionKey: z.string().trim().max(12).nullable().optional(),
  body: z.string().trim().min(5).max(4000),
});

// ---------------------------------------------------------------- corrective actions

const finding = z.object({
  title: z.string().trim().min(2).max(200),
  detail: z.string().trim().max(2000).nullable().optional(),
  criterionKey: z.string().trim().max(12).nullable().optional(),
});

export const carListInput = z.object({
  statuses: z.array(z.enum(CAR_STATUSES)).optional(),
  supplier: supplierRef.optional(),
  overdue: z.boolean().optional().describe('기한이 지난 것만'),
  ...page,
});
export type CarListInput = z.infer<typeof carListInput>;

export const carRefInput = z.object({ carId: z.uuid() });

export const carCreateInput = z.object({
  supplier: supplierRef.optional().describe('scorecardId가 없으면 필수'),
  scorecardId: z.uuid().optional().describe('평가 결과에서 만들 때 (약점 항목이 지적사항으로 채워짐)'),
  title: z.string().trim().min(2).max(200).optional(),
  source: z.enum(CAR_SOURCES).optional(),
  severity: z.enum(CAR_SEVERITIES).default('minor'),
  description: z.string().trim().min(5).max(8000).optional().describe('문제 내용과 요구 사항'),
  findings: z.array(finding).max(30).optional(),
  responseDueDate: isoDate.optional().describe('개선 계획 회신 기한'),
});
export type CarCreateInput = z.infer<typeof carCreateInput>;

export const carUpdateInput = z.object({
  carId: z.uuid(),
  title: z.string().trim().min(2).max(200).optional(),
  severity: z.enum(CAR_SEVERITIES).optional(),
  description: z.string().trim().min(5).max(8000).optional(),
  findings: z.array(finding).max(30).optional(),
  responseDueDate: isoDate.nullable().optional(),
  completionDueDate: isoDate.nullable().optional().describe('개선 진행중에도 연장 가능'),
});
export type CarUpdateInput = z.infer<typeof carUpdateInput>;

export const carIssueInput = z.object({
  carId: z.uuid(),
  responseDueDate: isoDate.optional(),
  reason: reason.optional(),
});

export const carReviewInput = z.object({
  carId: z.uuid(),
  decision: z.enum(['accepted', 'rejected']),
  comment: reason.describe('협력사에게 전달되는 검토 의견'),
  completionDueDate: isoDate.optional().describe('계획 승인 때: 완료 기한 (생략하면 협력사 계획의 목표일)'),
});
export type CarReviewInput = z.infer<typeof carReviewInput>;

export const carCancelInput = z.object({ carId: z.uuid(), reason });

const text = (max: number) => z.string().trim().max(max).nullable().optional();
export const portalCarPlanInput = z.object({
  containment: z.string().trim().min(2).max(4000).describe('긴급 조치 (봉쇄)'),
  rootCause: z.string().trim().min(2).max(4000),
  correctiveAction: z.string().trim().min(2).max(4000),
  preventiveAction: text(4000),
  owner: z.string().trim().min(1).max(100),
  targetDate: isoDate,
  attachmentIds: z.array(z.uuid()).max(20).default([]),
});
export type PortalCarPlanInput = z.infer<typeof portalCarPlanInput>;

export const portalCarCompletionInput = z.object({
  result: z.string().trim().min(5).max(8000),
  attachmentIds: z.array(z.uuid()).max(20).default([]),
});
export type PortalCarCompletionInput = z.infer<typeof portalCarCompletionInput>;
