import { z } from 'zod';
import { AVL_STATUSES, BOM_STATUSES, BOM_TYPES, PROCUREMENT_TYPES } from '../labels.js';

export const bomTypeSchema = z.enum(BOM_TYPES);

const qty = z.number().positive().max(1e9);

/** A component reference: by item ID or by item code (convenient for the model). */
const componentRef = {
  itemId: z.uuid().optional().describe('구성품 품목 ID'),
  itemCode: z.string().trim().min(1).max(60).optional().describe('구성품 품목코드 (ID 대신 사용 가능)'),
};

export const bomLineInput = z
  .object({
    lineNo: z.number().int().min(1).max(99999).optional().describe('라인 번호 (생략하면 10 단위 자동 부여)'),
    ...componentRef,
    qty: qty.describe('모품목 기준수량당 소요량'),
    uom: z.string().trim().max(10).optional().describe('단위 (생략하면 구성품의 기본 단위)'),
    scrapPct: z.number().min(0).max(100).default(0).describe('손실률 %'),
    procurement: z
      .enum(PROCUREMENT_TYPES)
      .default('buy')
      .describe('조달 구분: buy 구매, make 자작, consigned 사급'),
    position: z.string().trim().max(200).optional().describe('위치/참조번호'),
    remark: z.string().trim().max(500).optional(),
  })
  .refine((l) => !!l.itemId !== !!l.itemCode, '구성품은 itemId 또는 itemCode 중 하나로 지정하세요');
export type BomLineInput = z.infer<typeof bomLineInput>;

const parentRef = {
  itemId: z.uuid().optional().describe('모품목 ID'),
  itemCode: z.string().trim().min(1).max(60).optional().describe('모품목 코드 (ID 대신 사용 가능)'),
};
const requireParent = (v: { itemId?: string | undefined; itemCode?: string | undefined }) =>
  !!v.itemId !== !!v.itemCode;

export const bomCreateInput = z
  .object({
    ...parentRef,
    bomType: bomTypeSchema.default('manufacturing'),
    revision: z.string().trim().min(1).max(10).default('A').describe('리비전 (예: A, B, 01)'),
    baseQty: qty.default(1),
    description: z.string().trim().max(500).optional(),
    lines: z.array(bomLineInput).min(1).max(500),
  })
  .refine(requireParent, '모품목은 itemId 또는 itemCode 중 하나로 지정하세요');
export type BomCreateInput = z.infer<typeof bomCreateInput>;

export const bomRefInput = z
  .object({
    bomId: z.uuid().optional().describe('BOM(리비전) ID'),
    ...parentRef,
    bomType: bomTypeSchema.default('manufacturing'),
    revision: z.string().trim().max(10).optional().describe('리비전 (생략하면 확정본, 없으면 최신 작성본)'),
  })
  .refine((v) => !!v.bomId || !!v.itemId || !!v.itemCode, 'bomId, itemId, itemCode 중 하나가 필요합니다');
export type BomRefInput = z.infer<typeof bomRefInput>;

export const bomListInput = z.object({
  q: z.string().trim().max(100).optional().describe('모품목 코드·이름 검색'),
  bomType: bomTypeSchema.optional().describe('생략하면 전체'),
  statuses: z
    .array(z.enum(BOM_STATUSES))
    .optional()
    .describe('생략하면 확정본과 작성중 (폐기된 리비전은 obsolete로 따로 봅니다)'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});
export type BomListInput = z.infer<typeof bomListInput>;

export const bomLineEdit = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), line: bomLineInput }),
  z.object({
    op: z.literal('update'),
    lineNo: z.number().int().min(1),
    qty: qty.optional(),
    scrapPct: z.number().min(0).max(100).optional(),
    procurement: z.enum(PROCUREMENT_TYPES).optional(),
    position: z.string().trim().max(200).nullable().optional(),
    remark: z.string().trim().max(500).nullable().optional(),
  }),
  z.object({ op: z.literal('remove'), lineNo: z.number().int().min(1) }),
]);
export const bomEditLinesInput = z.object({
  bomId: z.uuid().describe('작성중(draft) BOM ID'),
  edits: z.array(bomLineEdit).min(1).max(200),
});
export type BomEditLinesInput = z.infer<typeof bomEditLinesInput>;

export const bomReviseInput = z.object({
  fromBomId: z.uuid().describe('복사할 기준 BOM ID (보통 현재 확정본)'),
  revision: z.string().trim().min(1).max(10).describe('새 리비전'),
  ecoNo: z.string().trim().max(60).optional().describe('설계변경(ECO) 번호'),
  changeReason: z.string().trim().min(2).max(1000).describe('변경 사유'),
});
export type BomReviseInput = z.infer<typeof bomReviseInput>;

export const bomExplodeInput = z
  .object({
    bomId: z.uuid().optional(),
    ...parentRef,
    bomType: bomTypeSchema.default('manufacturing'),
    qty: qty.default(1).describe('모품목 생산 수량'),
    maxDepth: z.number().int().min(1).max(20).default(10),
    sourcing: z
      .boolean()
      .optional()
      .describe('true면 구매 자재별 사용 가능한 승인 협력사(AVL) 수와 소싱 리스크를 함께 확인'),
  })
  .refine((v) => !!v.bomId || !!v.itemId || !!v.itemCode, 'bomId, itemId, itemCode 중 하나가 필요합니다');
export type BomExplodeInput = z.infer<typeof bomExplodeInput>;

export const avlStatusSchema = z.enum(AVL_STATUSES);

export const avlUpsertInput = z
  .object({
    supplierId: z.uuid().describe('협력사 ID'),
    itemId: z.uuid().optional().describe('품목 ID (품목 단위 AVL)'),
    itemCode: z.string().trim().max(60).optional().describe('품목코드 (ID 대신 사용 가능)'),
    categoryId: z.uuid().optional().describe('품목군 ID (품목군 단위 AVL)'),
    priority: z.number().int().min(1).max(99).optional().describe('우선순위 (1=주 공급처)'),
    sharePct: z.number().min(0).max(100).nullable().optional().describe('배분 비율 %'),
    supplierPartNo: z.string().trim().max(100).nullable().optional(),
    leadTimeDays: z.number().int().min(0).max(1000).nullable().optional(),
    moq: z.number().min(0).nullable().optional().describe('최소 발주 수량'),
    validFrom: z.iso.date().nullable().optional(),
    validTo: z.iso.date().nullable().optional(),
    note: z.string().trim().max(1000).nullable().optional(),
  })
  .refine(
    (v) => [v.itemId, v.itemCode, v.categoryId].filter(Boolean).length === 1,
    'itemId, itemCode, categoryId 중 정확히 하나를 지정하세요',
  );
export type AvlUpsertInput = z.infer<typeof avlUpsertInput>;

export const avlListInput = z.object({
  itemId: z.uuid().optional(),
  itemCode: z.string().trim().max(60).optional(),
  categoryId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
  status: z.array(avlStatusSchema).optional(),
  q: z.string().trim().max(100).optional().describe('전체 목록에서 협력사·품목·품목군 이름/코드 검색'),
  page: z.number().int().min(1).default(1).describe('전체 목록의 페이지'),
  pageSize: z.number().int().min(1).max(100).default(20),
});
export type AvlListInput = z.infer<typeof avlListInput>;
