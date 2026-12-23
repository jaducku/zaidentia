import { z } from 'zod';
import { CONTRACT_CLAUSE_CATEGORIES, CONTRACT_KINDS, CONTRACT_STATUSES } from '../labels.js';

const isoDate = z.iso.date().describe('YYYY-MM-DD');
const reason = z.string().trim().min(2).max(1000);
const code = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, '영문·숫자·_.- 만 쓸 수 있습니다');
const clauseBody = z
  .string()
  .trim()
  .min(2)
  .max(20_000)
  .describe(
    '조항 본문. {{supplier.name}}, {{supplier.bizRegNo}}, {{supplier.ceo}}, {{buyer.name}}, {{contract.startDate}}, {{contract.endDate}}, {{contract.amount}}, {{contract.currency}}, {{contract.paymentTerms}}, {{contract.deliveryTerms}}, {{contract.noticeDays}}, {{var.이름}} 자리표시자를 쓸 수 있음',
  );
const page = {
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
};

// ---------------------------------------------------------------- clause library & templates

export const clauseListInput = z.object({
  query: z.string().trim().max(200).optional().describe('코드·제목·본문 검색'),
  category: z
    .union([z.enum(CONTRACT_CLAUSE_CATEGORIES), z.array(z.enum(CONTRACT_CLAUSE_CATEGORIES))])
    .optional()
    .describe('분류 (하나 또는 여러 개)'),
  includeInactive: z.boolean().default(false),
  ...page,
  pageSize: page.pageSize.default(50),
});
export type ClauseListInput = z.infer<typeof clauseListInput>;

export const clauseSaveInput = z.object({
  clauseId: z.uuid().optional().describe('주면 수정, 없으면 새 조항'),
  code: code.optional().describe('새 조항에는 필수 (예: PAY-01)'),
  title: z.string().trim().min(1).max(200).optional(),
  category: z.enum(CONTRACT_CLAUSE_CATEGORIES).optional(),
  body: clauseBody.optional(),
  mandatory: z.boolean().optional().describe('이 조항을 쓰는 템플릿에서 만든 계약에서 뺄 수 없음'),
  active: z.boolean().optional(),
});
export type ClauseSaveInput = z.infer<typeof clauseSaveInput>;

export const templateListInput = z.object({
  query: z.string().trim().max(200).optional(),
  includeInactive: z.boolean().default(false),
  templateId: z.uuid().optional().describe('주면 이 템플릿 한 건의 조항 본문과 기본 변수'),
  code: z.string().trim().max(40).optional().describe('templateId 대신 템플릿 코드'),
});
export type TemplateListInput = z.infer<typeof templateListInput>;

export const templateSaveInput = z.object({
  templateId: z.uuid().optional().describe('주면 수정, 없으면 새 템플릿'),
  code: code.optional().describe('새 템플릿에는 필수'),
  name: z.string().trim().min(2).max(200).optional(),
  kind: z.enum(CONTRACT_KINDS).optional(),
  description: z.string().trim().max(2000).optional(),
  clauseCodes: z
    .array(z.string().trim().max(40))
    .min(1)
    .max(200)
    .optional()
    .describe('조항 코드 순서대로 (주면 전체 교체)'),
  defaultTermMonths: z.number().int().min(1).max(240).nullable().optional(),
  defaultAutoRenew: z.boolean().optional(),
  active: z.boolean().optional(),
});
export type TemplateSaveInput = z.infer<typeof templateSaveInput>;

// ---------------------------------------------------------------- contracts

const terms = {
  title: z.string().trim().min(2).max(200),
  startDate: isoDate.describe('계약 시작일'),
  endDate: isoDate.nullable().describe('계약 종료일 (null=기간 없음)'),
  autoRenew: z.boolean().describe('종료일에 해지 통지가 없으면 자동 갱신'),
  renewalMonths: z.number().int().min(1).max(120).nullable().describe('자동 갱신 1회 기간(개월)'),
  noticeDays: z.number().int().min(0).max(365).describe('갱신 거절·해지 통지 기한 (종료일 N일 전)'),
  amount: z.number().positive().max(1e15).nullable().describe('계약 금액 (기본거래계약은 보통 없음)'),
  currency: z.string().length(3),
  paymentTerms: z.string().trim().max(500).nullable(),
  deliveryTerms: z.string().trim().max(500).nullable(),
  variables: z
    .record(z.string().trim().min(1).max(60), z.string().max(2000))
    .describe('{{var.이름}} 자리표시자 값'),
};

export const contractCreateInput = z
  .object({
    templateId: z.uuid().optional(),
    templateCode: z.string().trim().max(40).optional(),
    supplierId: z.uuid().optional(),
    supplierCode: z.string().trim().max(60).optional(),
    kind: z.enum(CONTRACT_KINDS).optional().describe('템플릿 없이 만들 때 필수'),
    title: terms.title.optional().describe('생략하면 템플릿 이름 - 협력사명'),
    startDate: terms.startDate,
    endDate: terms.endDate.optional().describe('생략하면 템플릿 기본 기간'),
    autoRenew: terms.autoRenew.optional(),
    renewalMonths: terms.renewalMonths.optional(),
    noticeDays: terms.noticeDays.default(30),
    amount: terms.amount.optional(),
    currency: terms.currency.default('KRW'),
    paymentTerms: terms.paymentTerms.optional(),
    deliveryTerms: terms.deliveryTerms.optional(),
    variables: terms.variables.default({}),
    clauseCodes: z
      .array(z.string().trim().max(40))
      .max(200)
      .optional()
      .describe('템플릿 없이 만들 때 조항 코드 순서대로'),
  })
  .refine((v) => v.supplierId || v.supplierCode, 'supplierId나 supplierCode를 주세요')
  .refine((v) => v.templateId || v.templateCode || (v.kind && v.clauseCodes?.length), {
    message: '템플릿을 고르거나, kind와 clauseCodes를 주세요',
  });
