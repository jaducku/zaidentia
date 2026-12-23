import { z } from 'zod';
import { APPLICATION_STATUSES, DOC_STATUSES, SUPPLIER_DOC_TYPES } from '../labels.js';
import { isValidBizRegNo } from '../validators.js';

const isoDate = z.iso.date();
const bizRegNo = z.string().trim().refine(isValidBizRegNo, '유효하지 않은 사업자등록번호입니다');

export const docTypeSchema = z.enum(SUPPLIER_DOC_TYPES);
export const docStatusSchema = z.enum(DOC_STATUSES);
export const applicationStatusSchema = z.enum(APPLICATION_STATUSES);

export const supplierInviteInput = z.object({
  companyName: z.string().trim().min(1).max(200).describe('초대할 회사명'),
  email: z.email().max(200).describe('초대 메일을 받을 담당자 이메일'),
  contactName: z.string().trim().min(1).max(100).describe('담당자 이름'),
  bizRegNo: bizRegNo.optional().describe('사업자등록번호 (알고 있는 경우)'),
  supplierId: z
    .uuid()
    .optional()
    .describe('이미 잠재 협력사로 등록해 둔 경우 그 협력사 ID (등록 정보를 협력사가 직접 완성)'),
  categoryIds: z.array(z.uuid()).max(50).default([]).describe('소싱 대상 품목군 ID'),
  message: z.string().trim().max(2000).optional().describe('초대 메일에 넣을 안내 문구'),
  validDays: z.number().int().min(1).max(60).default(14).describe('초대 링크 유효 기간(일)'),
});
export type SupplierInviteInput = z.infer<typeof supplierInviteInput>;

/** What `onboarding_invite` takes: the invitation itself checks for duplicates, and this confirms past it. */
export const supplierInviteToolInput = supplierInviteInput.extend({
  allowSimilar: z
    .boolean()
    .default(false)
    .describe('비슷한 이름의 협력사가 있어도 초대 (다른 회사임을 사용자가 확인한 뒤에만 true)'),
});

export const invitationListInput = z.object({
  status: z.array(z.enum(['sent', 'registered', 'revoked', 'expired'])).optional(),
  query: z.string().trim().max(200).optional().describe('회사명/이메일 검색'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

/** Portal: the invitee creates the company record and its own portal account. */
export const portalRegisterInput = z.object({
  token: z.string().min(20).max(200),
  company: z.object({
    name: z.string().trim().min(1).max(200),
    bizRegNo,
    ceoName: z.string().trim().min(1).max(100),
    address: z.string().trim().max(500).optional(),
    phone: z.string().trim().max(40).optional(),
    website: z.url().max(300).optional(),
  }),
  user: z.object({
    name: z.string().trim().min(1).max(100),
    phone: z.string().trim().max(40).optional(),
    title: z.string().trim().max(100).optional(),
    loginId: z
      .string()
      .trim()
      .min(4)
      .max(100)
      .regex(/^[A-Za-z0-9._@-]+$/, '영문, 숫자, . _ @ - 만 사용할 수 있습니다'),
    password: z.string().min(1).max(200),
  }),
});
export type PortalRegisterInput = z.infer<typeof portalRegisterInput>;

/** Portal: application fields the supplier fills in while it is a draft or returned. */
export const applicationUpdateInput = z.object({
  company: z
    .object({
      name: z.string().trim().min(1).max(200),
      ceoName: z.string().trim().min(1).max(100),
      address: z.string().trim().max(500).nullable(),
      phone: z.string().trim().max(40).nullable(),
      email: z.email().max(200).nullable(),
      website: z.url().max(300).nullable(),
    })
    .partial()
    .optional(),
  bank: z
    .object({
      bankName: z.string().trim().min(1).max(100),
      accountHolder: z.string().trim().min(1).max(100),
      accountNo: z
        .string()
        .trim()
        .regex(/^[0-9-]{6,30}$/, '계좌번호는 숫자와 하이픈만 입력하세요'),
    })
    .optional(),
  categoryIds: z.array(z.uuid()).max(50).optional(),
  introduction: z.string().trim().max(4000).nullable().optional(),
});
export type ApplicationUpdateInput = z.infer<typeof applicationUpdateInput>;

/** Metadata sent with an uploaded document file. */
export const documentMetaInput = z
  .object({
    docType: docTypeSchema,
    title: z.string().trim().max(200).optional(),
    certNo: z.string().trim().max(100).optional(),
    issuer: z.string().trim().max(200).optional(),
    issuedOn: isoDate.optional(),
    expiresOn: isoDate.optional(),
    replacesId: z.uuid().optional().describe('갱신하는 기존 서류 ID (기타 인증서처럼 여러 건인 경우)'),
  })
  .refine((d) => !d.issuedOn || !d.expiresOn || d.issuedOn <= d.expiresOn, {
    message: '만료일은 발급일 이후여야 합니다',
    path: ['expiresOn'],
  });
export type DocumentMetaInput = z.infer<typeof documentMetaInput>;

export const applicationListInput = z.object({
  status: z.array(applicationStatusSchema).optional().describe('기본값: 심사 대기(submitted)'),
  query: z.string().trim().max(200).optional().describe('회사명/사업자번호 검색'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

export const applicationRefInput = z
  .object({
    applicationId: z.uuid().optional(),
    supplierId: z.uuid().optional().describe('협력사 ID (가장 최근 신청서)'),
  })
  .refine((v) => v.applicationId || v.supplierId, '신청서 ID 또는 협력사 ID가 필요합니다');

export const applicationDecisionInput = z.object({
  applicationId: z.uuid(),
  decision: z.enum(['approve', 'return', 'reject']),
  reason: z.string().trim().min(2).max(2000),
});

export const documentReviewInput = z.object({
  documentId: z.uuid(),
  decision: z.enum(['verify', 'reject']),
  note: z.string().trim().max(1000).optional(),
});

export const documentListInput = z.object({
  supplierId: z.uuid().optional().describe('특정 협력사의 서류만'),
  docType: z.array(docTypeSchema).optional(),
  status: z.array(docStatusSchema).optional().describe('기본값: 이전 버전 제외'),
  expiringWithinDays: z
    .number()
    .int()
    .min(0)
    .max(365)
    .optional()
    .describe('N일 이내 만료(이미 만료 포함) 서류만'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(50),
});
