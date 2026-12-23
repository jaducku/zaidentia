import { z } from 'zod';
import { t } from '../i18n/index.js';
import {
  CREDIT_RATINGS,
  ESG_CAMPAIGN_STATUSES,
  ESG_EVIDENCE_RULES,
  ESG_QUESTION_TYPES,
  ESG_RESPONSE_STATUSES,
  ESG_SECTIONS,
  MINERALS,
  RISK_DIMENSIONS,
  RISK_EVENT_CATEGORIES,
  RISK_EVENT_STATUSES,
  RISK_LEVELS,
  RISK_SEVERITIES,
  SMELTER_STATUSES,
} from '../labels.js';

const isoDate = z.iso.date().describe('YYYY-MM-DD');
const reason = z.string().trim().min(2).max(1000);
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const page = {
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
};
const supplierRef = z.string().trim().min(1).max(60).describe('협력사 id(uuid) 또는 코드');
/** Amounts in millions of KRW (백만원). */
const amount = z.number().min(-1e12).max(1e12).nullable().optional();

// ================================================================ risk

export const riskDashboardInput = z.object({});

export const riskListInput = z.object({
  levels: z.array(z.enum(RISK_LEVELS)).max(4).optional().describe('리스크 등급 필터'),
  dimension: z.enum(RISK_DIMENSIONS).optional().describe('이 영역 점수가 높은 순으로 정렬'),
  q: z.string().trim().max(100).optional().describe('협력사명·코드 검색'),
  ...page,
});
export type RiskListInput = z.infer<typeof riskListInput>;

export const riskGetInput = z.object({ supplier: supplierRef });
export const riskRecomputeInput = z.object({
  supplier: supplierRef.optional().describe('생략하면 전체 협력사를 다시 계산'),
});

export const riskSingleSourceInput = z.object({
  riskyOnly: z.boolean().optional().describe('공급원이 리스크 높음·심각인 품목만'),
  q: z.string().trim().max(100).optional().describe('품목 코드·이름 검색'),
  ...page,
});
export type RiskSingleSourceInput = z.infer<typeof riskSingleSourceInput>;

export const riskEventListInput = z.object({
  supplier: supplierRef.optional(),
  statuses: z.array(z.enum(RISK_EVENT_STATUSES)).max(3).optional(),
  open: z.boolean().optional().describe('true면 대응중·모니터링만'),
  categories: z.array(z.enum(RISK_EVENT_CATEGORIES)).max(9).optional(),
  ...page,
});
export type RiskEventListInput = z.infer<typeof riskEventListInput>;

export const riskEventCreateInput = z.object({
  supplier: supplierRef,
  category: z.enum(RISK_EVENT_CATEGORIES),
  severity: z
    .enum(RISK_SEVERITIES)
    .describe('low=경미, medium=보통, high=중대, critical=치명 (공급 중단 우려)'),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(2).max(5000),
  occurredOn: isoDate.optional().describe('발생일 (생략하면 오늘)'),
  source: text(500).describe('출처 (뉴스 링크, 협력사 통보, 내부 확인 등)'),
  impact: text(2000).describe('영향 (품목, 발주, 재고 일수 등)'),
  mitigation: text(2000).describe('대응 계획 (대체 공급원, 안전재고 등)'),
});
export type RiskEventCreateInput = z.infer<typeof riskEventCreateInput>;

export const riskEventUpdateInput = z.object({
  eventId: z.uuid(),
  severity: z.enum(RISK_SEVERITIES).optional(),
  status: z.enum(['open', 'monitoring']).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(2).max(5000).optional(),
  impact: text(2000),
  mitigation: text(2000),
  note: text(1000).describe('경과 메모 (이력에 남습니다)'),
});
export type RiskEventUpdateInput = z.infer<typeof riskEventUpdateInput>;
export const riskEventCloseInput = z.object({ eventId: z.uuid(), comment: reason });

