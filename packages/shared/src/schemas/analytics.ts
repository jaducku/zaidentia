import { z } from 'zod';
import { PERFORMANCE_DIMENSIONS, SPEND_BASES, SPEND_DIMENSIONS } from '../labels.js';

const isoDate = z.iso.date().describe('YYYY-MM-DD');
const ref = () => z.string().trim().min(1).max(60);

/** Reporting period; both ends inclusive. Defaults to the year to date. */
const period = {
  from: isoDate.optional().describe('시작일 (생략하면 올해 1월 1일)'),
  to: isoDate.optional().describe('종료일 (생략하면 오늘)'),
};
const filters = {
  supplier: ref().describe('협력사 id(uuid) 또는 코드').optional(),
  category: ref().optional().describe('품목 분류 id 또는 코드 (하위 분류 포함)'),
  item: ref().describe('품목 id(uuid) 또는 코드').optional(),
};

export const analyticsOverviewInput = z.object({ ...period });
export type AnalyticsOverviewInput = z.infer<typeof analyticsOverviewInput>;

export const analyticsSpendInput = z.object({
  ...period,
  basis: z
    .enum(SPEND_BASES)
    .default('ordered')
    .describe('ordered 발주 기준(발행일) / received 입고 기준(입고일)'),
  by: z.enum(SPEND_DIMENSIONS).default('supplier').describe('행 기준'),
  split: z.enum(SPEND_DIMENSIONS).optional().describe('행마다 다시 나눌 두 번째 기준 (큐브)'),
  ...filters,
  contracted: z.boolean().optional().describe('true 계약 단가 발주만, false 비계약(수기 단가)만'),
  top: z.number().int().min(1).max(200).default(20).describe('상위 몇 행까지 (나머지는 기타로 묶음)'),
});
export type AnalyticsSpendInput = z.infer<typeof analyticsSpendInput>;

export const analyticsSavingsInput = z.object({
  ...period,
  ...filters,
});
export type AnalyticsSavingsInput = z.infer<typeof analyticsSavingsInput>;

export const analyticsDeliveryInput = z.object({
  ...period,
  by: z.enum(PERFORMANCE_DIMENSIONS).default('supplier'),
  ...filters,
  top: z.number().int().min(1).max(200).default(30),
});
export type AnalyticsDeliveryInput = z.infer<typeof analyticsDeliveryInput>;

/** Delivery and quality take the same breakdown, so one tool serves both. */
export const analyticsPerformanceInput = analyticsDeliveryInput.extend({
  metric: z
    .enum(['delivery', 'quality'])
    .default('delivery')
    .describe('delivery 납기 준수율(OTD), quality 불량률(PPM)·로트 합격률·부적합'),
});

export type AnalyticsQualityInput = AnalyticsDeliveryInput;

export const analyticsSupplierInput = z.object({
  supplier: ref().describe('협력사 id(uuid) 또는 코드'),
  ...period,
});
export type AnalyticsSupplierInput = z.infer<typeof analyticsSupplierInput>;

// ---------------------------------------------------------------- exchange rates

export const fxRateListInput = z.object({
  currency: z.string().trim().length(3).toUpperCase().optional(),
});

export const fxRateSetInput = z.object({
  currency: z.string().trim().length(3).toUpperCase().describe('통화 코드 (예: USD)'),
  validFrom: isoDate.describe('적용 시작일'),
  rate: z.number().positive().max(1e7).describe('1 단위당 원화 (예: USD 1,380.5)'),
  source: z.string().trim().max(100).nullable().optional().describe('출처 (예: 서울외국환중개 매매기준율)'),
});
export type FxRateSetInput = z.infer<typeof fxRateSetInput>;

export const fxRateDeleteInput = z.object({ id: z.uuid() });

// ---------------------------------------------------------------- supplier portal

export const portalKpiInput = z.object({
  months: z.number().int().min(3).max(24).default(12),
});
