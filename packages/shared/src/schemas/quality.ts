import { z } from 'zod';
import { t } from '../i18n/index.js';
import {
  CAR_SEVERITIES,
  INSPECTION_AQLS,
  INSPECTION_LOT_STATUSES,
  INSPECTION_MODES,
  NCR_DEFECT_TYPES,
  NCR_DISPOSITIONS,
  NCR_SOURCES,
  NCR_STATUSES,
  PPAP_REASONS,
  PPAP_STATUSES,
} from '../labels.js';

const isoDate = z.iso.date().describe('YYYY-MM-DD');
const reason = z.string().trim().min(2).max(1000);
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const page = {
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
};
const supplierRef = z.string().trim().min(1).max(60).describe('협력사 id(uuid) 또는 코드');
const itemRef = z.string().trim().min(1).max(60).describe('품목 id(uuid) 또는 코드');
const count = z.number().min(0).max(1e12);
const aql = z
  .number()
  .refine((v) => INSPECTION_AQLS.some((a) => Math.abs(a - v) < 1e-9), {
    error: () => t`AQL은 ${INSPECTION_AQLS.join(', ')} 중 하나입니다.`,
  })
  .describe(`AQL (%): ${INSPECTION_AQLS.join(', ')}`);

// ================================================================ inspection

const characteristic = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,30}$/)
    .optional()
    .describe('항목 키 (생략하면 C1, C2…)'),
  name: z.string().trim().min(1).max(100).describe('검사 항목 (예: 전장, 외경, 외관 버)'),
  kind: z.enum(['measure', 'attribute']).describe('measure=측정값(규격 상하한), attribute=합/불'),
  nominal: z.number().nullable().optional(),
  lsl: z.number().nullable().optional().describe('하한 규격'),
  usl: z.number().nullable().optional().describe('상한 규격'),
  unit: text(20),
  critical: z.boolean().optional().describe('치명 특성: 불량 1개라도 나오면 로트 불합격'),
  method: text(200).describe('측정 방법·기구'),
});
export type InspectionCharacteristicInput = z.infer<typeof characteristic>;

export const inspectionPlanListInput = z.object({
  item: itemRef.optional(),
  supplier: supplierRef.optional(),
  q: z.string().trim().max(100).optional().describe('품목 코드·이름'),
  ...page,
});
export type InspectionPlanListInput = z.infer<typeof inspectionPlanListInput>;

export const inspectionPlanGetInput = z.object({
  item: itemRef,
  supplier: supplierRef.optional().describe('지정하면 이 협력사에 적용되는 기준 (전용 기준 우선)'),
  lotSize: z
    .number()
    .int()
    .min(1)
    .max(1e9)
    .optional()
    .describe('로트 크기(입고 수량). 주면 샘플 수와 합격·불합격 판정 개수를 계산'),
  aql: aql.optional().describe('lotSize와 함께: 등록된 기준 대신 이 AQL로 계산해 봅니다'),
});

export const inspectionPlanSaveInput = z
  .object({
    item: itemRef,
    supplier: supplierRef.optional().describe('이 협력사 전용 기준 (생략하면 품목 공통 기준)'),
    mode: z.enum(INSPECTION_MODES),
    aql: aql.optional(),
    sampleSize: z.number().int().min(1).max(100000).optional().describe('fixed: 샘플 수'),
    acceptNo: z.number().int().min(0).max(1000).optional().describe('fixed: 합격 판정 개수 (Ac)'),
    characteristics: z.array(characteristic).max(50).optional(),
    note: text(1000),
    active: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'aql' && v.aql === undefined)
      ctx.addIssue({ code: 'custom', path: ['aql'], message: t`AQL 샘플링에는 aql이 필요합니다.` });
    if (v.mode === 'fixed' && (v.sampleSize === undefined || v.acceptNo === undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['sampleSize'],
        message: t`고정 샘플에는 sampleSize와 acceptNo가 필요합니다.`,
      });
    for (const [i, c] of (v.characteristics ?? []).entries()) {
      if (c.lsl != null && c.usl != null && c.lsl > c.usl)
        ctx.addIssue({
          code: 'custom',
          path: ['characteristics', i],
          message: t`${c.name}: 하한이 상한보다 큽니다.`,
        });
      if (c.kind === 'measure' && c.lsl == null && c.usl == null)
        ctx.addIssue({
          code: 'custom',
          path: ['characteristics', i],
          message: t`${c.name}: 측정 항목에는 상한이나 하한이 필요합니다.`,
        });
    }
  });