export const riskFinancialSetInput = z.object({
  supplier: supplierRef,
  fiscalYear: z.number().int().min(1990).max(2100).describe('회계연도'),
  revenue: amount.describe('매출액 (백만원)'),
  operatingProfit: amount.describe('영업이익 (백만원)'),
  netIncome: amount.describe('당기순이익 (백만원)'),
  totalAssets: amount.describe('자산총계 (백만원)'),
  totalLiabilities: amount.describe('부채총계 (백만원)'),
  currentAssets: amount.describe('유동자산 (백만원)'),
  currentLiabilities: amount.describe('유동부채 (백만원)'),
  creditRating: z.enum(CREDIT_RATINGS).nullable().optional().describe('기업 신용등급'),
  ratedBy: text(100).describe('신용평가사'),
  source: text(200).describe('출처 (감사보고서, DART, 협력사 제출 등)'),
  note: text(1000),
});
export type RiskFinancialSetInput = z.infer<typeof riskFinancialSetInput>;
export const FINANCIAL_COVERAGES = ['registered', 'missing'] as const;
export const riskFinancialListInput = z.object({
  supplier: supplierRef.optional().describe('생략하면 전체 협력사의 최근 재무 목록'),
  q: z.string().trim().max(100).optional().describe('협력사명·코드 검색 (전체 목록)'),
  coverage: z
    .array(z.enum(FINANCIAL_COVERAGES))
    .max(2)
    .optional()
    .describe('registered: 재무 정보 있음, missing: 없음 (전체 목록)'),
  ...page,
});
export type RiskFinancialListInput = z.infer<typeof riskFinancialListInput>;

// ================================================================ ESG questionnaires

const questionKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,30}$/);
const question = z
  .object({
    key: questionKey.describe('문항 키 (예: E1)'),
    section: z.enum(ESG_SECTIONS),
    text: z.string().trim().min(2).max(500),
    help: text(1000),
    type: z.enum(ESG_QUESTION_TYPES),
    options: z
      .array(
        z.object({
          value: z.string().trim().min(1).max(40),
          label: z.string().trim().min(1).max(200),
          points: z.number().min(0).max(100),
        }),
      )
      .max(10)
      .optional()
      .describe('choice 문항의 보기'),
    points: z.number().min(0).max(100).default(0).describe('배점 (number·text 문항은 0)'),
    yesIsGood: z.boolean().default(true).describe('yes_no: 예가 좋은 답이면 true'),
    required: z.boolean().default(true),
    evidence: z
      .enum(ESG_EVIDENCE_RULES)
      .default('none')
      .describe('증빙: none, optional, on_yes(예일 때 필수), required'),
  })
  .superRefine((q, ctx) => {
    if (q.type === 'choice') {
      if (!q.options || q.options.length < 2)
        ctx.addIssue({ code: 'custom', message: t`${q.key}: 보기를 2개 이상 주세요.`, path: ['options'] });
      else if (new Set(q.options.map((o) => o.value)).size !== q.options.length)
        ctx.addIssue({ code: 'custom', message: t`${q.key}: 보기 값이 겹칩니다.`, path: ['options'] });
      else if (q.options.some((o) => o.points > q.points))
        ctx.addIssue({
          code: 'custom',
          message: t`${q.key}: 보기 점수가 배점보다 큽니다.`,
          path: ['options'],
        });
    } else if (q.options?.length) {
      ctx.addIssue({
        code: 'custom',
        message: t`${q.key}: 보기는 choice 문항에만 씁니다.`,
        path: ['options'],
      });
    }
    if ((q.type === 'number' || q.type === 'text') && q.points > 0)
      ctx.addIssue({
        code: 'custom',
        message: t`${q.key}: 숫자·서술 문항은 점수가 없습니다.`,
        path: ['points'],
      });
    if (q.evidence === 'on_yes' && q.type !== 'yes_no')
      ctx.addIssue({
        code: 'custom',
        message: t`${q.key}: on_yes 증빙은 yes_no 문항에만 씁니다.`,
        path: ['evidence'],
      });
  });
export type EsgQuestionInput = z.infer<typeof question>;

export const esgQuestionnaireListInput = z
  .object({
    code: z.string().trim().min(1).max(40).optional().describe('주면 이 설문지 한 건의 문항·배점·증빙'),
    version: z.number().int().min(1).optional().describe('code의 버전 (생략하면 최신)'),
  })
  .refine((v) => v.version === undefined || !!v.code, 'version은 code와 함께 주세요');
export const esgQuestionnaireSaveInput = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9-]{2,40}$/)
      .describe('설문지 코드 (영문 대문자·숫자·-)'),
    name: z.string().trim().min(2).max(200),
    description: text(2000),
    questions: z.array(question).min(1).max(120),
    includeMinerals: z.boolean().default(false).describe('분쟁광물(3TG·코발트·운모) 제련소 신고 포함'),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const keys = v.questions.map((q) => q.key);
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup)
      ctx.addIssue({ code: 'custom', message: t`문항 키 ${dup}가 두 번 있습니다.`, path: ['questions'] });
    if (!v.questions.some((q) => q.points > 0))
      ctx.addIssue({
        code: 'custom',
        message: t`점수가 있는 문항이 하나 이상 필요합니다.`,
        path: ['questions'],
      });
  });
