import {
  RFX_TYPES,
  rfxAnswerInput,
  rfxAwardProposalInput,
  rfxCancelInput,
  rfxCreateInput,
  rfxExtendInput,
  rfxListInput,
  rfxNewRoundInput,
  rfxRefInput,
  rfxUpdateInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import type { Comparison, RfxDetail } from '../../modules/sourcing/rfx.service.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const DRAFT = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
/** Reaches suppliers (mail, portal) — confirmed by a person in the view. */
const OUTWARD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;
const DECISION = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const won = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale());
const kst = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(intlLocale(), {
        timeZone: 'Asia/Seoul',
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '-';

function detailText(prefix: string, d: RfxDetail) {
  const head = t`${prefix}${d.code} [${d.typeLabel}] ${d.title} — ${d.statusLabel}${d.currentRound > 1 ? t` (${d.currentRound}차)` : ''}, 마감 ${kst(d.dueAt)} · rfxId=${d.id}`;
  const lines = d.lines.map(
    (l) =>
      `  ${l.lineNo} ${l.item.code} ${l.item.name} ${won(l.qty)} ${l.uom}${l.targetPrice ? t` (목표 ${won(l.targetPrice)})` : ''}`,
  );
  const sup = t`협력사 ${d.suppliers.length}곳: ${d.suppliers.map((s) => `${s.supplier.name}(${s.statusLabel})`).join(', ') || t`없음`}`;
  const next: string[] = [];
  if (d.status === 'draft') next.push(t`발송은 사용자가 화면에서 [발송]을 눌러야 합니다.`);
  if (d.sealedNow && d.status !== 'draft') next.push(t`밀봉 견적: 개찰 전에는 가격을 볼 수 없습니다.`);
  if (d.canOpen) next.push(t`지금 개찰할 수 있습니다 (화면의 [개찰], rfx:open 권한).`);
  if (d.unansweredQuestions) next.push(t`답변하지 않은 협력사 질문 ${d.unansweredQuestions}건이 있습니다.`);
  if (d.costBreakdown !== 'none') next.push(t`원가 내역: ${d.costBreakdownLabel}`);
  if (d.approval) next.push(t`낙찰 결재 ${d.approval.code}: ${d.approval.statusLabel}`);
  return [head, ...lines, sup, ...next].join('\n');
}

function detailOut(prefix: string, d: RfxDetail) {
  return { text: detailText(prefix, d), data: { kind: 'rfx', rfx: d } };
}

function compareText(c: Comparison) {
  const sup = new Map(c.suppliers.map((s) => [s.supplierId, s.name]));
  const rows = c.lines.map((l) => {
    const cells = l.cells
      .filter((x) => x.unitPrice !== null)
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
      .map(
        (x) =>
          `${sup.get(x.supplierId)} ${won(x.unitPrice)}${x.leadTimeDays !== null ? t`/${x.leadTimeDays}일` : ''}${x.moq ? `/MOQ ${won(x.moq)}` : ''}${x.toolingCost ? t`/일회성 ${won(x.toolingCost)}` : ''}${x.vsTargetPct !== null ? t` (목표대비 ${x.vsTargetPct > 0 ? '+' : ''}${x.vsTargetPct}%)` : ''}${x.vsShouldCostPct !== null ? t` (적정원가대비 ${x.vsShouldCostPct > 0 ? '+' : ''}${x.vsShouldCostPct}%)` : ''}${x.hasCostBreakdown ? t` [원가내역]` : ''}`,
      );
    const ref = [
      l.currentPrice ? t`현재 단가 ${won(l.currentPrice.unitPrice)}(${l.currentPrice.supplierName})` : '',
      l.shouldCost !== null ? t`적정 원가 ${won(l.shouldCost)}` : '',
    ].filter(Boolean);
    return `  ${l.lineNo} ${l.item.code} ${won(l.qty)}${l.uom} [lineId=${l.lineId}]${ref.length ? ` (${ref.join(', ')})` : ''}: ${cells.join(' | ') || t`응찰 없음`}`;
  });
  const r = c.recommendation;
  return [
    t`${c.rfx.code} 견적 비교 (${c.openedRounds.join(',')}차 개찰분, ${c.rfx.currency}). 총소유비용(TCO)=단가×max(수량,MOQ)+일회성 비용 기준 순위:`,
    ...rows,
    t`협력사별 합계: ${c.suppliers.map((s) => t`${s.name}[supplierId=${s.supplierId}] ${won(s.tco)} (${s.linesBid}/${c.lines.length}라인)`).join(', ')}`,
    t`라인별 최저 조합: ${won(r.perLineTotal)}${r.singleSupplier ? t` · 단일 협력사 최저: ${r.singleSupplier.name} ${won(r.singleSupplier.tco)}` : ''}`,
    t`낙찰은 사용자가 비교 화면에서 선택해 결재를 올려야 합니다.`,
  ].join('\n');
}

const suggestInput = z
  .object({
    itemIds: z.array(z.uuid()).max(300).default([]),
    itemCodes: z.array(z.string().trim().max(60)).max(300).default([]),
    rfxType: z.enum(RFX_TYPES).default('rfq'),
  })
  .refine((v) => v.itemIds.length + v.itemCodes.length > 0, '품목을 하나 이상 지정하세요');

export const rfxTools = [
  defineTool({
    name: 'rfx_list',
    title: 'RFx 목록',
    description:
      '견적 요청(RFI/RFQ/RFP) 목록을 조회합니다. 번호·제목·품목으로 검색하고 상태로 거를 수 있습니다.',
    permission: 'rfx:read',
    input: rfxListInput,
    annotations: READ,
    ui: { view: 'rfx' },
    handler: async (input, { services, actor }) => {
      const page = await services.rfx.list(input, actor);
      return {
        text:
          t`RFx ${page.total}건${page.total > page.items.length ? t` 중 ${page.items.length}건` : ''}:\n` +
          page.items
            .map(
              (r) =>
                t`  ${r.code} [${r.typeLabel}] ${r.title} — ${r.statusLabel}, 마감 ${kst(r.dueAt)}, 응답 ${r.respondedCount}/${r.supplierCount} · rfxId=${r.id}`,
            )
            .join('\n'),
        data: { kind: 'rfx_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'rfx_get',
    title: 'RFx 상세',
    description:
      'RFx의 라인, 초대 협력사와 응답 현황, 질의응답, 차수, 낙찰·결재 상태를 보여줍니다. 밀봉 견적은 개찰 전에는 금액이 보이지 않습니다.',
    permission: 'rfx:read',
    input: rfxRefInput,
    annotations: READ,
    ui: { view: 'rfx' },
    handler: async ({ rfxId }, { services, actor }) => detailOut('', await services.rfx.detail(rfxId, actor)),
  }),

  defineTool({
    name: 'rfx_suggest_suppliers',
    title: 'RFx 협력사 추천',
    description:
      '품목의 AVL(승인 협력사 목록)을 바탕으로 초대할 협력사를 추천합니다. usable=사용 가능한 AVL 등록, eligible=이 유형의 RFx에 초대할 수 있는 거래 상태(RFQ/RFP는 승인된 협력사만).',
    permission: 'rfx:read',
    input: suggestInput,
    annotations: READ,
    handler: async (input, { services, actor }) => {
      const { itemCount, suppliers: list } = await services.rfx.suggestSuppliers(input, actor);
      return {
        text: list.length
          ? t`추천 협력사 ${list.length}곳:\n${list
              .map(
                (s) =>
                  t`  ${s.code} ${s.name} — 품목 ${s.items}/${itemCount}${s.usable ? '' : t` (AVL 사용불가)`}${s.eligible ? '' : t` (초대 불가 상태)`} · supplierId=${s.id}`,
              )
              .join('\n')}`
          : t`이 품목들의 AVL에 등록된 협력사가 없습니다. 협력사를 직접 지정하세요.`,
        data: { kind: 'rfx_suppliers', suppliers: list },
      };
    },
  }),

  defineTool({
    name: 'rfx_create',
    title: 'RFx 작성',
    description:
      'RFI/RFQ/RFP를 작성중 상태로 만듭니다(아직 협력사에게 보내지 않음). 라인은 품목·수량으로 주거나 fromBom으로 BOM의 구매 자재 소요량에서 만들 수 있습니다. inviteAvl=true면 AVL 협력사를 자동 초대합니다. 마감 일시는 사용자의 시간대를 포함한 ISO 8601로 주세요. costBreakdown(none/optional/required)으로 협력사에게 원가 내역(재료비·가공비·경비·물류·이윤) 제출을 요청할 수 있습니다. 발송은 사용자가 화면에서 확인 후 합니다.',
    permission: 'rfx:write',
    input: rfxCreateInput,
    annotations: DRAFT,
    ui: { view: 'rfx' },
    handler: async (input, { services, actor }) =>
      detailOut(t`작성했습니다: `, await services.rfx.create(input, actor)),
  }),

  defineTool({
    name: 'rfx_update',
    title: 'RFx 수정 (작성중)',
    description: '작성중인 RFx의 제목·내용·마감·조건·라인(전체 교체)·초대 협력사를 고칩니다.',
    permission: 'rfx:write',
    input: rfxUpdateInput,
    annotations: DRAFT,
    ui: { view: 'rfx' },
    handler: async (input, { services, actor }) =>
      detailOut(t`수정했습니다: `, await services.rfx.update(input, actor)),
  }),

  defineTool({
    name: 'rfx_publish',
    title: 'RFx 발송',
    description:
      '작성중인 RFx를 초대 협력사에게 발송합니다(메일·포털). 화면에서 사용자가 확인 후 실행합니다.',
    permission: 'rfx:write',
    input: rfxRefInput,
    annotations: OUTWARD,
    ui: { view: 'rfx', visibility: ['app'] },
    handler: async ({ rfxId }, { services, actor }) =>
      detailOut(t`발송했습니다: `, await services.rfx.publish(rfxId, actor)),
  }),

  defineTool({
    name: 'rfx_answer',
    title: 'RFx 질문 답변·공지',
    description:
      '협력사 질문에 답하거나(questionId) 초대 협력사 전체에 공지합니다. public=true면 모든 초대 협력사에게 공개되며 질문한 회사는 밝혀지지 않습니다. 협력사에게 메일이 나가므로 보내기 전에 사용자에게 문구를 확인받으세요.',
    permission: 'rfx:write',
    input: rfxAnswerInput,
    annotations: OUTWARD,
    ui: { view: 'rfx' },
    handler: async (input, { services, actor }) =>
      detailOut(t`등록했습니다: `, await services.rfx.answer(input, actor)),
  }),

  defineTool({
    name: 'rfx_extend',
    title: 'RFx 마감 변경',
    description: '현재 차수의 견적 마감을 바꿉니다(개찰 전까지). 초대 협력사에게 변경 메일이 나갑니다.',
    permission: 'rfx:write',
    input: rfxExtendInput,
    annotations: OUTWARD,
    ui: { view: 'rfx' },
    handler: async (input, { services, actor }) =>
      detailOut(t`마감을 변경했습니다: `, await services.rfx.extend(input, actor)),
  }),

  defineTool({
    name: 'rfx_open',
    title: 'RFx 개찰',
    description:
      '마감된(또는 모든 협력사가 응답한) 차수의 밀봉 견적을 엽니다. 개찰 권한자가 화면에서 실행합니다.',
    permission: 'rfx:open',
    input: rfxRefInput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    ui: { view: 'rfx', visibility: ['app'] },
    handler: async ({ rfxId }, { services, actor }) =>
      detailOut(t`개찰했습니다: `, await services.rfx.open(rfxId, actor)),
  }),

  defineTool({
    name: 'rfx_compare',
    title: 'RFx 견적 비교',
    description:
      '개찰된 견적을 라인×협력사로 비교합니다: 단가, 금액, 리드타임, MOQ, 일회성 비용, 총소유비용(TCO) 순위, 목표가 대비, 직전 차수 대비, 현재 유효 단가, 적정 원가 대비, 라인별 최저 조합과 단일 협력사 최저안. 원가 내역이 있는 라인은 rfx_cost로 항목별 분석을 볼 수 있습니다.',
    permission: 'rfx:read',
    input: rfxRefInput,
    annotations: READ,
    ui: { view: 'rfx' },
    handler: async ({ rfxId }, { services, actor }) => {
      const c = await services.rfx.compare(rfxId, actor);
      return { text: compareText(c), data: { kind: 'rfx_compare', comparison: c } };
    },
  }),

  defineTool({
    name: 'rfx_new_round',
    title: 'RFx 재견적 (다음 차수)',
    description: '개찰 후 일부 협력사에게 다음 차수 견적을 요청합니다(가격 협상). 화면에서 실행합니다.',
    permission: 'rfx:write',
    input: rfxNewRoundInput,
    annotations: OUTWARD,
    ui: { view: 'rfx', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      detailOut(t`재견적을 요청했습니다: `, await services.rfx.newRound(input, actor)),
  }),

  defineTool({
    name: 'rfx_award_propose',
    title: 'RFx 낙찰 상신',
    description:
      '라인별 낙찰 협력사(수량 분할 가능)를 정해 결재를 올립니다. 비교 화면에서 사용자가 실행합니다.',
    permission: 'rfx:award',
    input: rfxAwardProposalInput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    ui: { view: 'rfx', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      detailOut(t`낙찰 결재를 올렸습니다: `, await services.rfx.proposeAward(input, actor)),
  }),

  defineTool({
    name: 'rfx_cancel',
    title: 'RFx 취소',
    description: 'RFx를 취소합니다. 발송된 RFx면 협력사에게 취소 메일이 나갑니다. 화면에서 실행합니다.',
    permission: 'rfx:write',
    input: rfxCancelInput,
    annotations: DECISION,
    ui: { view: 'rfx', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      detailOut(t`취소했습니다: `, await services.rfx.cancel(input, actor)),
  }),
];