export type InspectionPlanSaveInput = z.infer<typeof inspectionPlanSaveInput>;

export const inspectionListInput = z.object({
  statuses: z.array(z.enum(INSPECTION_LOT_STATUSES)).optional(),
  q: z.string().trim().max(100).optional().describe('로트번호·LOT·협력사명/코드·품목 코드/이름 검색'),
  supplier: supplierRef.optional(),
  item: itemRef.optional(),
  poId: z.uuid().optional(),
  from: isoDate.optional().describe('입고일 시작'),
  to: isoDate.optional().describe('입고일 끝'),
  ...page,
});
export type InspectionListInput = z.infer<typeof inspectionListInput>;
export const inspectionRefInput = z.object({
  lotId: z.string().trim().min(1).max(60).describe('검사 로트 id(uuid) 또는 로트번호(IL-2026-00001)'),
});

export const inspectionRecordInput = z.object({
  lotId: z.uuid(),
  results: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(30),
        inspected: z.number().int().min(0).max(1e9),
        defects: z.number().int().min(0).max(1e9),
        values: z.array(z.number()).max(500).optional(),
        note: text(500),
      }),
    )
    .max(50),
  note: text(2000),
});
export type InspectionRecordInput = z.infer<typeof inspectionRecordInput>;

// ================================================================ NCR

export const ncrListInput = z.object({
  statuses: z.array(z.enum(NCR_STATUSES)).optional(),
  open: z.boolean().optional().describe('종결·취소되지 않은 것만'),
  source: z
    .union([z.enum(NCR_SOURCES), z.array(z.enum(NCR_SOURCES))])
    .optional()
    .describe('출처 (하나 또는 여러 개)'),
  supplier: supplierRef.optional(),
  item: itemRef.optional(),
  ...page,
});
export type NcrListInput = z.infer<typeof ncrListInput>;
export const ncrRefInput = z.object({ ncrId: z.uuid() });

const claim = {
  claimAmount: z.number().min(0).max(1e13).nullable().optional().describe('협력사 귀책 비용 청구액'),
  claimCurrency: z.string().length(3).optional(),
  claimNote: text(1000).describe('청구 내역 (선별 공수, 라인 정지 등)'),
};

export const ncrCreateInput = z.object({
  supplier: supplierRef,
  item: itemRef.optional(),
  poId: z.uuid().optional(),
  source: z.enum(['process', 'customer', 'other']).describe('수입검사 불합격은 자동으로 만들어집니다'),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(5).max(8000),
  defectType: z.enum(NCR_DEFECT_TYPES).default('other'),
  severity: z.enum(CAR_SEVERITIES).default('major'),
  lotNo: text(100),
  affectedQty: count.optional(),
  defectQty: count.optional(),
  ...claim,
});
export type NcrCreateInput = z.infer<typeof ncrCreateInput>;