export type EsgQuestionnaireSaveInput = z.infer<typeof esgQuestionnaireSaveInput>;

// ================================================================ ESG campaigns

export const esgCampaignListInput = z.object({
  statuses: z.array(z.enum(ESG_CAMPAIGN_STATUSES)).max(4).optional(),
  ...page,
});
export type EsgCampaignListInput = z.infer<typeof esgCampaignListInput>;
export const esgCampaignRefInput = z.object({ campaignId: z.uuid() });
export const esgCampaignGetInput = z.object({
  campaignId: z.uuid(),
  responseStatuses: z.array(z.enum(ESG_RESPONSE_STATUSES)).max(6).optional(),
});

export const esgCampaignCreateInput = z
  .object({
    name: z.string().trim().min(2).max(200).describe('예: 2026년 협력사 ESG 자가진단'),
    questionnaire: z.string().trim().min(1).max(40).describe('설문지 코드 (최신 버전 사용)'),
    suppliers: z.array(supplierRef).max(2000).optional().describe('대상 협력사'),
    allApproved: z.boolean().optional().describe('true면 승인된 협력사 전체'),
    dueDate: isoDate.optional().describe('응답 기한 (생략하면 발송일 + 30일)'),
    message: text(2000).describe('협력사에 보내는 안내문'),
  })
  .refine((v) => v.allApproved || (v.suppliers?.length ?? 0) > 0, {
    message: '대상 협력사(suppliers)를 주거나 allApproved를 true로 하세요.',
  });
export type EsgCampaignCreateInput = z.infer<typeof esgCampaignCreateInput>;

export const esgCampaignUpdateInput = z.object({
  campaignId: z.uuid(),
  name: z.string().trim().min(2).max(200).optional(),
  dueDate: isoDate.optional(),
  message: text(2000),
  addSuppliers: z.array(supplierRef).max(2000).optional(),
  removeSuppliers: z.array(supplierRef).max(2000).optional(),
});
export type EsgCampaignUpdateInput = z.infer<typeof esgCampaignUpdateInput>;
export const esgCampaignLaunchInput = z.object({ campaignId: z.uuid(), dueDate: isoDate.optional() });
export const esgCampaignCancelInput = z.object({ campaignId: z.uuid(), reason });

export const esgResponseRefInput = z.object({ responseId: z.uuid() });
export const esgResponseReviewInput = z
  .object({
    responseId: z.uuid(),
    decision: z.enum(['accepted', 'returned']),
    comment: text(2000),
  })
  .refine((v) => v.decision === 'accepted' || (v.comment?.length ?? 0) >= 2, {
    message: '보완 요청에는 의견(comment)이 필요합니다.',
    path: ['comment'],
  });
export type EsgResponseReviewInput = z.infer<typeof esgResponseReviewInput>;
export const esgFileOpenInput = z.object({ responseId: z.uuid(), fileId: z.uuid() });

export const esgMineralsReportInput = z.object({
  metal: z
    .union([z.enum(MINERALS), z.array(z.enum(MINERALS))])
    .optional()
    .describe('광물 (하나 또는 여러 개)'),
  issuesOnly: z.boolean().optional().describe('미참여·부적합·확인 불가 제련소가 있거나 신고가 빠진 협력사만'),
});

// ================================================================ portal

const answer = z.object({
  value: z.union([z.boolean(), z.number(), z.string().trim().max(5000)]).nullable(),
  comment: text(2000),
});
export const mineralDeclaration = z.object({
  metals: z.array(z.enum(MINERALS)).max(6).describe('제품에 들어가는 광물'),
  policy: z.boolean().nullable().optional().describe('책임 있는 광물 조달 정책 보유'),
  smelters: z
    .array(
      z.object({
        metal: z.enum(MINERALS),
        name: z.string().trim().min(1).max(200),
        smelterId: text(40).describe('RMI 제련소 ID (예: CID001070)'),
        country: text(60),
        status: z.enum(SMELTER_STATUSES),
      }),
    )
    .max(500),
  note: text(2000),
});
export type MineralDeclarationInput = z.infer<typeof mineralDeclaration>;

export const portalEsgSaveInput = z.object({
  answers: z.record(questionKey, answer),
  minerals: mineralDeclaration.optional(),
});
export type PortalEsgSaveInput = z.infer<typeof portalEsgSaveInput>;
