import { z } from 'zod';
import { t } from '../i18n/index.js';
import { PO_STATUSES } from '../labels.js';

const isoDate = z.iso.date().describe('YYYY-MM-DD');
const reason = z.string().trim().min(2).max(1000);
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const quantity = z.number().positive().max(1e12);
const price = z.number().min(0).max(1e13);
const page = {
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
};
const supplierRef = z.string().trim().min(1).max(60).describe('협력사 id(uuid) 또는 코드');
const itemRef = z.string().trim().min(1).max(60).describe('품목 id(uuid) 또는 코드');
const lineNo = z.number().int().min(1).max(9999);

export const poListInput = z.object({
  statuses: z.array(z.enum(PO_STATUSES)).optional(),
  supplier: supplierRef.optional(),
  q: z.string().trim().max(100).optional().describe('발주번호·협력사·품목'),
  awaitingAck: z.boolean().optional().describe('협력사 확인 대기 중이거나 협력사 제안이 열려 있는 발주'),
  overdue: z.boolean().optional().describe('납기가 지났는데 입고가 끝나지 않은 라인이 있는 발주'),
  mine: z.boolean().optional().describe('내가 담당인 발주만'),
  ...page,
});
export type PoListInput = z.infer<typeof poListInput>;

export const poRefInput = z.object({ poId: z.uuid() });

const newLine = z.object({
  item: itemRef,
  qty: quantity,
  unitPrice: price.optional().describe('생략하면 단가 마스터의 현재 단가'),
  needDate: isoDate.describe('납기 요청일'),
  note: text(500),
});
export type PoNewLine = z.infer<typeof newLine>;

export const poCreateInput = z
  .object({
    supplier: supplierRef.optional(),
    fromRfxId: z.uuid().optional().describe('낙찰된 RFx에서 발주 (협력사가 여럿이면 supplier 지정)'),
    fromAuctionId: z.uuid().optional().describe('낙찰된 역경매에서 발주'),
    needDate: isoDate.optional().describe('낙찰에서 발주할 때 라인 납기의 기본값'),
    currency: z.string().trim().length(3).optional(),
    lines: z.array(newLine).max(200).optional(),
    paymentTerms: text(200),
    deliveryTerms: text(200),
    shipTo: text(300),
    note: text(2000).describe('협력사에 보이는 비고'),
  })
  .superRefine((v, ctx) => {
    const sources = [v.fromRfxId, v.fromAuctionId, v.lines?.length ? 1 : undefined].filter(Boolean).length;
    if (sources !== 1)
      ctx.addIssue({ code: 'custom', message: t`lines, fromRfxId, fromAuctionId 중 하나만 주세요` });
    if (v.lines?.length && !v.supplier)
      ctx.addIssue({ code: 'custom', path: ['supplier'], message: t`협력사를 지정하세요` });
  });
export type PoCreateInput = z.infer<typeof poCreateInput>;

export const poUpdateInput = z.object({
  poId: z.uuid(),
  paymentTerms: text(200),
  deliveryTerms: text(200),
  shipTo: text(300),
  note: text(2000),
  addLines: z.array(newLine).max(200).optional(),
  updateLines: z
    .array(
      z.object({
        lineNo,
        qty: quantity.optional(),
        unitPrice: price.optional(),
        needDate: isoDate.optional(),
        note: text(500),
      }),
    )
    .max(200)
    .optional(),
  removeLines: z.array(lineNo).max(200).optional(),
});
export type PoUpdateInput = z.infer<typeof poUpdateInput>;

export const poSubmitInput = z.object({ poId: z.uuid(), reason: reason.optional() });
export const poCancelInput = z.object({ poId: z.uuid(), reason });
export const poCloseInput = z.object({
  poId: z.uuid(),
  reason: reason.describe('잔량을 받지 않고 완료 처리하는 사유'),
});