export type ContractCreateInput = z.infer<typeof contractCreateInput>;

export const clauseEditOp = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('edit'),
    key: z.string().max(40).describe('조항 key (contract_get에 표시)'),
    title: z.string().trim().min(1).max(200).optional(),
    body: clauseBody.optional(),
  }),
  z.object({
    op: z.literal('add'),
    clauseCode: z.string().trim().max(40).optional().describe('조항 라이브러리에서 가져올 때'),
    title: z.string().trim().min(1).max(200).optional(),
    category: z.enum(CONTRACT_CLAUSE_CATEGORIES).optional(),
    body: clauseBody.optional(),
    afterKey: z.string().max(40).nullable().optional().describe('이 조항 뒤에 (null=맨 앞, 생략=맨 끝)'),
  }),
  z.object({ op: z.literal('remove'), key: z.string().max(40) }),
  z.object({
    op: z.literal('move'),
    key: z.string().max(40),
    afterKey: z.string().max(40).nullable().describe('이 조항 뒤로 (null=맨 앞)'),
  }),
]);
export type ClauseEditOp = z.infer<typeof clauseEditOp>;

export const contractUpdateInput = z.object({
  contractId: z.uuid(),
  note: z.string().trim().max(1000).optional().describe('이번 버전의 변경 요약 (협력사에게도 보임)'),
  title: terms.title.optional(),
  startDate: terms.startDate.optional(),
  endDate: terms.endDate.optional(),
  autoRenew: terms.autoRenew.optional(),
  renewalMonths: terms.renewalMonths.optional(),
  noticeDays: terms.noticeDays.optional(),
  amount: terms.amount.optional(),
  currency: terms.currency.optional(),
  paymentTerms: terms.paymentTerms.optional(),
  deliveryTerms: terms.deliveryTerms.optional(),
  variables: terms.variables.optional().describe('주면 해당 이름만 바꿈 (빈 문자열이면 삭제)'),
  clauseEdits: z.array(clauseEditOp).max(100).optional(),
});
export type ContractUpdateInput = z.infer<typeof contractUpdateInput>;

export const contractListInput = z.object({
  query: z.string().trim().max(200).optional().describe('계약번호·제목·협력사명'),
  statuses: z.array(z.enum(CONTRACT_STATUSES)).optional(),
  kinds: z.array(z.enum(CONTRACT_KINDS)).optional(),
  supplierId: z.uuid().optional(),
  expiringWithinDays: z
    .number()
    .int()
    .min(0)
    .max(730)
    .optional()
    .describe('체결된 계약 중 N일 안에 끝나는 것만'),
  ...page,
});
export type ContractListInput = z.infer<typeof contractListInput>;

export const contractRefInput = z.object({ contractId: z.uuid() });
export const contractDiffInput = z.object({
  contractId: z.uuid(),
  from: z.number().int().min(1).optional().describe('비교 기준 버전 (생략=직전 버전)'),
  to: z.number().int().min(1).optional().describe('비교 대상 버전 (생략=현재 버전)'),
});
export const contractSubmitInput = z.object({ contractId: z.uuid(), reason });
export const contractCancelInput = z.object({ contractId: z.uuid(), reason });
export const contractTerminateInput = z.object({
  contractId: z.uuid(),
  terminationDate: isoDate.describe('해지 효력일'),
  reason,
});
export const contractDeriveInput = z.object({
  contractId: z.uuid(),
  relation: z
    .enum(['renewal', 'amendment'])
    .describe('renewal: 다음 기간의 갱신 계약, amendment: 기존 계약을 대체할 변경 계약'),
  startDate: isoDate.optional().describe('생략하면 갱신은 기존 종료일 다음 날, 변경계약은 오늘'),
  endDate: isoDate.nullable().optional().describe('생략하면 갱신은 같은 기간, 변경계약은 기존 종료일'),
  title: terms.title.optional(),
});
export const contractCommentInput = z.object({
  contractId: z.uuid(),
  clauseKey: z.string().max(40).nullable().optional(),
  body: z.string().trim().min(1).max(4000),
});

// ---------------------------------------------------------------- supplier portal

export const portalContractSignInput = z.object({
  versionNo: z.number().int().min(1),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .describe('서명하는 본문의 해시 (화면에 표시된 버전)'),
  signerName: z.string().trim().min(2).max(100),
  signerTitle: z.string().trim().max(100).optional(),
  agree: z.literal(true),
});
export type PortalContractSignInput = z.infer<typeof portalContractSignInput>;

export const portalContractChangeInput = z.object({
  versionNo: z.number().int().min(1),
  comments: z
    .array(
      z.object({
        clauseKey: z.string().max(40).nullable().optional(),
        body: z.string().trim().min(2).max(4000),
      }),
    )
    .min(1)
    .max(50),
});
export type PortalContractChangeInput = z.infer<typeof portalContractChangeInput>;
