import { currentLocale, intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { createContext, StrictMode, useContext, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { readOnlyConnection, ToolCallError, useSrmView } from '../shared/bridge.js';
import { MultiSelect } from '../shared/filters.js';
import { BackToList, openInOwnView, rememberList } from '../shared/nav.js';
import { Badge, Empty, Kpi, Kpis, Loading, Notice, Section, Tag } from '../shared/ui.js';
import '../shared/styles.css';
import { ArrowLeft, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

/** A summary table inside a Section: the section's card is its frame. */
const PLAIN_FRAME = 'border-0 shadow-none rounded-none bg-transparent';

/** A segmented choice (period preset, basis, dimension): shadcn/ui's Tabs. */
function Segments({
  label,
  value,
  options,
  busy,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<[string, ReactNode]>;
  busy?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Tabs value={value} activationMode="manual" onValueChange={onChange}>
      <TabsList aria-label={label}>
        {options.map(([k, l]) => (
          <TabsTrigger key={k} value={k} disabled={busy}>
            {l}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
interface Ref {
  id: string;
  code: string;
  name: string;
}
type Period = {
  from: string;
  to: string;
};
type Dim = 'supplier' | 'category' | 'subcategory' | 'item' | 'month' | 'buyer' | 'source';
type PerfDim = 'supplier' | 'category' | 'item' | 'month';
interface Targets {
  otd: number;
  ppm: number;
  lar: number;
  contracted?: number;
}
interface Unconverted {
  currency: string;
  amount: number;
  lines: number;
}
interface SpendRow {
  key: string;
  code: string | null;
  name: string;
  amount: number;
  prior: number | null;
  change: number | null;
  lines: number;
  orders: number;
  suppliers: number;
  contractedShare: number | null;
  share: number;
  cumShare: number;
  abc: 'A' | 'B' | 'C' | null;
  qty?: number;
  uom?: string;
  avgPrice?: number | null;
  children?: SpendRow[];
}
interface Filters {
  supplier?: Ref;
  category?: Ref;
  item?: Ref;
}
interface Spend {
  period: Period;
  prior: Period;
  basis: 'ordered' | 'received';
  basisLabel: string;
  by: Dim;
  byLabel: string;
  split: Dim | null;
  splitLabel: string | null;
  filters: Filters;
  contracted: boolean | null;
  total: number;
  priorTotal: number;
  change: number | null;
  lines: number;
  orders: number;
  suppliers: number;
  contractedShare: number | null;
  rows: SpendRow[];
  months: Array<{ month: string; amount: number }>;
  unconverted: Unconverted[];
}
interface SavingsTotals {
  hard: number;
  soft: number;
  total: number;
  awarded: number;
  baselineAmount: number;
  pct: number | null;
  events: number;
  lines: number;
  noBaseline: number;
}
interface SavingsEntry {
  event: 'rfx' | 'auction';
  eventId: string;
  eventCode: string;
  title: string;
  awardedOn: string;
  supplier: Ref;
  item: Ref & { uom: string };
  qty: number;
  currency: string;
  awardPrice: number;
  baselinePrice: number | null;
  baselineLabel: string | null;
  typeLabel: string | null;
  type: 'hard' | 'soft' | null;
  awarded: number | null;
  savings: number | null;
  pct: number | null;
}
interface PriceEffect {
  window: Period;
  effect: number;
  coveredSpend: number;
  coverage: number | null;
  priceIndex: number | null;
  items: Array<{
    item: Ref & { uom: string };
    qty: number;
    prevAvg: number;
    avg: number;
    change: number | null;
    effect: number;
  }>;
}
interface Savings {
  period: Period;
  filters: Filters;
  totals: SavingsTotals;
  events: Array<{
    event: 'rfx' | 'auction';
    eventId: string;
    code: string;
    title: string;
    awardedOn: string;
    suppliers: string[];
    lines: number;
    awarded: number;
    baselineAmount: number;
    total: number;
    pct: number | null;
    noBaseline: number;
  }>;
  months: Array<{ month: string; hard: number; soft: number; total: number }>;
  suppliers: Array<SavingsTotals & { supplier: Ref }>;
  entries: SavingsEntry[];
  priceEffect: PriceEffect;
}
interface PerfTotals {
  measured: number;
  onTime: number;
  late: number;
  pending: number;
  otd: number | null;
  avgDaysLate: number | null;
}
interface PerfRow extends PerfTotals {
  key: string;
  code: string | null;
  name: string;
}
interface Overdue {
  poId: string;
  poCode: string;
  lineNo: number;
  supplier: Ref;
  item: Ref & { uom: string };
  due: string;
  open: number;
  daysLate: number;
}
interface Delivery {
  can?: { spend: boolean };
  period: Period;
  by: PerfDim;
  byLabel: string;
  filters: Filters;
  graceDays: number;
  target: number;
  totals: PerfTotals;
  rows: PerfRow[];
  months: Array<PerfTotals & { month: string }>;
  overdue: Overdue[];
}
interface QualityTotals {
  received: number;
  rejected: number;
  ppm: number | null;
  lots: number;
  lotsAccepted: number;
  lar: number | null;
  ncrs: number;
  claims: number;
}
interface QualityRow extends QualityTotals {
  key: string;
  code: string | null;
  name: string;
}
interface Quality {
  can?: { spend: boolean };
  period: Period;
  by: PerfDim;
  byLabel: string;
  filters: Filters;
  targets: { ppm: number; lar: number };
  totals: QualityTotals;
  rows: QualityRow[];
  months: Array<QualityTotals & { month: string }>;
  defectTypes: Array<{ type: string; label: string; count: number }>;
}
interface Overview {
  period: Period;
  prior: Period;
  can: { spend: boolean };
  targets: Targets;
  spend: {
    total: number;
    prior: number;
    change: number | null;
    orders: number;
    suppliers: number;
    contractedShare: number | null;
    months: Array<{ month: string; amount: number }>;
    topSuppliers: SpendRow[];
    topCategories: SpendRow[];
    unconverted: Unconverted[];
  } | null;
  savings: (SavingsTotals & { priceEffect: number; priceIndex: number | null }) | null;
  delivery: PerfTotals & { overdue: number; months: Array<PerfTotals & { month: string }> };
  quality: QualityTotals & { months: Array<QualityTotals & { month: string }> };
}
interface SupplierReport {
  supplier: Ref & { status: string; grade: string | null };
  period: Period;
  can: { spend: boolean };
  targets: Targets;
  spend: {
    total: number;
    prior: number;
    change: number | null;
    orders: number;
    contractedShare: number | null;
    months: Array<{ month: string; amount: number }>;
    items: SpendRow[];
    unconverted: Unconverted[];
  } | null;
  savings: (SavingsTotals & { entries: SavingsEntry[] }) | null;
  delivery: Delivery;
  quality: Quality;
}
interface Fx {
  base: string;
  rates: Array<{
    id: string;
    currency: string;
    validFrom: string;
    rate: number;
    source: string | null;
    createdBy: string | null;
    createdAt: string;
  }>;
  currencies: Array<{
    code: string;
    name: string;
    latest: { validFrom: string; rate: number } | null;
    usedInOrders: boolean;
    missing: boolean;
  }>;
}

type Query = Record<string, unknown>;
type ViewData =
  | { kind: 'overview'; overview: Overview }
  | { kind: 'spend'; spend: Spend; query: Query }
  | { kind: 'savings'; savings: Savings; query: Query }
  | { kind: 'delivery'; delivery: Delivery; query: Query }
  | { kind: 'quality'; quality: Quality; query: Query }
  | { kind: 'supplier'; supplier: SupplierReport }
  | { kind: 'fx'; fx: Fx; query: Query };

// ---------------------------------------------------------------- formatting

/** Short KRW amount: 억/만 units in Korean, compact notation (1.2B, 35K) in other languages. */
const krw = (n: number | null | undefined) => {
  if (n === null || n === undefined) return '-';
  if (currentLocale() !== 'ko') {
    return n.toLocaleString(intlLocale(), { notation: 'compact', maximumFractionDigits: 1 });
  }
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  // i18n-ignore: Korean number units, only used in the Korean locale
  if (a >= 1e8) return `${sign}${(a / 1e8).toLocaleString(intlLocale(), { maximumFractionDigits: 1 })}억`;
  // i18n-ignore: Korean number units, only used in the Korean locale
  if (a >= 1e4) return `${sign}${Math.round(a / 1e4).toLocaleString(intlLocale())}만`;
  return `${sign}${Math.round(a).toLocaleString(intlLocale())}`;
};
const won = (n: number | null | undefined) => (n === null || n === undefined ? '-' : t`${krw(n)}원`);
const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: digits });
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '-' : `${n}%`);
/** Month axis label ("1월" / "Jan"). */
const monthLabel = (m: string) =>
  new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1)).toLocaleDateString(intlLocale(), {
    month: 'short',
    timeZone: 'UTC',
  });
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const monthStart = (date: string, back: number) => {
  let y = Number(date.slice(0, 4));
  let m = Number(date.slice(5, 7)) - back;
  while (m < 1) {
    m += 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}-01`;
};
const lastDay = (month: string) => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  return d.toISOString().slice(0, 10);
};
/** Higher is better (OTD, LAR, contract share) unless `lowerIsBetter` (PPM). */
const vsTarget = (v: number | null, target: number, lowerIsBetter = false): Tone =>
  v === null ? 'neutral' : (lowerIsBetter ? v <= target : v >= target) ? 'ok' : 'warn';
const targetNote = (v: number | null, target: number, unit: string, lowerIsBetter = false) =>
  v === null
    ? t`목표 ${target}${unit}`
    : (lowerIsBetter ? v <= target : v >= target)
      ? t`✓ 목표 ${target}${unit} 달성`
      : t`! 목표 ${target}${unit} 미달`;
const yoy = (n: number | null) =>
  n === null ? t`전년 동기 실적 없음` : t`전년 동기 대비 ${n > 0 ? '+' : ''}${n}%`;

type View = ReturnType<typeof useSrmView<ViewData>>;
const NoticeContext = createContext<(notice: string | null) => void>(() => {});

/** RFx·역경매·발주 are shown by other views: ask the assistant to open them there. */
const openEvent = (view: View, event: 'rfx' | 'auction', code: string) =>
  void openInOwnView(view, event === 'rfx' ? t`RFx ${code} 보여줘` : t`역경매 ${code} 보여줘`);
const openPo = (view: View, code: string) => void openInOwnView(view, t`발주 ${code} 보여줘`);

function useRunner(view: View) {
  const [busy, setBusy] = useState(false);
  const setNotice = useContext(NoticeContext);
  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    setNotice(null);
    try {
      const next = await view.call<ViewData>(tool, args);
      view.setData(next);
      view.setError(null);
      return next;
    } catch (err) {
      view.setError(errText(err));
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { busy, go, setNotice };
}

// ---------------------------------------------------------------- app

function AnalyticsApp() {
  const view = useSrmView<ViewData>('analytics');
  const { data, error } = view;
  const [notice, setNotice] = useState<string | null>(null);
  if (!data)
    return error ? (
      <main className="app">
        <Notice tone="error">{error}</Notice>
      </main>
    ) : (
      <Loading />
    );
  return (
    <NoticeContext.Provider value={setNotice}>
      <main className="app">
        {error && <Notice tone="error">{error}</Notice>}
        {notice && !error && <Notice tone="success">{notice}</Notice>}
        {data.kind === 'overview' && <OverviewView o={data.overview} view={view} />}
        {data.kind === 'spend' && <SpendView s={data.spend} view={view} />}
        {data.kind === 'savings' && <SavingsView s={data.savings} view={view} />}
        {data.kind === 'delivery' && <DeliveryView d={data.delivery} view={view} />}
        {data.kind === 'quality' && <QualityView q={data.quality} view={view} />}
        {data.kind === 'supplier' && <SupplierView s={data.supplier} view={view} />}
        {data.kind === 'fx' && <FxView fx={data.fx} view={view} />}
      </main>
    </NoticeContext.Provider>
  );
}

function Nav({
  go,
  busy,
  active,
  period,
  spend = true,
}: {
  go: (tool: string, a: Query) => unknown;
  busy: boolean;
  active: string;
  period?: Period;
  /** Whether the user may see spend and savings (analytics:spend). */
  spend?: boolean;
}) {
  const p = period ? { from: period.from, to: period.to } : {};
  /** Key (what `active` names), label, tool and its arguments. */
  const items: Array<[string, string, string, Query]> = [
    ['analytics_overview', t`현황`, 'analytics_overview', p],
    ['analytics_spend', t`지출`, 'analytics_spend', p],
    ['analytics_savings', t`절감`, 'analytics_savings', p],
    ['delivery', t`납기`, 'analytics_performance', { ...p, metric: 'delivery' }],
    ['quality', t`품질`, 'analytics_performance', { ...p, metric: 'quality' }],
    ['fx_rate_list', t`환율`, 'fx_rate_list', {}],
  ];
  const shown = items.filter(([key]) => spend || (key !== 'analytics_spend' && key !== 'analytics_savings'));
  return (
    <Segments
      label={t`분석 화면`}
      value={active}
      options={shown.map(([key, label]) => [key, label])}
      busy={busy}
      onChange={(key) => {
        const item = shown.find(([k]) => k === key);
        if (item) void go(item[2], item[3]);
      }}
    />
  );
}

function PeriodBar({
  period,
  busy,
  onApply,
}: {
  period: Period;
  busy: boolean;
  onApply: (p: Period) => void;
}) {
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const now = today();
  const y = Number(now.slice(0, 4));
  const presets: Array<[string, Period]> = [
    [t`올해`, { from: `${y}-01-01`, to: now }],
    [t`최근 12개월`, { from: monthStart(now, 11), to: now }],
    [t`작년`, { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }],
  ];
  const preset = presets.find(([, p]) => p.from === period.from && p.to === period.to)?.[0] ?? '';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segments
        label={t`기간`}
        value={preset}
        options={presets.map(([label]) => [label, label])}
        busy={busy}
        onChange={(label) => {
          const p = presets.find(([l]) => l === label)?.[1];
          if (p) onApply(p);
        }}
      />
      <Input
        className="h-8 w-auto"
        type="date"
        aria-label={t`시작일`}
        value={from}
        max={to}
        onChange={(e) => setFrom(e.target.value)}
      />
      <span className="text-muted-foreground">~</span>
      <Input
        className="h-8 w-auto"
        type="date"
        aria-label={t`종료일`}
        value={to}
        min={from}
        onChange={(e) => setTo(e.target.value)}
      />
      <Button
        variant="outline"
        size="sm"
        disabled={busy || !from || !to || (from === period.from && to === period.to)}
        onClick={() => onApply({ from, to })}
      >
        {t`조회`}
      </Button>
    </div>
  );
}

function FilterTags({ filters, onRemove }: { filters: Filters; onRemove: (k: keyof Filters) => void }) {
  const entries = (['supplier', 'category', 'item'] as const).filter((k) => filters[k]);
  if (!entries.length) return null;
  const label = { supplier: t`협력사`, category: t`분류`, item: t`품목` };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {entries.map((k) => (
        <Tag key={k} className="gap-0.5 py-0 pr-0.5">
          {t`${label[k]}: ${filters[k]!.name}`}
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-5 rounded-sm"
            aria-label={t`${label[k]} 필터 해제`}
            onClick={() => onRemove(k)}
          >
            <X className="size-3" />
          </Button>
        </Tag>
      ))}
    </div>
  );
}

function filterArgs(f: Filters): Query {
  return {
    ...(f.supplier ? { supplier: f.supplier.id } : {}),
    ...(f.category ? { category: f.category.id } : {}),
    ...(f.item ? { item: f.item.id } : {}),
  };
}

function UnconvertedNote({
  u,
  go,
  busy,
}: {
  u: Unconverted[];
  go: (tool: string, a: Query) => unknown;
  busy: boolean;
}) {
  if (!u.length) return null;
  return (
    <Notice tone="info">
      {t`환율이 없어 합계에서 빠진 외화 금액이 있습니다: ${u.map((x) => t`${x.currency} ${num(x.amount, 2)} (${x.lines}라인)`).join(', ')}.`}{' '}
      <Button
        variant="link"
        className="h-auto p-0"
        disabled={busy}
        onClick={() => void go('fx_rate_list', {})}
      >
        {t`환율 등록`}
      </Button>
    </Notice>
  );
}

function ShareBar({ share }: { share: number }) {
  return (
    <span className="share-bar" aria-hidden="true">
      <span style={{ width: `${Math.max(0, Math.min(100, share))}%` }} />
    </span>
  );
}

// ---------------------------------------------------------------- chart

interface Point {
  key: string;
  label: string;
  value: number | null;
  detail?: string;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

function niceStep(range: number, count: number) {
  const raw = range / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

/**
 * Single-series column chart: thin columns (≤24px) with a rounded data end and a square
 * baseline, a recessive grid, an optional dashed target line, and a hover/focus tooltip.
 */
function BarChart({
  points,
  format,
  axisFormat = format,
  target,
  targetLabel,
  domain,
  height = 160,
  label,
}: {
  points: Point[];
  format: (v: number) => string;
  axisFormat?: (v: number) => string;
  target?: number;
  targetLabel?: string;
  domain?: [number, number];
  height?: number;
  label: string;
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const values = points.map((p) => p.value ?? 0);
  let lo = domain ? domain[0] : Math.min(0, ...values);
  let hi = domain ? domain[1] : Math.max(0, ...values, target ?? 0);
  if (hi === lo) hi = lo + 1;
  const step = niceStep(hi - lo, 3);
  if (!domain) {
    hi = Math.ceil(hi / step) * step;
    lo = Math.floor(lo / step) * step;
  }
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 1000; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  const padL = 44;
  const padR = target !== undefined ? 64 : 8;
  const padT = 10;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const band = plotW / Math.max(1, points.length);
  const bw = Math.max(2, Math.min(24, band * 0.62));
  const y = (v: number) => padT + ((hi - Math.max(lo, Math.min(hi, v))) / (hi - lo)) * plotH;
  const y0 = y(Math.max(lo, Math.min(hi, 0)));
  // Thin the axis labels so they never collide ("12월" needs about 30px).
  const every = Math.max(1, Math.ceil(30 / band));
  const hovered = hover !== null ? points[hover] : null;

  return (
    <div className="viz" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={label}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="grid-line" x1={padL} x2={width - padR} y1={y(tick)} y2={y(tick)} />
            <text x={padL - 6} y={y(tick) + 4} textAnchor="end">
              {axisFormat(tick)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const x = padL + i * band;
          const active = hover === i;
          return (
            <g key={p.key}>
              {/* biome-ignore lint/a11y/noStaticElementInteractions: focusable SVG hit area for the tooltip; every value is also in a table. */}
              <rect
                className={`hit${active ? ' active' : ''}`}
                x={x}
                y={padT}
                width={band}
                height={plotH}
                tabIndex={0}
                aria-label={`${p.label} ${p.value === null ? t`데이터 없음` : format(p.value)}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
              {p.value !== null && p.value !== 0 && (
                <path
                  className="bar"
                  pointerEvents="none"
                  d={columnPath(x + (band - bw) / 2, bw, y0, y(p.value))}
                />
              )}
              {i % every === 0 && (
                <text x={x + band / 2} y={height - 6} textAnchor="middle">
                  {p.label}
                </text>
              )}
            </g>
          );
        })}
        <line className="base-line" x1={padL} x2={width - padR} y1={y0} y2={y0} />
        {target !== undefined && target >= lo && target <= hi && (
          <g>
            <line className="target-line" x1={padL} x2={width - padR} y1={y(target)} y2={y(target)} />
            <text className="target-label" x={width - padR + 6} y={y(target) + 4}>
              {targetLabel ?? t`목표 ${format(target)}`}
            </text>
          </g>
        )}
      </svg>
      {hovered && hover !== null && (
        <div
          className="viz-tip"
          style={{
            left: padL + hover * band + band / 2,
            top: hovered.value === null ? y0 : Math.min(y0, y(hovered.value)),
          }}
        >
          <span className="muted">{hovered.label}</span>
          <strong>{hovered.value === null ? t`데이터 없음` : format(hovered.value)}</strong>
          {hovered.detail && <span className="muted">{hovered.detail}</span>}
        </div>
      )}
    </div>
  );
}

