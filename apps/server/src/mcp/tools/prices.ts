import {
  COST_CATEGORIES,
  COST_CATEGORY_LABELS,
  priceEndInput,
  priceGetInput,
  priceListInput,
  priceSetInput,
  rfxCostInput,
  shouldCostGetInput,
  shouldCostSetInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import type { PriceView, ShouldCostView } from '../../modules/pricing/price.service.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/** Category totals in the canonical order (jsonb does not keep key order). */
const ordered = (totals: Partial<Record<string, number>>) =>
  COST_CATEGORIES.filter((k) => totals[k]).map((k) => [k, totals[k]!] as const);

const won = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale());

function priceLine(p: PriceView) {
  return `  ${p.item.code} ${p.item.name} / ${p.supplier.name}: ${won(p.unitPrice)} ${p.currency}/${p.uom}${p.minQty ? t` (${won(p.minQty)} 이상)` : ''}, ${p.validFrom}~${p.validTo ?? ''} [${p.stateLabel}${p.daysToExpiry !== null ? t`, ${p.daysToExpiry}일 후 만료` : ''}] ${p.sourceLabel}${p.auction ? ` ${p.auction.code}` : p.rfx ? ` ${p.rfx.code}` : ''} · priceId=${p.id}`;
}

function costText(s: ShouldCostView) {
  const parts = ordered(s.totals).map(
    ([k, v]) => `${COST_CATEGORY_LABELS[k as keyof typeof COST_CATEGORY_LABELS]} ${won(v)}`,
  );
  return t`${s.item.code} ${s.item.name} 적정 원가 ${won(s.total)} ${s.currency} (${parts.join(', ')})${s.basis ? t`\n근거: ${s.basis}` : ''}`;
}

