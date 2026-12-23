import {
  analyticsOverviewInput,
  analyticsPerformanceInput,
  analyticsSavingsInput,
  analyticsSpendInput,
  analyticsSupplierInput,
  fxRateDeleteInput,
  fxRateListInput,
  fxRateSetInput,
} from '@zaidentia/shared';
import { currentLocale, intlLocale, t } from '@zaidentia/shared/i18n';
import type { z } from 'zod';
import type { Actor } from '../../modules/actor.js';
import type { PerfRow, QualityRow, SpendRow } from '../../modules/analytics/analytics.service.js';
import type { Services } from '../../services.js';
import { defineTool } from '../types.js';

const VIEW = 'analytics';
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

/**
 * Won in a compact form: 12.3억원, 4,560만원, 8,900원 in Korean; other languages use
 * their own compact notation (KRW 1.2B).
 */
export function krw(n: number | null | undefined): string {
  if (n === null || n === undefined) return '-';
  if (currentLocale() !== 'ko') {
    return new Intl.NumberFormat(intlLocale(), {
      style: 'currency',
      currency: 'KRW',
      currencyDisplay: 'code',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(n);
  }
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  // i18n-ignore: Korean-only compact units (the branch above handles other languages)
  if (a >= 1e8) return `${sign}${(a / 1e8).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억원`;
  // i18n-ignore: Korean-only compact units
  if (a >= 1e4) return `${sign}${Math.round(a / 1e4).toLocaleString('ko-KR')}만원`;
  // i18n-ignore: Korean-only compact units
  return `${sign}${Math.round(a).toLocaleString('ko-KR')}원`;
}
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '-' : `${n}%`);
const signed = (n: number | null | undefined) =>
  n === null || n === undefined ? '' : t` (전년 대비 ${n > 0 ? '+' : ''}${n}%)`;
const num = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const period = (p: { from: string; to: string }) => `${p.from} ~ ${p.to}`;
const missing = (u: Array<{ currency: string; amount: number; lines: number }>) =>
  u.length
    ? t`\n환율이 없어 제외된 금액: ${u.map((x) => t`${x.currency} ${num(x.amount)} (${x.lines}라인)`).join(', ')} — fx_rate_set으로 환율을 등록하세요.`
    : '';
const label = (r: { code: string | null; name: string }) => (r.code ? `${r.code} ${r.name}` : r.name);

function spendLine(r: SpendRow) {
  return `${label(r)} ${krw(r.amount)} (${r.share}%${r.abc ? ` · ${r.abc}` : ''})${signed(r.change)}${
    r.contractedShare !== null ? t` · 계약 단가 ${r.contractedShare}%` : ''
  }`;
}

function perfLine(r: PerfRow) {
  return t`${label(r)} 납기 준수 ${pct(r.otd)} (${r.onTime}/${r.measured}${r.late ? t`, 지연 ${r.late}건 평균 ${r.avgDaysLate}일` : ''}${
    r.pending ? t`, 도래 전 ${r.pending}` : ''
  })`;
}

function qualityLine(r: QualityRow) {
  return t`${label(r)} PPM ${num(r.ppm)} (입고 ${num(r.received)}, 불합격 ${num(r.rejected)}) · 로트 합격률 ${pct(r.lar)} (${r.lotsAccepted}/${r.lots}) · NCR ${r.ncrs}건`;
}

type PerformanceInput = z.infer<typeof analyticsPerformanceInput>;

async function deliveryOut(input: PerformanceInput, services: Services, actor: Actor) {
  const d = await services.analytics.delivery(input, actor);
  return {
    text: [
      t`납기 준수 ${period(d.period)}: ${pct(d.totals.otd)} (목표 ${d.target}%) · 정시 ${d.totals.onTime} / 측정 ${d.totals.measured}${
        d.totals.late ? t` · 지연 ${d.totals.late}건 평균 ${d.totals.avgDaysLate}일` : ''
      }`,
      d.rows.length ? t`${d.byLabel}별:\n${d.rows.map((r) => `  ${perfLine(r)}`).join('\n')}` : '',
      d.overdue.length
        ? t`현재 지연 라인 ${d.overdue.length}개:\n${d.overdue
            .slice(0, 10)
            .map(
              (l) =>
                t`  ${l.poCode}-${l.lineNo} ${l.supplier.name} ${l.item.name} 미입고 ${num(l.open)}${l.item.uom} · 납기 ${l.due} (${l.daysLate}일 지연)`,
            )
            .join('\n')}`
        : t`현재 납기가 지난 미입고 라인은 없습니다.`,
    ]
      .filter(Boolean)
      .join('\n'),
    data: { kind: 'delivery', delivery: d, query: input },
  };
}

async function qualityOut(input: PerformanceInput, services: Services, actor: Actor) {
  const q = await services.analytics.quality(input, actor);
  const tot = q.totals;
  return {
    text: [
      t`품질 ${period(q.period)}: PPM ${num(tot.ppm)} (목표 ${q.targets.ppm}) · 로트 합격률 ${pct(tot.lar)} (목표 ${q.targets.lar}%) · NCR ${tot.ncrs}건${
        tot.claims ? t` · 클레임 ${krw(tot.claims)}` : ''
      }`,
      q.rows.length ? t`${q.byLabel}별:\n${q.rows.map((r) => `  ${qualityLine(r)}`).join('\n')}` : '',
      q.defectTypes.length
        ? t`불량 유형: ${q.defectTypes.map((d) => `${d.label} ${d.count}`).join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
    data: { kind: 'quality', quality: q, query: input },
  };
}

export const analyticsTools = [
  defineTool({
    name: 'analytics_overview',
    title: '구매 성과 현황',
    description:
      '기간(기본 올해 누계)의 구매 핵심 지표를 한 번에 보여줍니다: 지출액(전년 동기 대비)·계약 단가 적용률·절감액·납기 준수율(OTD)·불량률(PPM)·로트 합격률·NCR, 월별 추이와 목표 대비. 지출·절감은 analytics:spend 권한이 있을 때만 포함됩니다.',
    permission: 'analytics:read',
    input: analyticsOverviewInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const o = await services.analytics.overview(input, actor);
      const parts = [t`구매 성과 ${period(o.period)} (기준 통화 ${o.currency})`];
      if (o.spend) {
        parts.push(
          t`지출 ${krw(o.spend.total)}${signed(o.spend.change)} · 발주 ${o.spend.orders}건 · 협력사 ${o.spend.suppliers}곳 · 계약 단가 적용 ${pct(o.spend.contractedShare)} (목표 ${o.targets.contracted}%)`,
          t`지출 상위 협력사: ${o.spend.topSuppliers.map((r) => `${r.name} ${krw(r.amount)}`).join(', ') || t`없음`}`,
        );
      }
      if (o.savings)
        parts.push(
          t`소싱 절감 ${krw(o.savings.total)} (원가 절감 ${krw(o.savings.hard)} · 원가 회피 ${krw(o.savings.soft)}, 절감률 ${pct(o.savings.pct)}, ${o.savings.events}건) · 단가 효과 ${krw(o.savings.priceEffect)} (가격 지수 ${o.savings.priceIndex ?? '-'})`,
        );
      parts.push(
        t`납기 준수 ${pct(o.delivery.otd)} (목표 ${o.targets.otd}%, ${o.delivery.onTime}/${o.delivery.measured}) · 현재 지연 라인 ${o.delivery.overdue}개`,
        t`PPM ${num(o.quality.ppm)} (목표 ${o.targets.ppm}) · 로트 합격률 ${pct(o.quality.lar)} (목표 ${o.targets.lar}%) · NCR ${o.quality.ncrs}건${
          o.quality.claims ? t` · 클레임 ${krw(o.quality.claims)}` : ''
        }`,
      );
      return {
        text: parts.join('\n') + (o.spend ? missing(o.spend.unconverted) : ''),
        data: { kind: 'overview', overview: o },
      };
    },
  }),

  defineTool({
    name: 'analytics_spend',
    title: '지출 분석 (스펜드 큐브)',
    description:
      '지출을 협력사·대분류(category)·품목 분류(subcategory)·품목·월·구매 담당(buyer)·발주 근거(source) 중 하나로 묶어 순위·비중·ABC 등급·전년 동기 대비를 보여주고, split으로 행마다 두 번째 기준으로 다시 나눕니다(예: by=category, split=supplier). basis=ordered는 발주 발행일 기준 발주 금액(종결 발주는 입고분), received는 입고일 기준 합격 수량 금액. 외화는 등록된 환율로 원화 환산합니다.',
    permission: 'analytics:spend',
    input: analyticsSpendInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const s = await services.analytics.spend(input, actor);
      const f = [s.filters.supplier?.name, s.filters.category?.name, s.filters.item?.name]
        .filter(Boolean)
        .join(' · ');
      const rows = s.rows
        .map((r) =>
          [
            `  ${spendLine(r)}`,
            ...(r.children ?? [])
              .slice(0, 5)
              .map((c) => `      └ ${label(c)} ${krw(c.amount)} (${c.share}%)`),
          ].join('\n'),
        )
        .join('\n');
      return {
        text: t`${s.basisLabel} 지출 ${period(s.period)}${f ? ` [${f}]` : ''}: ${krw(s.total)}${signed(s.change)} · ${s.lines}라인 · 계약 단가 ${pct(s.contractedShare)}\n${s.byLabel}별${s.splitLabel ? ` × ${s.splitLabel}` : ''}:\n${rows || t`  (지출 없음)`}${missing(s.unconverted)}`,
        data: { kind: 'spend', spend: s, query: input },
      };
    },
  }),

  defineTool({
    name: 'analytics_savings',
    title: '절감 실적',
    description:
      '기간에 낙찰된 RFx·역경매의 절감액을 라인별로 계산합니다. 원가 절감(hard)은 직전 구매 단가 또는 기존 계약 단가 대비, 원가 회피(soft)는 목표가·1차 견적 평균·역경매 기준가 대비입니다. 함께 기간 발주 단가가 직전 1년 평균 단가보다 얼마나 내려갔는지(단가 효과, 가격 지수)를 보여줍니다.',
    permission: 'analytics:spend',
    input: analyticsSavingsInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const s = await services.analytics.savings(input, actor);
      const tot = s.totals;
      const pe = s.priceEffect;
      return {
        text: [
          t`절감 ${period(s.period)}: ${krw(tot.total)} (원가 절감 ${krw(tot.hard)} · 원가 회피 ${krw(tot.soft)}) · 낙찰 ${krw(tot.awarded)} 대비 절감률 ${pct(tot.pct)} · ${tot.events}건 ${tot.lines}라인${
            tot.noBaseline ? t` (기준가 없음 ${tot.noBaseline}라인)` : ''
          }`,
          s.events.length
            ? t`건별:\n${s.events
                .slice(0, 10)
                .map(
                  (e) =>
                    `  ${e.code} ${e.title} (${e.awardedOn}, ${e.suppliers.join('/')}) ${krw(e.total)} · ${pct(e.pct)}`,
                )
                .join('\n')}`
            : t`기간에 낙찰된 RFx·역경매가 없습니다.`,
          t`단가 효과(직전 1년 평균 단가 대비): ${krw(pe.effect)} · 가격 지수 ${pe.priceIndex ?? '-'} · 비교 가능 지출 ${krw(pe.coveredSpend)} (${pct(pe.coverage)})`,
        ].join('\n'),
        data: { kind: 'savings', savings: s, query: input },
      };
    },
  }),

  defineTool({
    name: 'analytics_performance',
    title: '납기·품질 지표',
    description:
      '기간의 납기 또는 품질 실적을 협력사·대분류·품목·월별로 보여줍니다. metric=delivery: 납기 준수율(OTD) — 확정 납기(없으면 요청 납기)+1일 안에 전량 입고되면 정시, 납기가 아직 안 지난 미입고 라인은 제외(도래 전)하며 현재 지연 라인 목록도 줍니다. metric=quality: 입고 불량률(PPM: 불합격 수량/입고 수량×100만), 수입검사 로트 합격률(LAR), 부적합(NCR) 건수·클레임과 불량 유형 분포.',
    permission: 'analytics:read',
    input: analyticsPerformanceInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) =>
      input.metric === 'quality' ? qualityOut(input, services, actor) : deliveryOut(input, services, actor),
  }),

  defineTool({
    name: 'analytics_supplier',
    title: '협력사 성과 분석',
    description:
      '한 협력사의 기간 성과를 모아 봅니다: 지출(월별·품목별, 전년 대비)·절감, 납기 준수율(월별·품목별, 지연 라인), PPM·로트 합격률·NCR(월별·품목별).',
    permission: 'analytics:read',
    input: analyticsSupplierInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const s = await services.analytics.supplier(input, actor);
      const d = s.delivery.totals;
      const q = s.quality.totals;
      return {
        text: [
          `${s.supplier.code} ${s.supplier.name} ${period(s.period)}`,
          s.spend
            ? t`지출 ${krw(s.spend.total)}${signed(s.spend.change)} · 발주 ${s.spend.orders}건 · 계약 단가 ${pct(s.spend.contractedShare)}${
                s.spend.items.length
                  ? t` · 주요 품목 ${s.spend.items
                      .slice(0, 3)
                      .map((r) => `${r.name} ${krw(r.amount)}`)
                      .join(', ')}`
                  : ''
              }`
            : '',
          s.savings ? t`절감 ${krw(s.savings.total)} (${s.savings.events}건)` : '',
          t`납기 준수 ${pct(d.otd)} (${d.onTime}/${d.measured}) · 현재 지연 ${s.delivery.overdue.length}라인`,
          t`PPM ${num(q.ppm)} · 로트 합격률 ${pct(q.lar)} · NCR ${q.ncrs}건`,
        ]
          .filter(Boolean)
          .join('\n'),
        data: { kind: 'supplier', supplier: s },
      };
    },
  }),

  defineTool({
    name: 'fx_rate_list',
    title: '환율 목록',
    description:
      '분석용 환율(1 단위당 원화)과 통화별 최신 환율, 발주에 쓰였지만 환율이 없는 통화를 보여줍니다. 금액은 발주일·입고일에 유효한 환율로 환산합니다.',
    permission: 'masterdata:read',
    input: fxRateListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.analytics.listRates(input, actor);
      const lines = r.currencies
        .filter((c) => c.latest || c.usedInOrders)
        .map(
          (c) =>
            `  ${c.code} ${c.latest ? t`${num(c.latest.rate)}원 (${c.latest.validFrom}부터)` : t`환율 없음`}${
              c.missing ? t` ⚠ 발주에 사용 중` : ''
            }`,
        );
      return {
        text: t`기준 통화 ${r.base}. 환율 ${r.rates.length}건${lines.length ? `\n${lines.join('\n')}` : ''}`,
        data: { kind: 'fx', fx: r, query: input },
      };
    },
  }),

  defineTool({
    name: 'fx_rate_set',
    title: '환율 등록',
    description:
      '분석용 환율을 등록합니다(같은 통화·적용일이면 덮어씀). rate는 1 단위당 원화, 다음 적용일 전까지 유효합니다.',
    permission: 'masterdata:write',
    input: fxRateSetInput,
    annotations: WRITE,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const saved = await services.analytics.setRate(input, actor);
      const r = await services.analytics.listRates({}, actor);
      return {
        text: t`환율 등록: ${saved.currency} ${num(saved.rate)}원 (${saved.validFrom}부터)`,
        data: { kind: 'fx', fx: r, query: {}, saved },
      };
    },
  }),

  defineTool({
    name: 'fx_rate_delete',
    title: '환율 삭제',
    description: '등록된 환율 한 건을 삭제합니다. 화면에서 확인 후 실행합니다.',
    permission: 'masterdata:write',
    input: fxRateDeleteInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async ({ id }, { services, actor }) => {
      const removed = await services.analytics.deleteRate(id, actor);
      const r = await services.analytics.listRates({}, actor);
      return {
        text: t`환율 삭제: ${removed.currency} ${removed.validFrom}`,
        data: { kind: 'fx', fx: r, query: {} },
      };
    },
  }),
];