/** A column with a 4px rounded data end (top for positive values, bottom for negative). */
function columnPath(x: number, w: number, base: number, end: number) {
  const h = Math.abs(base - end);
  const r = Math.min(4, h / 2, w / 2);
  if (end <= base) {
    return `M${x},${base}V${end + r}Q${x},${end} ${x + r},${end}H${x + w - r}Q${x + w},${end} ${x + w},${end + r}V${base}Z`;
  }
  return `M${x},${base}V${end - r}Q${x},${end} ${x + r},${end}H${x + w - r}Q${x + w},${end} ${x + w},${end - r}V${base}Z`;
}

function SpendChart({ months }: { months: Array<{ month: string; amount: number }> }) {
  return (
    <BarChart
      label={t`월별 지출`}
      points={months.map((m) => ({ key: m.month, label: monthLabel(m.month), value: m.amount }))}
      format={(v) => won(v)}
      axisFormat={(v) => krw(v)}
    />
  );
}

function OtdChart({ months, target }: { months: Array<PerfTotals & { month: string }>; target: number }) {
  return (
    <BarChart
      label={t`월별 납기 준수율`}
      domain={[0, 100]}
      target={target}
      points={months.map((m) => ({
        key: m.month,
        label: monthLabel(m.month),
        value: m.otd,
        detail: m.measured
          ? t`정시 ${m.onTime} / ${m.measured}라인${m.late ? t` · 지연 ${m.late}` : ''}`
          : undefined,
      }))}
      format={(v) => `${num(v, 1)}%`}
      axisFormat={(v) => `${v}%`}
    />
  );
}

