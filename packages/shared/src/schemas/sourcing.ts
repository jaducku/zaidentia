import { z } from 'zod';
import { COST_CATEGORIES, RFX_COST_MODES, RFX_STATUSES, RFX_TYPES } from '../labels.js';

const money = z.number().nonnegative().max(1e14);
const qty = z.number().positive().max(1e9);
const isoDate = z.iso.date();

/** One cost element per unit of the item; the elements add up to the unit price. */
export const costLineInput = z.object({
  category: z
    .enum(COST_CATEGORIES)
    .describe(
      'material 재료비, process 가공비, overhead 경비·관리비, logistics 물류·포장비, profit 이윤, other 기타',
    ),
  name: z.string().trim().min(1).max(200).describe('항목 (예: SPCC 코일, 프레스 가공)'),
  spec: z.string().trim().max(200).optional(),
  qty: z.number().nonnegative().max(1e9).optional().describe('단위당 투입량'),
  unit: z.string().trim().max(20).optional(),
  unitCost: money.optional(),
  amount: money.describe('단위당 금액'),
});
export type CostLineInput = z.infer<typeof costLineInput>;
export const costBreakdownInput = z.object({ lines: z.array(costLineInput).min(1).max(60) });

export const rfxLineInput = z
  .object({
    itemId: z.uuid().optional(),
    itemCode: z.string().trim().min(1).max(60).optional().describe('품목코드 (ID 대신 사용 가능)'),
    qty: qty.describe('요청 수량'),
    uom: z.string().trim().max(10).optional().describe('생략하면 품목 기본 단위'),
    needBy: isoDate.optional().describe('납기 희망일 (YYYY-MM-DD)'),
    targetPrice: money.optional().describe('내부 목표 단가 (협력사에게 보이지 않음)'),
    note: z.string().trim().max(1000).optional().describe('협력사에게 보이는 라인 메모 (사양 등)'),
  })
  .refine((l) => !!l.itemId !== !!l.itemCode, '품목은 itemId 또는 itemCode 중 하나로 지정하세요');
export type RfxLineInput = z.infer<typeof rfxLineInput>;

export const rfxFromBomInput = z.object({
  bomId: z.uuid().optional().describe('BOM ID'),
  itemCode: z.string().trim().max(60).optional().describe('모품목 코드 (확정 BOM 사용)'),
  qty: qty.describe('생산 수량: 구매 자재 총소요량을 이 수량 기준으로 계산'),
  componentCodes: z.array(z.string().trim().max(60)).max(500).optional().describe('일부 자재만 요청할 때'),
});

export const rfxCreateInput = z
  .object({
    rfxType: z.enum(RFX_TYPES).default('rfq').describe('rfi 정보요청, rfq 견적요청, rfp 제안요청'),
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(5000).optional().describe('협력사에게 보이는 요청 내용'),
    dueAt: z.iso.datetime({ offset: true }).describe('견적 마감 일시 (ISO 8601, 시간대 포함)'),
    currency: z.string().length(3).default('KRW'),
    paymentTerms: z.string().trim().max(200).optional(),
    deliveryTerms: z.string().trim().max(200).optional().describe('인도 조건 (예: 당사 공장 도착도)'),
    sealed: z.boolean().optional().describe('밀봉 견적 여부 (RFQ/RFP 기본 true)'),
    costBreakdown: z
      .enum(RFX_COST_MODES)
      .default('none')
      .describe('협력사 원가 내역 제출: none 받지 않음, optional 선택, required 필수'),
    lines: z.array(rfxLineInput).max(300).default([]),
    fromBom: rfxFromBomInput.optional().describe('BOM의 구매 자재로 라인을 만들 때'),
    supplierIds: z.array(z.uuid()).max(100).default([]),
    supplierCodes: z.array(z.string().trim().max(60)).max(100).default([]),
    inviteAvl: z.boolean().default(false).describe('라인 품목의 AVL 사용가능 협력사를 자동 초대'),
  })
  .refine((v) => v.lines.length > 0 || !!v.fromBom, '라인(lines) 또는 fromBom이 필요합니다');
export type RfxCreateInput = z.infer<typeof rfxCreateInput>;