const updateChange = z.object({
  op: z.literal('update'),
  lineNo,
  qty: quantity.optional(),
  unitPrice: price.optional(),
  needDate: isoDate.optional(),
  promisedDate: isoDate.optional(),
});
const splitChange = z.object({
  op: z.literal('split'),
  lineNo,
  parts: z
    .array(z.object({ qty: quantity, date: isoDate }))
    .min(2)
    .max(20),
});
const cancelChange = z.object({ op: z.literal('cancel'), lineNo });
const addChange = z.object({
  op: z.literal('add'),
  item: itemRef,
  qty: quantity,
  unitPrice: price.optional(),
  needDate: isoDate,
  note: text(500),
});

export const poChangeProposeInput = z.object({
  poId: z.uuid(),
  reason,
  changes: z
    .array(z.discriminatedUnion('op', [updateChange, splitChange, cancelChange, addChange]))
    .min(1)
    .max(100),
});
export type PoChangeProposeInput = z.infer<typeof poChangeProposeInput>;

export const poChangeDecideInput = z.object({
  changeId: z.uuid(),
  decision: z.enum(['accepted', 'rejected']),
  response: z.string().trim().max(2000).optional(),
});
export type PoChangeDecideInput = z.infer<typeof poChangeDecideInput>;

export const poDeliveryInput = z.object({
  from: isoDate.optional().describe('납기 시작 (생략하면 제한 없음)'),
  to: isoDate.optional().describe('납기 끝'),
  supplier: supplierRef.optional(),
  item: itemRef.optional(),
  overdueOnly: z.boolean().optional(),
  ...page,
});
export type PoDeliveryInput = z.infer<typeof poDeliveryInput>;

export const asnListInput = z.object({
  poId: z.uuid().optional(),
  supplier: supplierRef.optional(),
  statuses: z.array(z.enum(['shipped', 'received', 'cancelled'])).optional(),
  ...page,
});
export type AsnListInput = z.infer<typeof asnListInput>;
export const asnRefInput = z.object({ asnId: z.uuid() });

export const poReceiveInput = z.object({
  poId: z.uuid(),
  asnId: z.uuid().optional(),
  receivedOn: isoDate.optional().describe('입고일 (생략하면 오늘)'),
  note: text(1000),
  lines: z
    .array(
      z.object({
        lineNo,
        acceptedQty: z.number().min(0).max(1e12),
        rejectedQty: z.number().min(0).max(1e12).default(0),
        rejectReason: text(500),
        lotNo: text(100),
      }),
    )
    .min(1)
    .max(200),
});
export type PoReceiveInput = z.infer<typeof poReceiveInput>;

// ---------------------------------------------------------------- portal

export const portalPoConfirmInput = z.object({
  revision: z.number().int().min(0).describe('화면에 표시된 발주 차수'),
  lines: z
    .array(
      z.object({
        lineNo,
        promisedDate: isoDate,
        qty: quantity.optional(),
        unitPrice: price.optional(),
        split: z
          .array(z.object({ qty: quantity, date: isoDate }))
          .min(2)
          .max(20)
          .optional(),
      }),
    )
    .min(1)
    .max(200),
  note: z.string().trim().max(2000).optional(),
});
export type PortalPoConfirmInput = z.infer<typeof portalPoConfirmInput>;

export const portalPoChangeInput = z.object({
  revision: z.number().int().min(0),
  reason,
  changes: z
    .array(z.discriminatedUnion('op', [updateChange, splitChange, cancelChange]))
    .min(1)
    .max(100),
});
export type PortalPoChangeInput = z.infer<typeof portalPoChangeInput>;

export const portalPoChangeRespondInput = z.object({
  decision: z.enum(['accepted', 'rejected']),
  response: z.string().trim().max(2000).optional(),
});

export const portalAsnCreateInput = z.object({
  shipDate: isoDate,
  eta: isoDate.optional(),
  carrier: z.string().trim().max(100).optional(),
  trackingNo: z.string().trim().max(100).optional(),
  note: z.string().trim().max(1000).optional(),
  lines: z
    .array(z.object({ lineNo, qty: quantity, lotNo: z.string().trim().max(100).optional() }))
    .min(1)
    .max(200),
});
export type PortalAsnCreateInput = z.infer<typeof portalAsnCreateInput>;