function PpmChart({ months, target }: { months: Array<QualityTotals & { month: string }>; target: number }) {
  return (
    <BarChart
      label={t`월별 PPM`}
      target={target}
      points={months.map((m) => ({
        key: m.month,
        label: monthLabel(m.month),
        value: m.ppm,
        detail: m.received ? t`입고 ${num(m.received)} · 불합격 ${num(m.rejected)}` : undefined,
      }))}
      format={(v) => `${num(v)} PPM`}
      axisFormat={(v) => num(v)}
      targetLabel={t`목표 ${num(target)}`}
    />
  );
}

// ---------------------------------------------------------------- overview

function OverviewView({ o, view }: { o: Overview; view: View }) {
  const { busy, go } = useRunner(view);
  const p = { from: o.period.from, to: o.period.to };
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`구매 성과 현황`}</h1>
          <p className="subtitle">{t`${o.period.from} ~ ${o.period.to} · 기준 통화 원화`}</p>
        </div>
        <Nav go={go} busy={busy} active="analytics_overview" period={o.period} spend={o.can.spend} />
      </div>
      <PeriodBar period={o.period} busy={busy} onApply={(np) => void go('analytics_overview', np)} />
      <Kpis className="grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
        {o.spend && (
          <Kpi
            label={t`지출 (발주 기준)`}
            value={won(o.spend.total)}
            sub={yoy(o.spend.change)}
            disabled={busy}
            onClick={() => void go('analytics_spend', p)}
          />
        )}
        {o.spend && (
          <Kpi
            label={t`계약 단가 적용`}
            value={pct(o.spend.contractedShare)}
            tone={vsTarget(o.spend.contractedShare, o.targets.contracted ?? 80)}
            sub={targetNote(o.spend.contractedShare, o.targets.contracted ?? 80, '%')}
            disabled={busy}
            onClick={() => void go('analytics_spend', { ...p, by: 'source' })}
          />
        )}
        {o.savings && (
          <Kpi
            label={t`소싱 절감`}
            value={won(o.savings.total)}
            sub={t`원가 절감 ${krw(o.savings.hard)} · 회피 ${krw(o.savings.soft)}`}
            disabled={busy}
            onClick={() => void go('analytics_savings', p)}
          />
        )}
        <Kpi
          label={t`납기 준수율`}
          value={pct(o.delivery.otd)}
          tone={vsTarget(o.delivery.otd, o.targets.otd)}
          sub={targetNote(o.delivery.otd, o.targets.otd, '%')}
          disabled={busy}
          onClick={() => void go('analytics_performance', { ...p, metric: 'delivery' })}
        />
        <Kpi
          label={t`현재 지연 라인`}
          value={num(o.delivery.overdue)}
          tone={o.delivery.overdue ? 'warn' : 'ok'}
          sub={t`납기 경과·미입고`}
          disabled={busy}
          onClick={() => void go('analytics_performance', { ...p, metric: 'delivery' })}
        />
        <Kpi
          label={t`입고 불량 PPM`}
          value={num(o.quality.ppm)}
          tone={vsTarget(o.quality.ppm, o.targets.ppm, true)}
          sub={targetNote(o.quality.ppm, o.targets.ppm, '', true)}
          disabled={busy}
          onClick={() => void go('analytics_performance', { ...p, metric: 'quality' })}
        />
        <Kpi
          label={t`로트 합격률`}
          value={pct(o.quality.lar)}
          tone={vsTarget(o.quality.lar, o.targets.lar)}
          sub={targetNote(o.quality.lar, o.targets.lar, '%')}
          disabled={busy}
          onClick={() => void go('analytics_performance', { ...p, metric: 'quality' })}
        />
        <Kpi
          label={t`부적합(NCR)`}
          value={t`${num(o.quality.ncrs)}건`}
          sub={o.quality.claims ? t`클레임 ${won(o.quality.claims)}` : undefined}
        />
      </Kpis>
      {o.spend && <UnconvertedNote u={o.spend.unconverted} go={go} busy={busy} />}
      <div className="two-col">
        {o.spend && (
          <Section title={t`월별 지출`}>
            <SpendChart months={o.spend.months} />
          </Section>
        )}
        <Section title={t`월별 납기 준수율`}>
          <OtdChart months={o.delivery.months} target={o.targets.otd} />
        </Section>
        <Section title={t`월별 입고 불량 PPM`}>
          <PpmChart months={o.quality.months} target={o.targets.ppm} />
        </Section>
      </div>
      {o.spend && (
        <div className="two-col">
          <Section title={t`지출 상위 협력사`}>
            <RankTable
              rows={o.spend.topSuppliers}
              busy={busy}
              onPick={(r) => void go('analytics_supplier', { supplier: r.key, ...p })}
            />
          </Section>
          <Section title={t`지출 상위 대분류`}>
            <RankTable
              rows={o.spend.topCategories}
              busy={busy}
              onPick={(r) =>
                void go('analytics_spend', {
                  ...p,
                  by: 'subcategory',
                  ...(r.key !== '-' ? { category: r.key } : {}),
                })
              }
            />
          </Section>
        </div>
      )}
      {!o.can.spend && (
        <p className="muted">{t`지출·절감 지표는 '지출·절감 분석 조회' 권한이 있는 사용자에게만 표시됩니다.`}</p>
      )}
    </>
  );
}