export const rfxUpdateInput = z.object({
  rfxId: z.uuid(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  dueAt: z.iso.datetime({ offset: true }).optional(),
  paymentTerms: z.string().trim().max(200).nullable().optional(),
  deliveryTerms: z.string().trim().max(200).nullable().optional(),
  costBreakdown: z.enum(RFX_COST_MODES).optional(),
  lines: z.array(rfxLineInput).min(1).max(300).optional().describe('주면 라인 전체를 교체'),
  addSupplierIds: z.array(z.uuid()).max(100).default([]),
  addSupplierCodes: z.array(z.string().trim().max(60)).max(100).default([]),
  removeSupplierIds: z.array(z.uuid()).max(100).default([]),
});
export type RfxUpdateInput = z.infer<typeof rfxUpdateInput>;

export const rfxRefInput = z.object({ rfxId: z.uuid().describe('RFx ID') });

export const rfxCompareInput = rfxRefInput.extend({
  lineId: z
    .uuid()
    .optional()
    .describe('주면 이 라인의 협력사별 원가 내역을 적정 원가와 항목별로 비교 (비교 결과의 lineId)'),
});

export const rfxListInput = z.object({
  query: z.string().trim().max(200).optional().describe('번호, 제목, 품목 검색어'),
  status: z.array(z.enum(RFX_STATUSES)).optional(),
  mine: z.boolean().default(false).describe('내가 담당인 RFx만'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});
export type RfxListInput = z.infer<typeof rfxListInput>;

export const rfxExtendInput = z.object({
  rfxId: z.uuid(),
  dueAt: z.iso.datetime({ offset: true }),
  reason: z.string().trim().min(2).max(500),
});

export const rfxNewRoundInput = z.object({
  rfxId: z.uuid(),
  supplierIds: z.array(z.uuid()).min(1).max(100).describe('다음 차수에 참여할 협력사'),
  dueAt: z.iso.datetime({ offset: true }),
  message: z.string().trim().min(2).max(2000).describe('협력사에게 보낼 재견적 요청 사항'),
});

export const rfxAnswerInput = z.object({
  rfxId: z.uuid(),
  questionId: z.uuid().optional().describe('답할 질문 ID (생략하면 전체 공지)'),
  body: z.string().trim().min(1).max(5000),
  public: z.boolean().default(true).describe('true면 초대된 모든 협력사에게 공개 (질문한 회사명은 숨김)'),
});

export const rfxAwardProposalInput = z.object({
  rfxId: z.uuid(),
  awards: z
    .array(
      z.object({
        lineId: z.uuid(),
        supplierId: z.uuid(),
        qty: qty.optional().describe('생략하면 라인 전체 수량'),
      }),
    )
    .min(1)
    .max(600),
  reason: z.string().trim().min(2).max(2000).describe('낙찰 사유 (결재 문서에 기록)'),
});
export type RfxAwardProposalInput = z.infer<typeof rfxAwardProposalInput>;

export const rfxCancelInput = z.object({ rfxId: z.uuid(), reason: z.string().trim().min(2).max(500) });

// ---------------------------------------------------------------------------- portal side

export const portalQuoteInput = z.object({
  validUntil: isoDate.optional(),
  paymentTerms: z.string().trim().max(200).optional(),
  note: z.string().trim().max(5000).optional(),
  lines: z
    .array(
      // Price-or-no-bid is checked by the service: an RFI may be answered without prices.
      z.object({
        lineId: z.uuid(),
        noBid: z.boolean().default(false),
        unitPrice: money.optional(),
        leadTimeDays: z.number().int().min(0).max(3650).optional(),
        moq: qty.optional(),
        toolingCost: money.optional(),
        remark: z.string().trim().max(1000).optional(),
        costBreakdown: costBreakdownInput.optional().describe('단가의 원가 내역'),
      }),
    )
    .min(1)
    .max(300),
});
export type PortalQuoteInput = z.infer<typeof portalQuoteInput>;

export const portalQuestionInput = z.object({ body: z.string().trim().min(2).max(5000) });
export const portalDeclineInput = z.object({ reason: z.string().trim().min(2).max(500) });

// ---------------------------------------------------------------------------- approvals

export const approvalListInput = z.object({
  box: z
    .enum(['inbox', 'requested', 'all'])
    .default('inbox')
    .describe('inbox 내가 결재할 문서, requested 내가 올린 문서, all 전체'),
  status: z.array(z.enum(['pending', 'approved', 'rejected', 'withdrawn'])).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});
export type ApprovalListInput = z.infer<typeof approvalListInput>;

export const approvalDecideInput = z.object({
  requestId: z.uuid(),
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(2000).optional(),
});
export type ApprovalDecideInput = z.infer<typeof approvalDecideInput>;

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD 형식으로 입력하세요');

export const delegationListInput = z.object({
  /** Prefills the form in the view; nothing is saved until the user registers it. */
  draft: z
    .object({
      delegate: z.string().trim().max(200).optional().describe('대결자 이름 또는 이메일'),
      startsOn: isoDay.optional().describe('시작일 (YYYY-MM-DD, 한국 시간)'),
      endsOn: isoDay.optional().describe('종료일 (YYYY-MM-DD, 포함)'),
      reason: z.string().trim().max(500).optional().describe('사유 (예: 휴가, 출장)'),
    })
    .optional(),
});
export type DelegationListInput = z.infer<typeof delegationListInput>;

export const delegationCreateInput = z.object({
  /** Console only: delegate on behalf of another approver. Defaults to the caller. */
  delegatorId: z.uuid().optional(),
  delegateId: z.uuid(),
  startsOn: isoDay,
  endsOn: isoDay,
  subjectTypes: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  reason: z.string().trim().min(2).max(500),
});
export type DelegationCreateInput = z.infer<typeof delegationCreateInput>;

export const delegationRevokeInput = z.object({ delegationId: z.uuid() });

export const delegationCandidatesInput = z.object({ q: z.string().trim().max(100).default('') });

export const delegationAdminListInput = z.object({
  status: z.enum(['scheduled', 'active', 'ended', 'revoked']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type DelegationAdminListInput = z.infer<typeof delegationAdminListInput>;
