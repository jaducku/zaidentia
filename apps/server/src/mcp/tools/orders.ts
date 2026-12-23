import {
  asnListInput,
  asnRefInput,
  poCancelInput,
  poChangeDecideInput,
  poChangeProposeInput,
  poCloseInput,
  poCreateInput,
  poDeliveryInput,
  poListInput,
  poReceiveInput,
  poRefInput,
  poSubmitInput,
  poUpdateInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import type { AsnView, PoDetail } from '../../modules/procurement/po.service.js';
import { signFileLink } from '../../platform/signed-link.js';
import { defineTool } from '../types.js';

const VIEW = 'orders';
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const DRAFT = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const OUTWARD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const n = (v: number) => v.toLocaleString(intlLocale(), { maximumFractionDigits: 4 });

function poText(prefix: string, d: PoDetail) {
  const lines = d.lines
    .filter((l) => l.status === 'open')
    .map(
      (l) =>
        t`  ${l.lineNo}. ${l.item.code} ${l.item.name} ${n(l.qty)} ${l.uom} × ${n(l.unitPrice)} = ${n(l.amount)} · 납기 ${l.needDate}${
          l.promisedDate && l.promisedDate !== l.needDate ? t` (확약 ${l.promisedDate})` : ''
        } · ${l.stateLabel}${l.receivedQty ? ` ${n(l.receivedQty)}` : ''}${l.inTransitQty ? t` · 운송중 ${n(l.inTransitQty)}` : ''}${
          l.overdueDays ? t` · ${l.overdueDays}일 지연` : ''
        }`,
    );
  const open = d.changes.find((c) => c.status === 'open');
  const parts = [
    `${prefix}${d.code} ${d.supplier.name} — ${d.statusLabel}${d.revision ? t` · ${d.revision}차 변경` : ''} · ${n(d.totalAmount)} ${d.currency} · ${d.sourceLabel} · poId=${d.id}`,
    ...lines,
  ];
  if (d.lines.some((l) => l.status === 'cancelled'))
    parts.push(t`  (취소된 라인 ${d.lines.filter((l) => l.status === 'cancelled').length}개)`);
  if (open)
    parts.push(
      t`열린 ${open.initiatorLabel} ${open.kindLabel}: ${open.lines.join('; ')}${open.reason ? t` (사유: ${open.reason})` : ''} · changeId=${open.id}`,
    );
  if (d.asns.length)
    parts.push(
      t`출하 통지: ${d.asns.map((a) => `${a.code} ${a.statusLabel} ${a.shipDate}${a.eta ? `→${a.eta}` : ''}`).join(', ')}`,
    );
  if (d.receipts.length)
    parts.push(
      t`입고: ${d.receipts
        .map(
          (r) =>
            `${r.code} ${r.receivedOn} (${r.lines.map((l) => t`${l.lineNo}: 합격 ${n(l.acceptedQty)}${l.rejectedQty ? t`/불합격 ${n(l.rejectedQty)}` : ''}`).join(', ')})`,
        )
        .join('; ')}`,
    );
  for (const w of d.warnings) parts.push(t`주의: ${w}`);
  const buttons = [
    d.can.submit && t`[발행]`,
    d.can.decide && t`[제안 수락/거절]`,
    d.can.receive && t`[입고]`,
    d.can.close && t`[잔량 마감]`,
    d.can.cancel && t`[취소]`,
  ].filter(Boolean);
  if (buttons.length) parts.push(t`${buttons.join(' ')}은(는) 사용자가 화면에서 누릅니다.`);
  return parts.join('\n');
}

function asnText(a: AsnView) {
  return t`${a.code} (${a.poCode}) ${a.supplier.name} — ${a.statusLabel} · 출하 ${a.shipDate}${a.eta ? t` · 도착 예정 ${a.eta}` : ''}${
    a.carrier ? ` · ${a.carrier}` : ''
  }${a.trackingNo ? ` ${a.trackingNo}` : ''} · ${a.lines.map((l) => `${l.lineNo}: ${l.item} ${n(l.qty)} ${l.uom}${l.lotNo ? ` LOT ${l.lotNo}` : ''}`).join(', ')} · asnId=${a.id}`;
}

const poData = (po: PoDetail) => ({ kind: 'po' as const, po });

export const orderTools = [
  defineTool({
    name: 'po_list',
    title: '발주 목록',
    description:
      '발주(PO)를 보여줍니다. awaitingAck=true면 협력사 확인·제안 대기, overdue=true면 납기 지연 라인이 있는 발주만. q로 발주번호·협력사·품목 검색.',
    permission: 'po:read',
    input: poListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.orders.list(input, actor);
      return {
        text: page.items.length
          ? t`발주 ${page.total}건:\n${page.items
              .map(
                (p) =>
                  t`  ${p.code} ${p.supplier.name} — ${p.statusLabel} · ${n(p.totalAmount)} ${p.currency} · 라인 ${p.lineCount} · 입고 ${p.progress}%${
                    p.nextDue ? t` · 다음 납기 ${p.nextDue}` : ''
                  }${p.overdueLines ? t` · 지연 ${p.overdueLines}라인` : ''}${
                    p.openChange
                      ? ` · ${p.openChange.initiator === 'supplier' ? t`협력사 제안 대기` : t`변경 요청 응답 대기`}`
                      : ''
                  } · poId=${p.id}`,
              )
              .join('\n')}`
          : t`조건에 맞는 발주가 없습니다.`,
        data: { kind: 'po_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'po_get',
    title: '발주 보기',
    description: '발주의 라인별 납기·확약일·입고 현황, 변경 이력, 출하 통지, 입고 기록을 보여줍니다.',
    permission: 'po:read',
    input: poRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ poId }, { services, actor }) => {
      const po = await services.orders.get(poId, actor);
      return { text: poText('', po), data: poData(po) };
    },
  }),

  defineTool({
    name: 'po_delivery',
    title: '납기 일정',
    description:
      '진행 중인 발주의 미입고 라인을 납기순으로 보여줍니다 ("이번 주 입고 예정", "납기 지난 것"). from/to로 기간, overdueOnly로 지연만.',
    permission: 'po:read',
    input: poDeliveryInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.orders.delivery(input, actor);
      return {
        text: page.items.length
          ? t`미입고 라인 ${page.total}개 (지연 ${page.overdue}개):\n${page.items
              .map(
                (r) =>
                  t`  ${r.dueDate} ${r.poCode}-${r.lineNo} ${r.supplier.name} · ${r.item.code} ${r.item.name} 잔량 ${n(r.remainingQty)} ${r.uom}${
                    r.inTransitQty ? t` (운송중 ${n(r.inTransitQty)})` : ''
                  }${r.overdueDays ? t` · ${r.overdueDays}일 지연` : ''}${r.confirmed ? '' : t` · 미확인`}`,
              )
              .join('\n')}`
          : t`해당하는 미입고 라인이 없습니다.`,
        data: { kind: 'po_delivery', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'po_create',
    title: '발주 작성',
    description:
      '발주 초안을 만듭니다. (1) 낙찰된 RFx에서: fromRfxId (+ 협력사가 여럿이면 supplier), 남은 낙찰 수량을 낙찰 단가로. (2) 낙찰된 역경매에서: fromAuctionId. (3) 직접: supplier + lines(item, qty, needDate, unitPrice 생략 시 단가 마스터). 발행은 사용자가 화면에서 합니다.',
    permission: 'po:write',
    input: poCreateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.create(input, actor);
      return { text: poText(t`발주 초안을 만들었습니다: `, po), data: poData(po) };
    },
  }),

  defineTool({
    name: 'po_update',
    title: '발주 수정',
    description:
      '작성중인 발주의 조건과 라인을 고칩니다 (addLines, updateLines, removeLines). 발행 후에는 po_change_request를 씁니다.',
    permission: 'po:write',
    input: poUpdateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.update(input, actor);
      return { text: poText(t`수정했습니다: `, po), data: poData(po) };
    },
  }),

  defineTool({
    name: 'po_submit',
    title: '발주 발행',
    description:
      '작성중인 발주를 발행합니다. 낙찰 조건 그대로인 발주는 바로 협력사에 보내고, 나머지는 결재를 올립니다. 화면에서 실행합니다.',
    permission: 'po:write',
    input: poSubmitInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.submit(input, actor);
      return {
        text: poText(po.status === 'approving' ? t`결재를 올렸습니다: ` : t`협력사에 발행했습니다: `, po),
        data: poData(po),
      };
    },
  }),

  defineTool({
    name: 'po_cancel',
    title: '발주 취소',
    description: '출하·입고 전인 발주를 취소하고 협력사에 알립니다. 화면에서 실행합니다.',
    permission: 'po:write',
    input: poCancelInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.cancel(input, actor);
      return { text: poText(t`취소했습니다: `, po), data: poData(po) };
    },
  }),

  defineTool({
    name: 'po_close',
    title: '발주 잔량 마감',
    description: '남은 수량을 더 받지 않고 발주를 완료 처리합니다. 화면에서 실행합니다.',
    permission: 'po:write',
    input: poCloseInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.close(input, actor);
      return { text: poText(t`완료 처리했습니다: `, po), data: poData(po) };
    },
  }),

  defineTool({
    name: 'po_change_request',
    title: '발주 변경 요청',
    description:
      '발행한 발주를 바꿉니다: update(lineNo, qty/unitPrice/needDate), split(lineNo, parts[{qty, date}]로 분할 납품), cancel(lineNo), add(item, qty, needDate). 협력사 확인 전이면 바로 반영되고, 확인 후에는 협력사 수락이 필요합니다. 협력사에 메일이 갑니다.',
    permission: 'po:write',
    input: poChangeProposeInput,
    annotations: OUTWARD,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.proposeChange(input, actor);
      return {
        text: poText(
          po.status === 'issued'
            ? t`변경을 반영하고 협력사에 다시 확인을 요청했습니다: `
            : t`협력사에 변경을 요청했습니다: `,
          po,
        ),
        data: poData(po),
      };
    },
  }),

  defineTool({
    name: 'po_change_decide',
    title: '협력사 제안 수락/거절',
    description: '협력사의 납기 확인 조건 제안이나 변경 요청을 수락하거나 거절합니다. 화면에서 실행합니다.',
    permission: 'po:write',
    input: poChangeDecideInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.decideChange(input, actor);
      return {
        text: poText(input.decision === 'accepted' ? t`수락했습니다: ` : t`거절했습니다: `, po),
        data: poData(po),
      };
    },
  }),

  defineTool({
    name: 'po_receive',
    title: '입고 처리',
    description:
      '출하 통지(asnId) 또는 발주 라인 기준으로 입고 수량(합격/불합격)을 기록합니다. 화면에서 실행합니다.',
    permission: 'po:write',
    input: poReceiveInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const po = await services.orders.receive(input, actor);
      return { text: poText(t`입고했습니다: `, po), data: poData(po) };
    },
  }),

  defineTool({
    name: 'asn_list',
    title: '출하 통지 목록',
    description: '협력사가 등록한 출하 통지(ASN)를 보여줍니다. statuses=["shipped"]면 입고 대기(운송중)만.',
    permission: 'po:read',
    input: asnListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.orders.listAsns(input, actor);
      return {
        text: page.items.length
          ? t`출하 통지 ${page.total}건:\n${page.items.map((a) => `  ${asnText(a)}`).join('\n')}`
          : t`출하 통지가 없습니다.`,
        data: { kind: 'asn_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'asn_get',
    title: '출하 통지 보기',
    description: '출하 통지의 라인·LOT·운송 정보와 포장 명세서를 보여줍니다 (화면 전용).',
    permission: 'po:read',
    input: asnRefInput,
    annotations: READ,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async ({ asnId }, { services, actor }) => {
      const asn = await services.orders.getAsn(asnId, actor);
      return { text: asnText(asn), data: { kind: 'asn', asn } };
    },
  }),

  defineTool({
    name: 'asn_packing_open',
    title: '포장 명세서 열기',
    description: '출하 통지에 첨부된 포장 명세서의 다운로드 링크(5분 유효)를 만듭니다 (화면 전용).',
    permission: 'po:read',
    input: asnRefInput,
    annotations: READ,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async ({ asnId }, { services, actor }) => {
      const file = await services.orders.packingFile(asnId, actor);
      const url = signFileLink(services.options.fileLinkKey, services.options.publicUrl, file.id);
      return {
        text: t`${file.originalName} 링크 (5분간 유효): ${url}`,
        data: { kind: 'asn_packing_link', asnId, url, fileName: file.originalName },
      };
    },
  }),
];