export const ncrUpdateInput = z.object({
  ncrId: z.uuid(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(5).max(8000).optional(),
  defectType: z.enum(NCR_DEFECT_TYPES).optional(),
  severity: z.enum(CAR_SEVERITIES).optional(),
  lotNo: text(100),
  affectedQty: count.nullable().optional(),
  defectQty: count.nullable().optional(),
  ...claim,
});
export type NcrUpdateInput = z.infer<typeof ncrUpdateInput>;

export const ncrDispositionInput = z.object({
  ncrId: z.uuid(),
  disposition: z.enum(NCR_DISPOSITIONS),
  rejectedQty: count.optional().describe('선별: 선별에서 나온 불량 수량 (반품)'),
  note: reason.describe('처분 근거'),
});
export type NcrDispositionInput = z.infer<typeof ncrDispositionInput>;

export const ncrIssueInput = z.object({
  ncrId: z.uuid(),
  request8d: z.boolean().default(true).describe('8D 시정조치 회신 요구 (시정조치 요구서 발행)'),
  responseDueDate: isoDate.optional().describe('8D 회신 기한 (기본 7일)'),
  message: text(2000),
});
export type NcrIssueInput = z.infer<typeof ncrIssueInput>;
export const ncrCloseInput = z.object({ ncrId: z.uuid(), comment: reason });
export const ncrCancelInput = z.object({ ncrId: z.uuid(), reason });
export const ncrAttachmentAddInput = z.object({
  ncrId: z.uuid(),
  fileName: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(4).max(14_000_000),
});
export const ncrAttachmentOpenInput = z.object({ ncrId: z.uuid(), fileId: z.uuid() });

// ================================================================ PPAP

const elementList = z
  .array(z.number().int().min(1).max(18))
  .min(1)
  .max(18)
  .describe('제출 요소 번호 1–18 (생략하면 수준별 기본)');

export const ppapListInput = z.object({
  statuses: z.array(z.enum(PPAP_STATUSES)).optional(),
  open: z.boolean().optional().describe('요청·검토 중인 것만'),
  supplier: supplierRef.optional(),
  item: itemRef.optional(),
  ...page,
});
export type PpapListInput = z.infer<typeof ppapListInput>;
export const ppapRefInput = z.object({ ppapId: z.uuid() });

export const ppapCreateInput = z.object({
  supplier: supplierRef,
  item: itemRef,
  level: z.number().int().min(1).max(5).default(3),
  reason: z.enum(PPAP_REASONS),
  elements: elementList.optional(),
  dueDate: isoDate.optional().describe('제출 기한 (기본 21일)'),
  drawingRevision: text(30).describe('도면 리비전'),
  requestNote: text(4000).describe('협력사에 전할 요구사항'),
});
export type PpapCreateInput = z.infer<typeof ppapCreateInput>;

export const ppapUpdateInput = z.object({
  ppapId: z.uuid(),
  level: z.number().int().min(1).max(5).optional(),
  elements: elementList.optional(),
  dueDate: isoDate.optional(),
  drawingRevision: text(30),
  requestNote: text(4000),
});
export type PpapUpdateInput = z.infer<typeof ppapUpdateInput>;

export const ppapRequestInput = z.object({ ppapId: z.uuid(), dueDate: isoDate.optional() });
export const ppapReviewInput = z.object({
  ppapId: z.uuid(),
  decision: z.enum(['approved', 'interim', 'rejected']),
  elements: z
    .array(
      z.object({
        element: z.number().int().min(1).max(18),
        status: z.enum(['accepted', 'rejected']),
        comment: text(1000),
      }),
    )
    .max(18),
  comment: text(4000),
  interimUntil: isoDate.optional().describe('임시 승인 만료일'),
  dueDate: isoDate.optional().describe('보완 제출 기한 (반려 시)'),
});
export type PpapReviewInput = z.infer<typeof ppapReviewInput>;
export const ppapCancelInput = z.object({ ppapId: z.uuid(), reason });
export const ppapFileOpenInput = z.object({ ppapId: z.uuid(), fileId: z.uuid() });

// ================================================================ portal

export const portalNcrAckInput = z
  .object({
    comment: z.string().trim().max(2000).optional(),
    disputed: z.boolean().default(false),
  })
  .refine((v) => !v.disputed || (v.comment?.length ?? 0) >= 5, {
    message: '이의가 있으면 사유를 5자 이상 적어 주세요.',
    path: ['comment'],
  });
export const portalPpapElementInput = z.object({ note: z.string().trim().max(2000).nullable() });
export const portalPpapSubmitInput = z.object({ note: z.string().trim().max(2000).optional() });