export const priceTools = [
  defineTool({
    name: 'price_list',
    title: '단가 조회',
    description:
      '단가 마스터(품목×협력사×통화×수량 구간, 유효기간)를 조회합니다. 기본은 오늘 유효한 단가와 적용 예정 단가이며 states로 만료·대체 이력까지 볼 수 있습니다. expiringWithinDays로 곧 만료되는 단가를 찾습니다.',
    permission: 'price:read',
    input: priceListInput,
    annotations: READ,
    ui: { view: 'prices' },
    handler: async (input, { services, actor }) => {
      const page = await services.prices.list(input, actor);
      return {
        text: page.items.length
          ? page.total > page.items.length
            ? t`단가 ${page.total}건 (${page.asOf} 기준) 중 ${page.items.length}건:\n${page.items.map(priceLine).join('\n')}`
            : t`단가 ${page.total}건 (${page.asOf} 기준):\n${page.items.map(priceLine).join('\n')}`
          : t`조건에 맞는 단가가 없습니다 (${page.asOf} 기준).`,
        data: { kind: 'price_list', page, query: input, canWrite: actor.permissions.has('price:write') },
      };
    },
  }),

  defineTool({
    name: 'price_get',
    title: '단가 보기',
    description:
      '단가 한 건의 세부 정보(품목, 협력사, 금액, 수량 구간, 유효기간, 출처, 등록자)를 보여줍니다.',
    permission: 'price:read',
    input: priceGetInput,
    annotations: READ,
    ui: { view: 'prices' },
    handler: async ({ priceId }, { services, actor }) => {
      const p = await services.prices.get(priceId, actor);
      return {
        text: priceLine(p),
        data: { kind: 'price', price: p, canWrite: actor.permissions.has('price:write') },
      };
    },
  }),

  defineTool({
    name: 'price_set',
    title: '단가 등록',
    description:
      '단가를 직접 등록합니다(RFx 낙찰 단가는 자동 반영되므로 계약 단가 변경, 연간 단가 협상 결과 등에 사용). 같은 품목·협력사·통화·수량 구간의 기존 단가는 새 시작일 전날로 종료되고, 그 이후 시작하는 단가는 대체됩니다. 사유가 감사 로그에 남으므로 등록 전에 사용자에게 금액·기간·사유를 확인받으세요.',
    permission: 'price:write',
    input: priceSetInput,
    annotations: WRITE,
    ui: { view: 'prices' },
    handler: async (input, { services, actor }) => {
      const p = await services.prices.set(input, actor);
      return { text: t`등록했습니다:\n${priceLine(p)}`, data: { kind: 'price', price: p, canWrite: true } };
    },
  }),

  defineTool({
    name: 'price_end',
    title: '단가 종료',
    description:
      '단가의 마지막 적용일을 정합니다. 시작 전 단가에 시작일보다 이른 날을 주면 취소됩니다. 화면에서 실행합니다.',
    permission: 'price:write',
    input: priceEndInput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    ui: { view: 'prices', visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const p = await services.prices.end(input, actor);
      return { text: t`변경했습니다:\n${priceLine(p)}`, data: { kind: 'price', price: p, canWrite: true } };
    },
  }),

  defineTool({
    name: 'should_cost_set',
    title: '적정 원가 등록',
    description:
      '품목의 적정 원가(내부 기준 원가)를 원가 항목별로 등록합니다: material(재료비), process(가공비), overhead(경비·관리비), logistics(물류·포장비), profit(이윤), other. RFx 비교표와 원가 분석에서 협력사 견적과 비교하는 기준이 됩니다. 새로 등록하면 최신 값이 기준이 되고 이전 값은 이력으로 남습니다.',
    permission: 'price:write',
    input: shouldCostSetInput,
    annotations: WRITE,
    ui: { view: 'prices' },
    handler: async (input, { services, actor }) => {
      const s = await services.prices.setShouldCost(input, actor);
      return { text: t`등록했습니다: ${costText(s)}`, data: { kind: 'should_cost', shouldCost: s } };
    },
  }),

  defineTool({
    name: 'should_cost_get',
    title: '적정 원가 조회',
    description: '품목의 최신 적정 원가와 항목별 내역을 보여줍니다.',
    permission: 'price:read',
    input: shouldCostGetInput,
    annotations: READ,
    ui: { view: 'prices' },
    handler: async (input, { services, actor }) => {
      const itemId = await services.prices.resolveItemId(input.itemId, input.itemCode);
      const s = await services.prices.shouldCostOf(itemId, actor);
      return {
        text: s
          ? costText(s)
          : t`이 품목에는 등록된 적정 원가가 없습니다. should_cost_set으로 등록할 수 있습니다.`,
        data: { kind: 'should_cost', shouldCost: s, itemId },
      };
    },
  }),

  defineTool({
    name: 'rfx_cost',
    title: 'RFx 원가 분석',
    description:
      '개찰된 RFx 라인의 협력사별 원가 내역(재료비·가공비 등)을 적정 원가와 항목별로 비교합니다. 협상 포인트(적정 원가보다 크게 높은 항목)를 찾는 데 씁니다. lineId는 rfx_compare 결과에 있습니다.',
    permission: 'rfx:read',
    input: rfxCostInput,
    annotations: READ,
    ui: { view: 'rfx' },
    handler: async ({ rfxId, lineId }, { services, actor }) => {
      const c = await services.rfx.costDetail(rfxId, lineId, actor);
      const label = (k: string) => COST_CATEGORY_LABELS[k as keyof typeof COST_CATEGORY_LABELS] ?? k;
      const rows = c.suppliers.map((s) => {
        if (!s.breakdown) return t`  ${s.name} ${won(s.unitPrice)}: 원가 내역 미제출`;
        const cats = ordered(s.breakdown.totals).map(([k, v]) => {
          const d = (s.categoryDiffPct as Record<string, number | null>)[k];
          return `${label(k)} ${won(v)}${d !== null && d !== undefined ? `(${d > 0 ? '+' : ''}${d}%)` : ''}`;
        });
        return `  ${s.name} ${won(s.unitPrice)}${s.vsShouldCostPct !== null ? t` (적정 원가 대비 ${s.vsShouldCostPct > 0 ? '+' : ''}${s.vsShouldCostPct}%)` : ''}: ${cats.join(', ')}`;
      });
      const sc = c.shouldCost
        ? t`적정 원가 ${won(c.shouldCost.total)} (${ordered(c.shouldCost.totals)
            .map(([k, v]) => `${label(k)} ${won(v)}`)
            .join(', ')})`
        : t`적정 원가 미등록`;
      return {
        text: [
          t`${c.rfx.code} ${c.line.lineNo} ${c.line.item.code} ${c.line.item.name} 원가 분석 (${c.rfx.currency}). ${sc}`,
          ...rows,
        ].join('\n'),
        data: { kind: 'rfx_cost', cost: c },
      };
    },
  }),
];