function RankTable({
  rows,
  busy,
  onPick,
}: {
  rows: SpendRow[];
  busy: boolean;
  onPick: (r: SpendRow) => void;
}) {
  if (!rows.length) return <Empty>{t`지출이 없습니다.`}</Empty>;
  return (
    <Table className="plain" frameClassName={PLAIN_FRAME}>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell>
              {r.key === 'other' ? (
                r.name
              ) : (
                <Button
                  variant="link"
                  className="h-auto p-0 text-left whitespace-normal"
                  disabled={busy}
                  onClick={() => onPick(r)}
                >
                  {r.name}
                </Button>
              )}
            </TableCell>
            <TableCell className="num nowrap">{won(r.amount)}</TableCell>
            <TableCell className="nowrap">
              <ShareBar share={r.share} /> <span className="muted">{r.share}%</span>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ---------------------------------------------------------------- spend

const DIMS: Array<[Dim, string]> = [
  ['supplier', msg('협력사')],
  ['category', msg('대분류')],
  ['subcategory', msg('품목 분류')],
  ['item', msg('품목')],
  ['month', msg('월')],
  ['buyer', msg('구매 담당')],
  ['source', msg('발주 근거')],
];

/** Where a click on a row takes the cube: filter by the row and split by the next dimension. */
function drill(s: Spend, r: SpendRow): Query | null {
  if (r.key === 'other' || r.key === '-') return null;
  const base: Query = {
    from: s.period.from,
    to: s.period.to,
    basis: s.basis,
    ...filterArgs(s.filters),
    ...(s.contracted !== null ? { contracted: s.contracted } : {}),
  };
  switch (s.by) {
    case 'supplier':
      return { ...base, supplier: r.key, by: 'item' };
    case 'category':
      return { ...base, category: r.key, by: 'subcategory' };
    case 'subcategory':
      return { ...base, category: r.key, by: 'item' };
    case 'item':
      return { ...base, item: r.key, by: 'supplier' };
    case 'month':
      return { ...base, from: `${r.key}-01`, to: lastDay(r.key), by: 'supplier' };
    default:
      return null;
  }
}

function SpendView({ s, view }: { s: Spend; view: View }) {
  const { busy, go } = useRunner(view);
  const args = (extra: Query): Query => ({
    from: s.period.from,
    to: s.period.to,
    basis: s.basis,
    by: s.by,
    ...(s.split ? { split: s.split } : {}),
    ...filterArgs(s.filters),
    ...(s.contracted !== null ? { contracted: s.contracted } : {}),
    ...extra,
  });
  const run = (extra: Query) => {
    const a = args(extra);
    for (const k of Object.keys(a)) if (a[k] === undefined) delete a[k];
    return go('analytics_spend', a);
  };
  const isItem = s.by === 'item';
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`지출 분석`}</h1>
          <p className="subtitle">
            {t`${s.basisLabel} · ${s.period.from} ~ ${s.period.to} · ${s.byLabel}별`}
            {s.splitLabel ? ` × ${s.splitLabel}` : ''}
          </p>
        </div>
        <Nav go={go} busy={busy} active="analytics_spend" period={s.period} />
      </div>
      <PeriodBar period={s.period} busy={busy} onApply={(p) => void run(p)} />
      <div className="toolbar row">
        <Segments
          label={t`집계 기준`}
          value={s.basis}
          options={[
            ['ordered', t`발주 기준`],
            ['received', t`입고 기준`],
          ]}
          busy={busy}
          onChange={(b) => void run({ basis: b })}
        />
        <Label className="text-muted-foreground font-normal">
          {t`행`}
          <NativeSelect
            className="w-auto [&>select]:h-8"
            value={s.by}
            disabled={busy}
            onChange={(e) =>
              void run({
                by: e.target.value,
                split: s.split === e.target.value ? undefined : (s.split ?? undefined),
              })
            }
          >
            {DIMS.map(([k, l]) => (
              <option key={k} value={k}>
                {tr(l)}
              </option>
            ))}
          </NativeSelect>
        </Label>
        <Label className="text-muted-foreground font-normal">
          {t`세부`}
          <NativeSelect
            className="w-auto [&>select]:h-8"
            value={s.split ?? ''}
            disabled={busy}
            onChange={(e) => void run({ split: e.target.value || undefined })}
          >
            <option value="">{t`없음`}</option>
            {DIMS.filter(([k]) => k !== s.by).map(([k, l]) => (
              <option key={k} value={k}>
                {tr(l)}
              </option>
            ))}
          </NativeSelect>
        </Label>
        <MultiSelect
          label={t`계약 여부`}
          options={[
            { value: 'yes', label: t`계약 단가` },
            { value: 'no', label: t`비계약` },
          ]}
          selected={s.contracted === true ? ['yes'] : s.contracted === false ? ['no'] : []}
          // Both or none picked = no filter.
          onChange={(v) => void run({ contracted: v.length === 1 ? v[0] === 'yes' : undefined })}
          disabled={busy}
        />
      </div>
      <FilterTags filters={s.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <Kpis className="grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
        <Kpi label={t`지출`} value={won(s.total)} sub={yoy(s.change)} />
        <Kpi label={t`전년 동기`} value={won(s.priorTotal)} sub={`${s.prior.from} ~ ${s.prior.to}`} />
        <Kpi label={t`계약 단가 적용`} value={pct(s.contractedShare)} sub={t`RFx·역경매·단가 마스터`} />
        <Kpi label={t`발주`} value={t`${num(s.orders)}건`} sub={t`${num(s.lines)}라인`} />
        <Kpi label={t`협력사`} value={t`${num(s.suppliers)}곳`} />
      </Kpis>
      <UnconvertedNote u={s.unconverted} go={go} busy={busy} />
      {s.by !== 'month' && s.months.length > 1 && (
        <Section title={t`월별 지출`}>
          <SpendChart months={s.months} />
        </Section>
      )}
      {s.rows.length === 0 ? (
        <Empty>{t`조건에 맞는 지출이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{s.byLabel}</TableHead>
              {isItem && <TableHead className="num">{t`수량`}</TableHead>}
              {isItem && <TableHead className="num">{t`평균 단가`}</TableHead>}
              <TableHead className="num">{t`지출`}</TableHead>
              <TableHead>{t`비중`}</TableHead>
              {s.by !== 'month' && <TableHead>ABC</TableHead>}
              <TableHead className="num">{t`전년 대비`}</TableHead>
              <TableHead className="num">{t`계약 단가`}</TableHead>
              <TableHead className="num">{t`발주`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.rows.map((r) => {
              const next = drill(s, r);
              return [
                <TableRow
                  key={r.key}
                  className={next ? 'clickable' : undefined}
                  onClick={next && !busy ? () => void go('analytics_spend', next) : undefined}
                >
                  <TableCell>
                    {r.name}
                    {r.code && <div className="mono">{r.code}</div>}
                  </TableCell>
                  {isItem && (
                    <TableCell className="num nowrap">
                      {num(r.qty, 2)} {r.uom}
                    </TableCell>
                  )}
                  {isItem && <TableCell className="num">{num(r.avgPrice, 2)}</TableCell>}
                  <TableCell className="num nowrap">{won(r.amount)}</TableCell>
                  <TableCell className="nowrap">
                    <ShareBar share={r.share} /> {r.share}%
                    {s.by !== 'month' && <span className="muted">{t` · 누적 ${r.cumShare}%`}</span>}
                  </TableCell>
                  {s.by !== 'month' && (
                    <TableCell>{r.abc ? <Badge tone="neutral">{r.abc}</Badge> : '-'}</TableCell>
                  )}
                  <TableCell className="num nowrap">
                    {r.change === null ? '-' : `${r.change > 0 ? '+' : ''}${r.change}%`}
                  </TableCell>
                  <TableCell className="num">{pct(r.contractedShare)}</TableCell>
                  <TableCell className="num">{num(r.orders)}</TableCell>
                </TableRow>,
                ...(r.children ?? []).map((c) => (
                  <TableRow key={`${r.key}/${c.key}`} className="child">
                    <TableCell>└ {c.name}</TableCell>
                    {isItem && <TableCell />}
                    {isItem && <TableCell />}
                    <TableCell className="num nowrap">{won(c.amount)}</TableCell>
                    <TableCell className="nowrap">
                      <ShareBar share={c.share} /> {c.share}%
                    </TableCell>
                    {s.by !== 'month' && <TableCell />}
                    <TableCell />
                    <TableCell className="num">{pct(c.contractedShare)}</TableCell>
                    <TableCell className="num">{num(c.orders)}</TableCell>
                  </TableRow>
                )),
              ];
            })}
          </TableBody>
        </Table>
      )}
      {s.filters.supplier && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            void go('analytics_supplier', {
              supplier: s.filters.supplier!.id,
              from: s.period.from,
              to: s.period.to,
            })
          }
        >
          {t`${s.filters.supplier.name} 성과 보기`}
        </Button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- savings

function SavingsView({ s, view }: { s: Savings; view: View }) {
  const { busy, go } = useRunner(view);
  const tot = s.totals;
  const pe = s.priceEffect;
  const run = (extra: Query) =>
    go('analytics_savings', { from: s.period.from, to: s.period.to, ...filterArgs(s.filters), ...extra });
  const drillItem = (item: string) =>
    go('analytics_spend', {
      from: s.period.from,
      to: s.period.to,
      ...filterArgs(s.filters),
      item,
      by: 'supplier',
    });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`절감 실적`}</h1>
          <p className="subtitle">{t`${s.period.from} ~ ${s.period.to} · 낙찰된 RFx·역경매 기준`}</p>
        </div>
        <Nav go={go} busy={busy} active="analytics_savings" period={s.period} />
      </div>
      <PeriodBar period={s.period} busy={busy} onApply={(p) => void run(p)} />
      <FilterTags filters={s.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <Kpis className="grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
        <Kpi
          label={t`총 절감`}
          value={won(tot.total)}
          sub={t`${tot.events}건 · ${tot.lines}라인`}
          tone={tot.total > 0 ? 'ok' : 'neutral'}
        />
        <Kpi label={t`원가 절감`} value={won(tot.hard)} sub={t`직전 구매·계약 단가 대비`} />
        <Kpi label={t`원가 회피`} value={won(tot.soft)} sub={t`목표가·1차 견적·기준가 대비`} />
        <Kpi
          label={t`절감률`}
          value={pct(tot.pct)}
          sub={t`낙찰 ${krw(tot.awarded)} / 기준 ${krw(tot.baselineAmount)}`}
        />
        <Kpi
          label={t`단가 효과`}
          value={won(pe.effect)}
          sub={t`가격 지수 ${pe.priceIndex ?? '-'} (직전 1년=100)`}
          tone={pe.effect > 0 ? 'ok' : pe.effect < 0 ? 'warn' : 'neutral'}
        />
      </Kpis>
      {tot.noBaseline > 0 && (
        <Notice tone="info">
          {t`기준 단가(직전 구매·계약 단가·목표가·1차 견적)가 없거나 환율이 없어 절감을 계산하지 못한 라인이 ${tot.noBaseline}개 있습니다.`}
        </Notice>
      )}
      {s.months.length > 1 && (
        <Section title={t`월별 절감 (원가 절감 + 원가 회피)`}>
          <BarChart
            label={t`월별 절감`}
            points={s.months.map((m) => ({
              key: m.month,
              label: monthLabel(m.month),
              value: m.total || null,
              detail: t`원가 절감 ${won(m.hard)} · 회피 ${won(m.soft)}`,
            }))}
            format={(v) => won(v)}
            axisFormat={(v) => krw(v)}
          />
        </Section>
      )}
      <Section title={t`소싱 건별`}>
        {s.events.length === 0 ? (
          <Empty>{t`기간에 낙찰된 RFx·역경매가 없습니다.`}</Empty>
        ) : (
          <Table className="plain" frameClassName={PLAIN_FRAME}>
            <TableHeader>
              <TableRow>
                <TableHead>{t`건`}</TableHead>
                <TableHead>{t`낙찰일`}</TableHead>
                <TableHead>{t`협력사`}</TableHead>
                <TableHead className="num">{t`낙찰액`}</TableHead>
                <TableHead className="num">{t`기준액`}</TableHead>
                <TableHead className="num">{t`절감`}</TableHead>
                <TableHead className="num">{t`절감률`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {s.events.map((e) => (
                <TableRow
                  key={e.eventId}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => openEvent(view, e.event, e.code)}
                  onKeyDown={(ev) => ev.key === 'Enter' && openEvent(view, e.event, e.code)}
                >
                  <TableCell>
                    <span className="mono">{e.code}</span> {e.title}
                    <div className="muted">
                      {t`${e.event === 'rfx' ? 'RFx' : t`역경매`} · ${e.lines}라인`}
                      {e.noBaseline ? t` · 기준 없음 ${e.noBaseline}` : ''}
                    </div>
                  </TableCell>
                  <TableCell className="nowrap">{e.awardedOn}</TableCell>
                  <TableCell>{e.suppliers.join(', ')}</TableCell>
                  <TableCell className="num nowrap">{won(e.awarded)}</TableCell>
                  <TableCell className="num nowrap">{won(e.baselineAmount)}</TableCell>
                  <TableCell className="num nowrap">{won(e.total)}</TableCell>
                  <TableCell className="num">{pct(e.pct)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
      {s.entries.length > 0 && (
        <Section title={t`라인별 절감`}>
          <Table className="plain" frameClassName={PLAIN_FRAME}>
            <TableHeader>
              <TableRow>
                <TableHead>{t`품목`}</TableHead>
                <TableHead>{t`협력사`}</TableHead>
                <TableHead className="num">{t`수량`}</TableHead>
                <TableHead>{t`기준`}</TableHead>
                <TableHead className="num">{t`기준 단가 → 낙찰 단가`}</TableHead>
                <TableHead className="num">{t`절감`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {s.entries.slice(0, 40).map((e) => (
                <TableRow
                  key={`${e.eventId}/${e.item.id}/${e.supplier.id}`}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => openEvent(view, e.event, e.eventCode)}
                  onKeyDown={(ev) => ev.key === 'Enter' && openEvent(view, e.event, e.eventCode)}
                >
                  <TableCell>
                    {e.item.name}
                    <div className="mono">
                      {e.item.code} · {e.eventCode}
                    </div>
                  </TableCell>
                  <TableCell>{e.supplier.name}</TableCell>
                  <TableCell className="num nowrap">
                    {num(e.qty, 2)} {e.item.uom}
                  </TableCell>
                  <TableCell>
                    {e.typeLabel ? (
                      <Badge tone={e.type === 'hard' ? 'ok' : 'info'}>{e.typeLabel}</Badge>
                    ) : (
                      <Badge tone="neutral">{t`기준 없음`}</Badge>
                    )}
                    {e.baselineLabel && <div className="muted">{e.baselineLabel}</div>}
                  </TableCell>
                  <TableCell className="num nowrap">
                    {num(e.baselinePrice, 2)} → {num(e.awardPrice, 2)}{' '}
                    {e.currency !== 'KRW' ? e.currency : ''}
                  </TableCell>
                  <TableCell className="num nowrap">
                    {won(e.savings)}
                    {e.pct !== null && <div className="muted">{e.pct}%</div>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}
      <Section title={t`단가 효과 — 직전 1년(${pe.window.from} ~ ${pe.window.to}) 평균 단가 대비`}>
        <p className="muted">
          {t`비교 가능한 지출 ${won(pe.coveredSpend)} (${pct(pe.coverage)}) · 양수는 예전보다 싸게 산 금액입니다.`}
        </p>
        {pe.items.length === 0 ? (
          <Empty>{t`직전 1년에도 구매한 품목이 없습니다.`}</Empty>
        ) : (
          <Table className="plain" frameClassName={PLAIN_FRAME}>
            <TableHeader>
              <TableRow>
                <TableHead>{t`품목`}</TableHead>
                <TableHead className="num">{t`수량`}</TableHead>
                <TableHead className="num">{t`직전 평균`}</TableHead>
                <TableHead className="num">{t`이번 평균`}</TableHead>
                <TableHead className="num">{t`변동`}</TableHead>
                <TableHead className="num">{t`효과`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pe.items.map((r) => (
                <TableRow
                  key={r.item.id}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => !busy && void drillItem(r.item.id)}
                  onKeyDown={(ev) => ev.key === 'Enter' && !busy && void drillItem(r.item.id)}
                >
                  <TableCell>
                    {r.item.name}
                    <div className="mono">{r.item.code}</div>
                  </TableCell>
                  <TableCell className="num nowrap">
                    {num(r.qty, 2)} {r.item.uom}
                  </TableCell>
                  <TableCell className="num">{num(r.prevAvg, 2)}</TableCell>
                  <TableCell className="num">{num(r.avg, 2)}</TableCell>
                  <TableCell
                    className={`num ${r.change === null ? '' : r.change > 0 ? 'up' : r.change < 0 ? 'down' : ''}`}
                  >
                    {r.change === null
                      ? '-'
                      : `${r.change > 0 ? '▲ +' : r.change < 0 ? '▼ ' : ''}${r.change}%`}
                  </TableCell>
                  <TableCell className="num nowrap">{won(r.effect)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
      {s.suppliers.length > 0 && (
        <Section title={t`협력사별 절감`}>
          <Table className="plain wrap-rows" frameClassName={PLAIN_FRAME}>
            <TableBody>
              {s.suppliers.map((r) => (
                <TableRow key={r.supplier.id}>
                  <TableCell>
                    <Button
                      variant="link"
                      className="h-auto p-0 text-left whitespace-normal"
                      disabled={busy}
                      onClick={() =>
                        void go('analytics_supplier', {
                          supplier: r.supplier.id,
                          from: s.period.from,
                          to: s.period.to,
                        })
                      }
                    >
                      {r.supplier.name}
                    </Button>
                  </TableCell>
                  <TableCell className="num nowrap">{won(r.total)}</TableCell>
                  <TableCell className="muted nowrap">
                    {t`원가 절감 ${krw(r.hard)} · 회피 ${krw(r.soft)} · ${r.events}건`}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- delivery

const PERF_DIMS: Array<[PerfDim, string]> = [
  ['supplier', msg('협력사')],
  ['category', msg('대분류')],
  ['item', msg('품목')],
  ['month', msg('월')],
];

function DeliveryTable({
  rows,
  by,
  busy,
  onSupplier,
}: {
  rows: PerfRow[];
  by: PerfDim;
  busy: boolean;
  onSupplier?: (id: string) => void;
}) {
  if (!rows.length) return <Empty>{t`기간에 납기가 든 발주 라인이 없습니다.`}</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{tr(PERF_DIMS.find(([k]) => k === by)?.[1])}</TableHead>
          <TableHead className="num">{t`납기 준수`}</TableHead>
          <TableHead className="num">{t`정시 / 측정`}</TableHead>
          <TableHead className="num">{t`지연`}</TableHead>
          <TableHead className="num">{t`평균 지연일`}</TableHead>
          <TableHead className="num">{t`도래 전`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow
            key={r.key}
            className={by === 'supplier' && onSupplier ? 'clickable' : undefined}
            onClick={by === 'supplier' && onSupplier && !busy ? () => onSupplier(r.key) : undefined}
          >
            <TableCell>
              {by === 'supplier' && onSupplier ? <strong>{r.name}</strong> : r.name}
              {r.code && <div className="mono">{r.code}</div>}
            </TableCell>
            <TableCell className="num">{pct(r.otd)}</TableCell>
            <TableCell className="num">
              {r.onTime} / {r.measured}
            </TableCell>
            <TableCell className="num">{r.late || '-'}</TableCell>
            <TableCell className="num">{r.avgDaysLate === null ? '-' : t`${r.avgDaysLate}일`}</TableCell>
            <TableCell className="num">{r.pending || '-'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function OverdueTable({ rows, view }: { rows: Overdue[]; view: View }) {
  if (!rows.length) return <Empty>{t`현재 납기가 지난 미입고 라인이 없습니다.`}</Empty>;
  return (
    <Table className="plain" frameClassName={PLAIN_FRAME}>
      <TableHeader>
        <TableRow>
          <TableHead>{t`발주`}</TableHead>
          <TableHead>{t`협력사`}</TableHead>
          <TableHead>{t`품목`}</TableHead>
          <TableHead className="num">{t`미입고`}</TableHead>
          <TableHead>{t`납기`}</TableHead>
          <TableHead className="num">{t`지연`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((l) => (
          <TableRow
            key={`${l.poId}/${l.lineNo}`}
            className="clickable"
            tabIndex={0}
            onClick={() => openPo(view, l.poCode)}
            onKeyDown={(e) => e.key === 'Enter' && openPo(view, l.poCode)}
          >
            <TableCell className="mono nowrap">
              {l.poCode}-{l.lineNo}
            </TableCell>
            <TableCell>{l.supplier.name}</TableCell>
            <TableCell>{l.item.name}</TableCell>
            <TableCell className="num nowrap">
              {num(l.open, 2)} {l.item.uom}
            </TableCell>
            <TableCell className="nowrap">{l.due}</TableCell>
            <TableCell className="num">
              <Badge tone={l.daysLate > 7 ? 'bad' : 'warn'}>{t`${l.daysLate}일`}</Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function DeliveryView({ d, view }: { d: Delivery; view: View }) {
  const { busy, go } = useRunner(view);
  const run = (extra: Query) =>
    go('analytics_performance', {
      metric: 'delivery',
      from: d.period.from,
      to: d.period.to,
      by: d.by,
      ...filterArgs(d.filters),
      ...extra,
    });
  rememberList('analytics_performance', {
    metric: 'delivery',
    from: d.period.from,
    to: d.period.to,
    by: d.by,
    ...filterArgs(d.filters),
  });
  const tot = d.totals;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`납기 준수율 (OTD)`}</h1>
          <p className="subtitle">
            {t`${d.period.from} ~ ${d.period.to} · 확정 납기(없으면 요청 납기) + ${d.graceDays}일 안에 전량 입고되면 정시`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="delivery" period={d.period} spend={d.can?.spend ?? true} />
      </div>
      <PeriodBar period={d.period} busy={busy} onApply={(p) => void run(p)} />
      <FilterTags filters={d.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <Kpis className="grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
        <Kpi
          label={t`납기 준수율`}
          value={pct(tot.otd)}
          tone={vsTarget(tot.otd, d.target)}
          sub={targetNote(tot.otd, d.target, '%')}
        />
        <Kpi label={t`정시 / 측정`} value={`${num(tot.onTime)} / ${num(tot.measured)}`} sub={t`라인`} />
        <Kpi
          label={t`지연`}
          value={t`${num(tot.late)}라인`}
          sub={tot.avgDaysLate === null ? undefined : t`평균 ${tot.avgDaysLate}일`}
          tone={tot.late ? 'warn' : 'neutral'}
        />
        <Kpi label={t`도래 전`} value={t`${num(tot.pending)}라인`} sub={t`미입고·납기 전`} />
        <Kpi
          label={t`현재 지연 라인`}
          value={num(d.overdue.length)}
          tone={d.overdue.length ? 'warn' : 'ok'}
        />
      </Kpis>
      <Section title={t`월별 납기 준수율`}>
        <OtdChart months={d.months} target={d.target} />
      </Section>
      <Segments
        label={t`집계 단위`}
        value={d.by}
        options={PERF_DIMS.map(([k, l]) => [k, t`${tr(l)}별`])}
        busy={busy}
        onChange={(k) => void run({ by: k })}
      />
      <DeliveryTable
        rows={d.rows}
        by={d.by}
        busy={busy}
        onSupplier={(id) =>
          void go('analytics_supplier', { supplier: id, from: d.period.from, to: d.period.to })
        }
      />
      <Section title={t`현재 납기 경과 미입고 라인`}>
        <OverdueTable rows={d.overdue} view={view} />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- quality

function QualityTable({
  rows,
  by,
  busy,
  onSupplier,
}: {
  rows: QualityRow[];
  by: PerfDim;
  busy: boolean;
  onSupplier?: (id: string) => void;
}) {
  if (!rows.length) return <Empty>{t`기간에 입고·검사·NCR이 없습니다.`}</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{tr(PERF_DIMS.find(([k]) => k === by)?.[1])}</TableHead>
          <TableHead className="num">PPM</TableHead>
          <TableHead className="num">{t`입고 / 불합격`}</TableHead>
          <TableHead className="num">{t`로트 합격률`}</TableHead>
          <TableHead className="num">NCR</TableHead>
          <TableHead className="num">{t`클레임`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow
            key={r.key}
            className={by === 'supplier' && onSupplier ? 'clickable' : undefined}
            onClick={by === 'supplier' && onSupplier && !busy ? () => onSupplier(r.key) : undefined}
          >
            <TableCell>
              {by === 'supplier' && onSupplier ? <strong>{r.name}</strong> : r.name}
              {r.code && <div className="mono">{r.code}</div>}
            </TableCell>
            <TableCell className="num">{num(r.ppm)}</TableCell>
            <TableCell className="num nowrap">
              {num(r.received)} / {num(r.rejected)}
            </TableCell>
            <TableCell className="num">
              {pct(r.lar)}
              {r.lots > 0 && (
                <div className="muted">
                  {r.lotsAccepted}/{r.lots}
                </div>
              )}
            </TableCell>
            <TableCell className="num">{r.ncrs || '-'}</TableCell>
            <TableCell className="num nowrap">{r.claims ? won(r.claims) : '-'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function QualityView({ q, view }: { q: Quality; view: View }) {
  const { busy, go } = useRunner(view);
  const run = (extra: Query) =>
    go('analytics_performance', {
      metric: 'quality',
      from: q.period.from,
      to: q.period.to,
      by: q.by,
      ...filterArgs(q.filters),
      ...extra,
    });
  rememberList('analytics_performance', {
    metric: 'quality',
    from: q.period.from,
    to: q.period.to,
    by: q.by,
    ...filterArgs(q.filters),
  });
  const tot = q.totals;
  const maxDefect = Math.max(1, ...q.defectTypes.map((d) => d.count));
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`품질 지표`}</h1>
          <p className="subtitle">
            {t`${q.period.from} ~ ${q.period.to} · 입고 불량률(PPM), 수입검사 로트 합격률, 부적합(NCR)`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="quality" period={q.period} spend={q.can?.spend ?? true} />
      </div>
      <PeriodBar period={q.period} busy={busy} onApply={(p) => void run(p)} />
      <FilterTags filters={q.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <Kpis className="grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
        <Kpi
          label={t`입고 불량 PPM`}
          value={num(tot.ppm)}
          tone={vsTarget(tot.ppm, q.targets.ppm, true)}
          sub={targetNote(tot.ppm, q.targets.ppm, '', true)}
        />
        <Kpi
          label={t`로트 합격률`}
          value={pct(tot.lar)}
          tone={vsTarget(tot.lar, q.targets.lar)}
          sub={`${tot.lotsAccepted}/${tot.lots} · ${targetNote(tot.lar, q.targets.lar, '%')}`}
        />
        <Kpi label={t`입고 수량`} value={num(tot.received)} sub={t`불합격 ${num(tot.rejected)}`} />
        <Kpi label={t`부적합(NCR)`} value={t`${num(tot.ncrs)}건`} />
        <Kpi label={t`클레임`} value={won(tot.claims)} />
      </Kpis>
      <div className="two-col">
        <Section title={t`월별 입고 불량 PPM`}>
          <PpmChart months={q.months} target={q.targets.ppm} />
        </Section>
        <Section title={t`불량 유형 (NCR)`}>
          {q.defectTypes.length === 0 ? (
            <Empty>{t`기간에 NCR이 없습니다.`}</Empty>
          ) : (
            <Table className="plain" frameClassName={PLAIN_FRAME}>
              <TableBody>
                {q.defectTypes.map((d) => (
                  <TableRow key={d.type}>
                    <TableCell>{d.label}</TableCell>
                    <TableCell className="nowrap">
                      <ShareBar share={(d.count / maxDefect) * 100} />
                    </TableCell>
                    <TableCell className="num">{t`${d.count}건`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>
      <Segments
        label={t`집계 단위`}
        value={q.by}
        options={PERF_DIMS.map(([k, l]) => [k, t`${tr(l)}별`])}
        busy={busy}
        onChange={(k) => void run({ by: k })}
      />

      <QualityTable
        rows={q.rows}
        by={q.by}
        busy={busy}
        onSupplier={(id) =>
          void go('analytics_supplier', { supplier: id, from: q.period.from, to: q.period.to })
        }
      />
    </>
  );
}

// ---------------------------------------------------------------- supplier

function SupplierView({ s, view }: { s: SupplierReport; view: View }) {
  const { busy, go } = useRunner(view);
  const d = s.delivery.totals;
  const q = s.quality.totals;
  const p = { from: s.period.from, to: s.period.to };
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">
            {s.supplier.name} <span className="mono">{s.supplier.code}</span>
          </h1>
          <p className="subtitle">
            {t`협력사 성과 · ${s.period.from} ~ ${s.period.to}`}
            {s.supplier.grade ? t` · 등급 ${s.supplier.grade}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <BackToList
            go={go}
            busy={busy}
            tool="analytics_performance"
            args={{ ...p, metric: 'delivery', by: 'supplier' }}
          />
          <Nav go={go} busy={busy} active="analytics_supplier" period={s.period} spend={s.can.spend} />
        </div>
      </div>
      <PeriodBar
        period={s.period}
        busy={busy}
        onApply={(np) => void go('analytics_supplier', { supplier: s.supplier.id, ...np })}
      />
      <Kpis className="grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
        {s.spend && (
          <Kpi
            label={t`지출`}
            value={won(s.spend.total)}
            sub={yoy(s.spend.change)}
            disabled={busy}
            onClick={() => void go('analytics_spend', { ...p, supplier: s.supplier.id, by: 'item' })}
          />
        )}
        {s.spend && (
          <Kpi
            label={t`계약 단가 적용`}
            value={pct(s.spend.contractedShare)}
            sub={t`발주 ${s.spend.orders}건`}
          />
        )}
        {s.savings && (
          <Kpi label={t`소싱 절감`} value={won(s.savings.total)} sub={t`${s.savings.events}건`} />
        )}
        <Kpi
          label={t`납기 준수율`}
          value={pct(d.otd)}
          tone={vsTarget(d.otd, s.targets.otd)}
          sub={`${d.onTime}/${d.measured} · ${targetNote(d.otd, s.targets.otd, '%')}`}
        />
        <Kpi
          label={t`입고 불량 PPM`}
          value={num(q.ppm)}
          tone={vsTarget(q.ppm, s.targets.ppm, true)}
          sub={targetNote(q.ppm, s.targets.ppm, '', true)}
        />
        <Kpi
          label={t`로트 합격률`}
          value={pct(q.lar)}
          tone={vsTarget(q.lar, s.targets.lar)}
          sub={`${q.lotsAccepted}/${q.lots}`}
        />
        <Kpi
          label={t`부적합(NCR)`}
          value={t`${num(q.ncrs)}건`}
          sub={q.claims ? t`클레임 ${won(q.claims)}` : undefined}
        />
      </Kpis>
      <div className="two-col">
        {s.spend && (
          <Section title={t`월별 지출`}>
            <SpendChart months={s.spend.months} />
          </Section>
        )}
        <Section title={t`월별 납기 준수율`}>
          <OtdChart months={s.delivery.months} target={s.targets.otd} />
        </Section>
        <Section title={t`월별 입고 불량 PPM`}>
          <PpmChart months={s.quality.months} target={s.targets.ppm} />
        </Section>
      </div>
      {s.spend && s.spend.items.length > 0 && (
        <Section title={t`품목별 지출`}>
          <RankTable
            rows={s.spend.items}
            busy={busy}
            onPick={(r) => void go('analytics_spend', { ...p, item: r.key, by: 'supplier' })}
          />
        </Section>
      )}
      <Section title={t`품목별 납기`}>
        <DeliveryTable rows={s.delivery.rows} by="item" busy={busy} />
      </Section>
      <Section title={t`품목별 품질`}>
        <QualityTable rows={s.quality.rows} by="item" busy={busy} />
      </Section>
      <Section title={t`현재 납기 경과 미입고 라인`}>
        <OverdueTable rows={s.delivery.overdue} view={view} />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- exchange rates

function FxView({ fx, view }: { fx: Fx; view: View }) {
  const { busy, go, setNotice } = useRunner(view);
  const first = fx.currencies.find((c) => c.missing) ?? fx.currencies[0];
  const [currency, setCurrency] = useState(first?.code ?? '');
  const [validFrom, setValidFrom] = useState(today());
  const [rateText, setRateText] = useState('');
  const [source, setSource] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  /** The currency whose detail (rate history) is open; null: the currency list. */
  const [picked, setPicked] = useState<string | null>(null);
  const pickedCurrency = picked ? fx.currencies.find((c) => c.code === picked) : undefined;
  const history = picked ? fx.rates.filter((r) => r.currency === picked) : [];
  const open = (code: string | null) => {
    setPicked(code);
    setConfirmId(null);
    if (code) setCurrency(code);
  };
  const rateValue = Number(rateText.replaceAll(',', ''));
  const valid = currency && validFrom && rateText && Number.isFinite(rateValue) && rateValue > 0;
  const missing = fx.currencies.filter((c) => c.missing);
  // Rates are set and deleted by tools a read-only connection does not have.
  const editable = !readOnlyConnection();
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">
            {pickedCurrency ? `${pickedCurrency.code} ${pickedCurrency.name}` : t`환율`}
          </h1>
          <p className="subtitle">
            {pickedCurrency
              ? pickedCurrency.latest
                ? t`최신 ${num(pickedCurrency.latest.rate, 4)}원 · ${pickedCurrency.latest.validFrom}부터`
                : t`등록된 환율이 없습니다.`
              : t`분석용 환율 (1 단위당 원화) · 발주일·입고일에 유효한 환율로 환산`}
          </p>
        </div>
        {picked ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => open(null)}>
            <ArrowLeft />
            {t`목록`}
          </Button>
        ) : (
          <Nav go={go} busy={busy} active="fx_rate_list" />
        )}
      </div>
      {!picked && missing.length > 0 && (
        <Notice tone="error">
          {t`발주에 쓰였지만 환율이 없는 통화: ${missing.map((c) => c.code).join(', ')} — 이 통화의 금액은 지출·절감 합계에서 빠집니다.`}
        </Notice>
      )}
      {editable && (
        <Section title={t`환율 등록`}>
          <div className="row">
            <NativeSelect
              className={picked ? 'hidden' : 'w-auto [&>select]:h-8'}
              aria-label={t`통화`}
              value={currency}
              disabled={busy}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {fx.currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} {c.name}
                </option>
              ))}
            </NativeSelect>
            <Input
              className="h-8 w-auto"
              type="date"
              aria-label={t`적용 시작일`}
              value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)}
            />
            <Input
              className="h-8 w-36"
              inputMode="decimal"
              aria-label={t`1 단위당 원화`}
              placeholder={t`1 단위당 원화`}
              value={rateText}
              onChange={(e) => setRateText(e.target.value)}
            />
            <Input
              className="h-8 w-auto min-w-0 flex-1"
              aria-label={t`출처`}
              placeholder={t`출처 (선택)`}
              value={source}
              onChange={(e) => setSource(e.target.value)}
            />
            <Button
              size="sm"
              disabled={busy || !valid}
              onClick={async () => {
                const next = await go('fx_rate_set', {
                  currency,
                  validFrom,
                  rate: rateValue,
                  source: source.trim() || null,
                });
                if (next) {
                  setRateText('');
                  setSource('');
                  setNotice(t`${currency} ${num(rateValue, 4)}원 (${validFrom}부터) 등록했습니다.`);
                  await view.informModel(
                    t`사용자가 환율을 등록했습니다: ${currency} ${rateValue}원, ${validFrom}부터.`,
                  );
                }
              }}
            >
              {tx('action')`등록`}
            </Button>
          </div>
          <p className="muted">{t`같은 통화·적용일이 있으면 덮어씁니다. 다음 적용일 전까지 유효합니다.`}</p>
        </Section>
      )}
      {!picked && (
        <Section title={t`통화별 최신 환율`}>
          <Table className="plain wrap-rows" frameClassName={PLAIN_FRAME}>
            <TableBody>
              {fx.currencies.map((c) => (
                <TableRow key={c.code} className="clickable" onClick={() => !busy && open(c.code)}>
                  <TableCell className="mono">{c.code}</TableCell>
                  <TableCell>{c.name}</TableCell>
                  <TableCell className="num">{c.latest ? t`${num(c.latest.rate, 4)}원` : '-'}</TableCell>
                  <TableCell className="muted">{c.latest ? t`${c.latest.validFrom}부터` : ''}</TableCell>
                  <TableCell>
                    {c.missing ? (
                      <Badge tone="bad">{t`! 환율 없음 · 발주 사용 중`}</Badge>
                    ) : c.usedInOrders ? (
                      <Badge tone="ok">{t`발주 사용 중`}</Badge>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}
      {picked && (
        <Section title={t`등록 이력`}>
          {history.length === 0 ? (
            <Empty>{t`등록된 환율이 없습니다.`}</Empty>
          ) : (
            <Table className="plain" frameClassName={PLAIN_FRAME}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t`통화`}</TableHead>
                  <TableHead>{t`적용일`}</TableHead>
                  <TableHead className="num">{t`환율`}</TableHead>
                  <TableHead>{t`출처`}</TableHead>
                  <TableHead>{tx('by')`등록`}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="mono">{r.currency}</TableCell>
                    <TableCell>{r.validFrom}</TableCell>
                    <TableCell className="num">{num(r.rate, 4)}</TableCell>
                    <TableCell>{r.source ?? '-'}</TableCell>
                    <TableCell className="muted">{r.createdBy ?? '-'}</TableCell>
                    <TableCell className="nowrap">
                      {!editable ? null : confirmId === r.id ? (
                        <span className="row">
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              const next = await go('fx_rate_delete', { id: r.id });
                              setConfirmId(null);
                              if (next) {
                                setNotice(t`${r.currency} ${r.validFrom} 환율을 삭제했습니다.`);
                                await view.informModel(
                                  t`사용자가 환율 ${r.currency} ${r.validFrom}을 삭제했습니다.`,
                                );
                              }
                            }}
                          >
                            {t`삭제 확인`}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => setConfirmId(null)}
                          >
                            {tx('verb')`취소`}
                          </Button>
                        </span>
                      ) : (
                        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmId(r.id)}>
                          {t`삭제`}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AnalyticsApp />
  </StrictMode>,
);
