import { z } from 'zod';
import { PRICE_STATES } from '../labels.js';
import { costLineInput } from './sourcing.js';

const money = z.number().nonnegative().max(1e14);
const isoDate = z.iso.date();

const itemRef = {
  itemId: z.uuid().optional(),
  itemCode: z.string().trim().min(1).max(60).optional().describe('품목코드 (ID 대신 사용 가능)'),
};
const supplierRef = {
  supplierId: z.uuid().optional(),
  supplierCode: z.string().trim().min(1).max(60).optional().describe('협력사 코드 (ID 대신 사용 가능)'),
};

export const priceListInput = z.object({
  ...itemRef,
  ...supplierRef,
  query: z.string().trim().max(200).optional().describe('품목코드·품목명·협력사명 검색어'),
  states: z
    .array(z.enum(PRICE_STATES))
    .optional()
    .describe('기본: 유효(current)와 적용 예정(future). 이력까지 보려면 expired, superseded 포함'),
  asOf: isoDate.optional().describe('이 날짜 기준 유효 여부 (기본 오늘)'),
  expiringWithinDays: z.number().int().min(1).max(365).optional().describe('N일 안에 만료되는 단가만'),
  currency: z.string().length(3).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(50),
});
export type PriceListInput = z.infer<typeof priceListInput>;

export const priceSetInput = z
  .object({
    ...itemRef,
    ...supplierRef,
    unitPrice: money.describe('단위당 단가'),
    currency: z.string().length(3).default('KRW'),
    uom: z.string().trim().max(10).optional().describe('생략하면 품목 기본 단위'),
    minQty: z
      .number()
      .nonnegative()
      .max(1e9)
      .default(0)
      .describe('이 수량 이상 주문에 적용 (구간 단가, 0=전체)'),
    validFrom: isoDate.describe('적용 시작일'),
    validTo: isoDate.optional().describe('적용 종료일 (생략하면 다음 단가가 정해질 때까지)'),
    leadTimeDays: z.number().int().min(0).max(3650).optional(),
    moq: z.number().positive().max(1e9).optional(),
    paymentTerms: z.string().trim().max(200).optional(),
    deliveryTerms: z.string().trim().max(200).optional(),
    reason: z.string().trim().min(2).max(500).describe('등록·변경 사유 (감사 로그에 기록)'),
  })
  .refine((v) => !!v.itemId !== !!v.itemCode, '품목은 itemId 또는 itemCode 중 하나로 지정하세요')
  .refine(
    (v) => !!v.supplierId !== !!v.supplierCode,
    '협력사는 supplierId 또는 supplierCode 중 하나로 지정하세요',
  )
  .refine((v) => !v.validTo || v.validTo >= v.validFrom, '종료일은 시작일 이후여야 합니다');
export type PriceSetInput = z.infer<typeof priceSetInput>;

export const priceGetInput = z.object({ priceId: z.uuid() });

export const priceEndInput = z.object({
  priceId: z.uuid(),
  validTo: isoDate.describe('마지막 적용일'),
  reason: z.string().trim().min(2).max(500),
});

export const shouldCostSetInput = z
  .object({
    ...itemRef,
    currency: z.string().length(3).default('KRW'),
    lines: z.array(costLineInput).min(1).max(60),
    basis: z.string().trim().max(2000).optional().describe('산정 근거 (원자재 시세, 표준 공수 등)'),
  })
  .refine((v) => !!v.itemId !== !!v.itemCode, '품목은 itemId 또는 itemCode 중 하나로 지정하세요');
export type ShouldCostSetInput = z.infer<typeof shouldCostSetInput>;

export const shouldCostGetInput = z
  .object({ ...itemRef })
  .refine((v) => !!v.itemId !== !!v.itemCode, '품목은 itemId 또는 itemCode 중 하나로 지정하세요');

export const rfxCostInput = z.object({ rfxId: z.uuid(), lineId: z.uuid().describe('RFx 라인 ID') });
