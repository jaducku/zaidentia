import { z } from 'zod';
import { AUCTION_DECREMENT_TYPES, AUCTION_STATUSES, AUCTION_VISIBILITIES } from '../labels.js';
import { rfxLineInput } from './sourcing.js';

const money = z.number().positive().max(1e14);
const reason = z.string().trim().min(2).max(1000);

const rules = {
  startsAt: z.iso.datetime({ offset: true }).describe('시작 일시 (시간대 포함 ISO 8601)'),
  durationMinutes: z.number().int().min(5).max(1440).describe('진행 시간(분). 연장 전 기준'),
  visibility: z
    .enum(AUCTION_VISIBILITIES)
    .describe('price=협력사에게 현재 최저 합계 공개, rank=자기 순위만 공개'),
  decrementType: z.enum(AUCTION_DECREMENT_TYPES).describe('최소 인하폭 단위: percent(%) 또는 amount(금액)'),
  decrementValue: z.number().positive().max(1e12).describe('자기 직전 입찰보다 최소 이만큼 낮춰야 함'),
  extensionMinutes: z
    .number()
    .int()
    .min(0)
    .max(30)
    .describe('마감 N분 안에 입찰이 들어오면 N분 연장 (0=연장 없음)'),
  maxExtensions: z.number().int().min(0).max(50),
};

export const auctionCreateInput = z
  .object({
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(4000).optional(),
    currency: z.string().length(3).default('KRW'),
    fromRfxId: z
      .uuid()
      .optional()
      .describe('개찰된 RFQ에서 라인과 전 라인 응찰 협력사를 가져옴. 최저 견적 합계가 기준·시작가가 됨'),
    lines: z.array(rfxLineInput).max(100).default([]),
    supplierIds: z.array(z.uuid()).max(50).default([]),
    supplierCodes: z.array(z.string().trim().max(60)).max(50).default([]),
    ...rules,
    durationMinutes: rules.durationMinutes.default(30),
    visibility: rules.visibility.default('rank'),
    decrementType: rules.decrementType.default('percent'),
    decrementValue: rules.decrementValue.default(0.5),
    extensionMinutes: rules.extensionMinutes.default(3),
    maxExtensions: rules.maxExtensions.default(10),
    ceilingTotal: money
      .nullable()
      .optional()
      .describe('입찰 합계 상한(시작가). 생략하면 RFQ 최저 견적 합계, null이면 상한 없음'),
    baselineTotal: money.optional().describe('절감액 계산 기준 합계 (생략하면 RFQ 최저 견적 합계)'),
    paymentTerms: z.string().trim().max(200).optional(),
    deliveryTerms: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.fromRfxId || v.lines.length > 0, '라인을 지정하거나 fromRfxId를 주세요');
export type AuctionCreateInput = z.infer<typeof auctionCreateInput>;

export const auctionUpdateInput = z.object({
  auctionId: z.uuid(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(4000).optional(),
  startsAt: rules.startsAt.optional(),
  durationMinutes: rules.durationMinutes.optional(),
  visibility: rules.visibility.optional(),
  decrementType: rules.decrementType.optional(),
  decrementValue: rules.decrementValue.optional(),
  extensionMinutes: rules.extensionMinutes.optional(),
  maxExtensions: rules.maxExtensions.optional(),
  ceilingTotal: money.nullable().optional(),
  baselineTotal: money.nullable().optional(),
  lines: z.array(rfxLineInput).min(1).max(100).optional().describe('주면 라인 전체를 교체'),
  supplierIds: z.array(z.uuid()).max(50).optional().describe('주면 초대 협력사 전체를 교체'),
  supplierCodes: z.array(z.string().trim().max(60)).max(50).optional(),
});
export type AuctionUpdateInput = z.infer<typeof auctionUpdateInput>;

export const auctionListInput = z.object({
  query: z.string().trim().max(200).optional(),
  statuses: z.array(z.enum(AUCTION_STATUSES)).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});
export type AuctionListInput = z.infer<typeof auctionListInput>;

export const auctionRefInput = z.object({ auctionId: z.uuid() });
export const auctionExtendInput = z.object({
  auctionId: z.uuid(),
  minutes: z.number().int().min(1).max(240),
  reason,
});
export const auctionCancelInput = z.object({ auctionId: z.uuid(), reason });
export const auctionAwardInput = z.object({
  auctionId: z.uuid(),
  supplierId: z.uuid().describe('낙찰 협력사 (보통 1위)'),
  reason,
});

export const portalBidInput = z.object({
  lines: z
    .array(z.object({ lineId: z.uuid(), unitPrice: money }))
    .min(1)
    .max(100),
});
export type PortalBidInput = z.infer<typeof portalBidInput>;
