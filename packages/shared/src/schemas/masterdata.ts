import { z } from 'zod';
import { ITEM_TYPES, SUPPLIER_STATUSES } from '../labels.js';
import { isValidBizRegNo } from '../validators.js';

export const supplierStatusSchema = z.enum(SUPPLIER_STATUSES);
export const itemTypeSchema = z.enum(ITEM_TYPES);

export const supplierContactInput = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(200).optional(),
  phone: z.string().trim().max(40).optional(),
  title: z.string().trim().max(100).optional(),
  isPrimary: z.boolean().default(false),
});

export const supplierCreateInput = z.object({
  name: z.string().trim().min(1).max(200).describe('협력사명 (법인명)'),
  bizRegNo: z
    .string()
    .trim()
    .refine(isValidBizRegNo, '유효하지 않은 사업자등록번호입니다')
    .describe('사업자등록번호 (10자리, 하이픈 허용)'),
  ceoName: z.string().trim().max(100).optional(),
  country: z.string().length(2).default('KR').describe('ISO 3166-1 alpha-2 국가코드'),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.email().max(200).optional(),
  website: z.url().max(300).optional(),
  currency: z.string().length(3).default('KRW'),
  categoryIds: z.array(z.uuid()).default([]).describe('공급 가능 품목군 ID'),
  contacts: z.array(supplierContactInput).default([]),
  memo: z.string().max(2000).optional(),
});
export type SupplierCreateInput = z.infer<typeof supplierCreateInput>;

/** What `supplier_create` takes: registration itself checks for duplicates, and this confirms past it. */
export const supplierRegisterInput = supplierCreateInput.extend({
  allowSimilar: z
    .boolean()
    .default(false)
    .describe('비슷한 이름의 협력사가 있어도 등록 (다른 회사임을 사용자가 확인한 뒤에만 true)'),
});

export const supplierUpdateInput = supplierCreateInput
  .omit({ bizRegNo: true, contacts: true, country: true, currency: true, categoryIds: true })
  .partial()
  .extend({
    id: z.uuid(),
    // Declared again without their defaults: after partial() a default still fills a field that
    // was left out, and the update would overwrite what is stored with it.
    country: z.string().length(2).optional().describe('ISO 3166-1 alpha-2 국가코드'),
    currency: z.string().length(3).optional(),
    categoryIds: z.array(z.uuid()).optional().describe('공급 가능 품목군 ID (주면 전체를 바꿉니다)'),
  });
export type SupplierUpdateInput = z.infer<typeof supplierUpdateInput>;

/** Fields a supplier may maintain itself through the portal (identity/status stay buyer-controlled). */
export const supplierSelfProfileInput = z.object({
  address: z.string().trim().max(500).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.email().max(200).nullable().optional(),
  website: z.url().max(300).nullable().optional(),
  contacts: z
    .array(supplierContactInput)
    .max(20)
    .refine((cs) => cs.filter((c) => c.isPrimary).length <= 1, '대표 담당자는 한 명만 지정할 수 있습니다')
    .optional(),
});
export type SupplierSelfProfileInput = z.infer<typeof supplierSelfProfileInput>;

export const supplierSearchInput = z.object({
  query: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('협력사명, 코드, 사업자번호 검색어 (유사어 검색 지원)'),
  status: z.array(supplierStatusSchema).optional(),
  categoryId: z.uuid().optional().describe('공급 가능 품목군으로 필터'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(20),
});
export type SupplierSearchInput = z.infer<typeof supplierSearchInput>;

export const itemCreateInput = z.object({
  code: z.string().trim().min(1).max(50).optional().describe('품목코드. 생략 시 채번 규칙으로 자동 생성'),
  name: z.string().trim().min(1).max(200),
  spec: z.string().trim().max(500).optional().describe('규격'),
  itemType: itemTypeSchema,
  categoryId: z.uuid().optional(),
  uom: z.string().trim().min(1).max(10).default('EA'),
  drawingNo: z.string().trim().max(100).optional(),
  makerName: z.string().trim().max(200).optional(),
  makerPartNo: z.string().trim().max(100).optional(),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});
export type ItemCreateInput = z.infer<typeof itemCreateInput>;

/** What `item_create` takes: registration itself checks for duplicates, and this confirms past it. */
export const itemRegisterInput = itemCreateInput.extend({
  allowSimilar: z
    .boolean()
    .default(false)
    .describe('같은 품목으로 보이는 품목이 있어도 등록 (다른 품목임을 사용자가 확인한 뒤에만 true)'),
});

export const itemUpdateInput = z.object({
  id: z.uuid().describe('품목 ID'),
  name: z.string().trim().min(1).max(200).optional(),
  spec: z.string().trim().max(500).nullable().optional(),
  categoryId: z.uuid().nullable().optional(),
  drawingNo: z.string().trim().max(100).nullable().optional(),
  makerName: z.string().trim().max(200).nullable().optional(),
  makerPartNo: z.string().trim().max(100).nullable().optional(),
});
export type ItemUpdateInput = z.infer<typeof itemUpdateInput>;

export const itemSearchInput = z.object({
  query: z.string().trim().max(200).optional().describe('품목명, 코드, 규격, 도면번호 검색어'),
  itemType: z.array(itemTypeSchema).optional(),
  categoryId: z.uuid().optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(20),
});
export type ItemSearchInput = z.infer<typeof itemSearchInput>;

export const itemGetInput = z.object({
  item: z.string().trim().min(1).max(60).describe('품목 id(uuid) 또는 코드'),
});
