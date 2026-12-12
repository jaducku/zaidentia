import { createContext, StrictMode, useContext, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { Badge, Loading } from '../shared/ui.js';
import '../shared/styles.css';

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

const krw = (n: number | null | undefined) => {
  if (n === null || n === undefined) return '-';
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a >= 1e8) return `${sign}${(a / 1e8).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억`;
  if (a >= 1e4) return `${sign}${Math.round(a / 1e4).toLocaleString('ko-KR')}만`;
  return `${sign}${Math.round(a).toLocaleString('ko-KR')}`;
};
const won = (n: number | null | undefined) => (n === null || n === undefined ? '-' : `${krw(n)}원`);
const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '-' : n.toLocaleString('ko-KR', { maximumFractionDigits: digits });
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '-' : `${n}%`);
const monthLabel = (m: string) => `${Number(m.slice(5, 7))}월`;
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : '요청을 처리하지 못했습니다.';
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
    ? `목표 ${target}${unit}`
    : (lowerIsBetter ? v <= target : v >= target)
      ? `✓ 목표 ${target}${unit} 달성`
      : `! 목표 ${target}${unit} 미달`;
const yoy = (n: number | null) =>
  n === null ? '전년 동기 실적 없음' : `전년 동기 대비 ${n > 0 ? '+' : ''}${n}%`;

type View = ReturnType<typeof useSrmView<ViewData>>;
const NoticeContext = createContext<(notice: string | null) => void>(() => {});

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
  if (!data) return error ? <div className="app notice error">{error}</div> : <Loading />;
  return (
    <NoticeContext.Provider value={setNotice}>
      <main className="app">
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {notice && !error && <div className="notice success">{notice}</div>}
        {data.kind === 'overview' && <OverviewView o={data.overview} view={view} />}
        {data.kind === 'spend' && <SpendView s={data.spend} view={view} />}
        {data.kind === 'savings' && <SavingsView s={data.savings} view={view} />}
        {data.kind === 'delivery' && <DeliveryView d={data.delivery} view={view} />}
        {data.kind === 'quality' && <QualityView q={data.quality} view={view} />}
        {data.kind === 'supplier' && <SupplierView s={data.supplier} view={view} />}
        {data.kind === 'fx' && <FxView key={data.fx.rates.length} fx={data.fx} view={view} />}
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
  go: (t: string, a: Query) => unknown;
  busy: boolean;
  active: string;
  period?: Period;
  /** Whether the user may see spend and savings (analytics:spend). */
  spend?: boolean;
}) {
  const p = period ? { from: period.from, to: period.to } : {};
  const items: Array<[string, string, Query]> = [
    ['analytics_overview', '현황', p],
    ['analytics_spend', '지출', p],
    ['analytics_savings', '절감', p],
    ['analytics_delivery', '납기', p],
    ['analytics_quality', '품질', p],
    ['fx_rate_list', '환율', {}],
  ];
  return (
    <div className="row">
      {items
        .filter(([tool]) => tool !== active)
        .filter(([tool]) => spend || (tool !== 'analytics_spend' && tool !== 'analytics_savings'))
        .map(([tool, label, args]) => (
          <button
            key={tool}
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void go(tool, args)}
          >
            {label}
          </button>
        ))}
    </div>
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
    ['올해', { from: `${y}-01-01`, to: now }],
    ['최근 12개월', { from: monthStart(now, 11), to: now }],
    ['작년', { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }],
  ];
  return (
    <div className="period">
      {presets.map(([label, p]) => (
        <button
          key={label}
          type="button"
          className="chip"
          aria-pressed={p.from === period.from && p.to === period.to}
          disabled={busy}
          onClick={() => onApply(p)}
        >
          {label}
        </button>
      ))}
      <input
        type="date"
        aria-label="시작일"
        value={from}
        max={to}
        onChange={(e) => setFrom(e.target.value)}
      />
      <span className="muted">~</span>
      <input type="date" aria-label="종료일" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
      <button
        type="button"
        className="btn"
        disabled={busy || !from || !to || (from === period.from && to === period.to)}
        onClick={() => onApply({ from, to })}
      >
        조회
      </button>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone = 'neutral',
  onClick,
  busy,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: Tone;
  onClick?: () => void;
  busy?: boolean;
}) {
  const body = (
    <>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className={`kpi ${tone}`} disabled={busy} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={`kpi ${tone}`}>{body}</div>
  );
}

function FilterTags({ filters, onRemove }: { filters: Filters; onRemove: (k: keyof Filters) => void }) {
  const entries = (['supplier', 'category', 'item'] as const).filter((k) => filters[k]);
  if (!entries.length) return null;
  const label = { supplier: '협력사', category: '분류', item: '품목' };
  return (
    <div className="tags">
      {entries.map((k) => (
        <span key={k} className="tag">
          {label[k]}: {filters[k]!.name}{' '}
          <button
            type="button"
            className="link"
            aria-label={`${label[k]} 필터 해제`}
            onClick={() => onRemove(k)}
          >
            ✕
          </button>
        </span>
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
  go: (t: string, a: Query) => unknown;
  busy: boolean;
}) {
  if (!u.length) return null;
  return (
    <div className="notice info">
      환율이 없어 합계에서 빠진 외화 금액이 있습니다:{' '}
      {u.map((x) => `${x.currency} ${num(x.amount, 2)} (${x.lines}라인)`).join(', ')}.{' '}
      <button type="button" className="link" disabled={busy} onClick={() => void go('fx_rate_list', {})}>
        환율 등록
      </button>
    </div>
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
  for (let t = lo; t <= hi + step / 1000; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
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
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end">
              {axisFormat(t)}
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
                aria-label={`${p.label} ${p.value === null ? '데이터 없음' : format(p.value)}`}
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
              {targetLabel ?? `목표 ${format(target)}`}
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
          <strong>{hovered.value === null ? '데이터 없음' : format(hovered.value)}</strong>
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
      label="월별 지출"
      points={months.map((m) => ({ key: m.month, label: monthLabel(m.month), value: m.amount }))}
      format={(v) => won(v)}
      axisFormat={(v) => krw(v)}
    />
  );
}

function OtdChart({ months, target }: { months: Array<PerfTotals & { month: string }>; target: number }) {
  return (
    <BarChart
      label="월별 납기 준수율"
      domain={[0, 100]}
      target={target}
      points={months.map((m) => ({
        key: m.month,
        label: monthLabel(m.month),
        value: m.otd,
        detail: m.measured
          ? `정시 ${m.onTime} / ${m.measured}라인${m.late ? ` · 지연 ${m.late}` : ''}`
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
      label="월별 PPM"
      target={target}
      points={months.map((m) => ({
        key: m.month,
        label: monthLabel(m.month),
        value: m.ppm,
        detail: m.received ? `입고 ${num(m.received)} · 불합격 ${num(m.rejected)}` : undefined,
      }))}
      format={(v) => `${num(v)} PPM`}
      axisFormat={(v) => num(v)}
      targetLabel={`목표 ${num(target)}`}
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
          <h1 className="title">구매 성과 현황</h1>
          <p className="subtitle">
            {o.period.from} ~ {o.period.to} · 기준 통화 원화
          </p>
        </div>
        <Nav go={go} busy={busy} active="analytics_overview" period={o.period} spend={o.can.spend} />
      </div>
      <PeriodBar period={o.period} busy={busy} onApply={(np) => void go('analytics_overview', np)} />
      <div className="kpis wide">
        {o.spend && (
          <Kpi
            label="지출 (발주 기준)"
            value={won(o.spend.total)}
            sub={yoy(o.spend.change)}
            busy={busy}
            onClick={() => void go('analytics_spend', p)}
          />
        )}
        {o.spend && (
          <Kpi
            label="계약 단가 적용"
            value={pct(o.spend.contractedShare)}
            tone={vsTarget(o.spend.contractedShare, o.targets.contracted ?? 80)}
            sub={targetNote(o.spend.contractedShare, o.targets.contracted ?? 80, '%')}
            busy={busy}
            onClick={() => void go('analytics_spend', { ...p, by: 'source' })}
          />
        )}
        {o.savings && (
          <Kpi
            label="소싱 절감"
            value={won(o.savings.total)}
            sub={`원가 절감 ${krw(o.savings.hard)} · 회피 ${krw(o.savings.soft)}`}
            busy={busy}
            onClick={() => void go('analytics_savings', p)}
          />
        )}
        <Kpi
          label="납기 준수율"
          value={pct(o.delivery.otd)}
          tone={vsTarget(o.delivery.otd, o.targets.otd)}
          sub={targetNote(o.delivery.otd, o.targets.otd, '%')}
          busy={busy}
          onClick={() => void go('analytics_delivery', p)}
        />
        <Kpi
          label="현재 지연 라인"
          value={num(o.delivery.overdue)}
          tone={o.delivery.overdue ? 'warn' : 'ok'}
          sub="납기 경과·미입고"
          busy={busy}
          onClick={() => void go('analytics_delivery', p)}
        />
        <Kpi
          label="입고 불량 PPM"
          value={num(o.quality.ppm)}
          tone={vsTarget(o.quality.ppm, o.targets.ppm, true)}
          sub={targetNote(o.quality.ppm, o.targets.ppm, '', true)}
          busy={busy}
          onClick={() => void go('analytics_quality', p)}
        />
        <Kpi
          label="로트 합격률"
          value={pct(o.quality.lar)}
          tone={vsTarget(o.quality.lar, o.targets.lar)}
          sub={targetNote(o.quality.lar, o.targets.lar, '%')}
          busy={busy}
          onClick={() => void go('analytics_quality', p)}
        />
        <Kpi
          label="부적합(NCR)"
          value={`${num(o.quality.ncrs)}건`}
          sub={o.quality.claims ? `클레임 ${won(o.quality.claims)}` : undefined}
        />
      </div>
      {o.spend && <UnconvertedNote u={o.spend.unconverted} go={go} busy={busy} />}
      <div className="two-col">
        {o.spend && (
          <div className="section">
            <h3>월별 지출</h3>
            <SpendChart months={o.spend.months} />
          </div>
        )}
        <div className="section">
          <h3>월별 납기 준수율</h3>
          <OtdChart months={o.delivery.months} target={o.targets.otd} />
        </div>
        <div className="section">
          <h3>월별 입고 불량 PPM</h3>
          <PpmChart months={o.quality.months} target={o.targets.ppm} />
        </div>
      </div>
      {o.spend && (
        <div className="two-col">
          <div className="section">
            <h3>지출 상위 협력사</h3>
            <RankTable
              rows={o.spend.topSuppliers}
              busy={busy}
              onPick={(r) => void go('analytics_supplier', { supplier: r.key, ...p })}
            />
          </div>
          <div className="section">
            <h3>지출 상위 대분류</h3>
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
          </div>
        </div>
      )}
      {!o.can.spend && (
        <p className="muted">지출·절감 지표는 '지출·절감 분석 조회' 권한이 있는 사용자에게만 표시됩니다.</p>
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
  if (!rows.length) return <div className="empty">지출이 없습니다.</div>;
  return (
    <table className="plain">
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>
              {r.key === 'other' ? (
                r.name
              ) : (
                <button type="button" className="link" disabled={busy} onClick={() => onPick(r)}>
                  {r.name}
                </button>
              )}
            </td>
            <td className="num nowrap">{won(r.amount)}</td>
            <td className="nowrap">
              <ShareBar share={r.share} /> <span className="muted">{r.share}%</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------- spend

const DIMS: Array<[Dim, string]> = [
  ['supplier', '협력사'],
  ['category', '대분류'],
  ['subcategory', '품목 분류'],
  ['item', '품목'],
  ['month', '월'],
  ['buyer', '구매 담당'],
  ['source', '발주 근거'],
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
          <h1 className="title">지출 분석</h1>
          <p className="subtitle">
            {s.basisLabel} · {s.period.from} ~ {s.period.to} · {s.byLabel}별
            {s.splitLabel ? ` × ${s.splitLabel}` : ''}
          </p>
        </div>
        <Nav go={go} busy={busy} active="analytics_spend" period={s.period} />
      </div>
      <PeriodBar period={s.period} busy={busy} onApply={(p) => void run(p)} />
      <div className="toolbar row">
        <div className="chips">
          {(['ordered', 'received'] as const).map((b) => (
            <button
              key={b}
              type="button"
              className="chip"
              aria-pressed={s.basis === b}
              disabled={busy}
              onClick={() => void run({ basis: b })}
            >
              {b === 'ordered' ? '발주 기준' : '입고 기준'}
            </button>
          ))}
        </div>
        <label className="row">
          <span className="muted">행</span>
          <select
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
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="row">
          <span className="muted">세부</span>
          <select
            value={s.split ?? ''}
            disabled={busy}
            onChange={(e) => void run({ split: e.target.value || undefined })}
          >
            <option value="">없음</option>
            {DIMS.filter(([k]) => k !== s.by).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <div className="chips">
          {(
            [
              ['전체', undefined],
              ['계약 단가', true],
              ['비계약', false],
            ] as const
          ).map(([l, v]) => (
            <button
              key={l}
              type="button"
              className="chip"
              aria-pressed={(s.contracted ?? undefined) === v}
              disabled={busy}
              onClick={() => void run({ contracted: v })}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <FilterTags filters={s.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <div className="kpis wide">
        <Kpi label="지출" value={won(s.total)} sub={yoy(s.change)} />
        <Kpi label="전년 동기" value={won(s.priorTotal)} sub={`${s.prior.from} ~ ${s.prior.to}`} />
        <Kpi label="계약 단가 적용" value={pct(s.contractedShare)} sub="RFx·역경매·단가 마스터" />
        <Kpi label="발주" value={`${num(s.orders)}건`} sub={`${num(s.lines)}라인`} />
        <Kpi label="협력사" value={`${num(s.suppliers)}곳`} />
      </div>
      <UnconvertedNote u={s.unconverted} go={go} busy={busy} />
      {s.by !== 'month' && s.months.length > 1 && (
        <div className="section">
          <h3>월별 지출</h3>
          <SpendChart months={s.months} />
        </div>
      )}
      {s.rows.length === 0 ? (
        <div className="empty">조건에 맞는 지출이 없습니다.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{s.byLabel}</th>
                {isItem && <th className="num">수량</th>}
                {isItem && <th className="num">평균 단가</th>}
                <th className="num">지출</th>
                <th>비중</th>
                {s.by !== 'month' && <th>ABC</th>}
                <th className="num">전년 대비</th>
                <th className="num">계약 단가</th>
                <th className="num">발주</th>
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r) => {
                const next = drill(s, r);
                return [
                  <tr
                    key={r.key}
                    className={next ? 'clickable' : undefined}
                    onClick={next && !busy ? () => void go('analytics_spend', next) : undefined}
                  >
                    <td>
                      {r.name}
                      {r.code && <div className="mono">{r.code}</div>}
                    </td>
                    {isItem && (
                      <td className="num nowrap">
                        {num(r.qty, 2)} {r.uom}
                      </td>
                    )}
                    {isItem && <td className="num">{num(r.avgPrice, 2)}</td>}
                    <td className="num nowrap">{won(r.amount)}</td>
                    <td className="nowrap">
                      <ShareBar share={r.share} /> {r.share}%
                      {s.by !== 'month' && <span className="muted"> · 누적 {r.cumShare}%</span>}
                    </td>
                    {s.by !== 'month' && <td>{r.abc ? <Badge tone="neutral">{r.abc}</Badge> : '-'}</td>}
                    <td className="num nowrap">
                      {r.change === null ? '-' : `${r.change > 0 ? '+' : ''}${r.change}%`}
                    </td>
                    <td className="num">{pct(r.contractedShare)}</td>
                    <td className="num">{num(r.orders)}</td>
                  </tr>,
                  ...(r.children ?? []).map((c) => (
                    <tr key={`${r.key}/${c.key}`} className="child">
                      <td>└ {c.name}</td>
                      {isItem && <td />}
                      {isItem && <td />}
                      <td className="num nowrap">{won(c.amount)}</td>
                      <td className="nowrap">
                        <ShareBar share={c.share} /> {c.share}%
                      </td>
                      {s.by !== 'month' && <td />}
                      <td />
                      <td className="num">{pct(c.contractedShare)}</td>
                      <td className="num">{num(c.orders)}</td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
      {s.filters.supplier && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void go('analytics_supplier', {
              supplier: s.filters.supplier!.id,
              from: s.period.from,
              to: s.period.to,
            })
          }
        >
          {s.filters.supplier.name} 성과 보기
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- savings

function SavingsView({ s, view }: { s: Savings; view: View }) {
  const { busy, go } = useRunner(view);
  const t = s.totals;
  const pe = s.priceEffect;
  const run = (extra: Query) =>
    go('analytics_savings', { from: s.period.from, to: s.period.to, ...filterArgs(s.filters), ...extra });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">절감 실적</h1>
          <p className="subtitle">
            {s.period.from} ~ {s.period.to} · 낙찰된 RFx·역경매 기준
          </p>
        </div>
        <Nav go={go} busy={busy} active="analytics_savings" period={s.period} />
      </div>
      <PeriodBar period={s.period} busy={busy} onApply={(p) => void run(p)} />
      <FilterTags filters={s.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <div className="kpis wide">
        <Kpi
          label="총 절감"
          value={won(t.total)}
          sub={`${t.events}건 · ${t.lines}라인`}
          tone={t.total > 0 ? 'ok' : 'neutral'}
        />
        <Kpi label="원가 절감" value={won(t.hard)} sub="직전 구매·계약 단가 대비" />
        <Kpi label="원가 회피" value={won(t.soft)} sub="목표가·1차 견적·기준가 대비" />
        <Kpi
          label="절감률"
          value={pct(t.pct)}
          sub={`낙찰 ${krw(t.awarded)} / 기준 ${krw(t.baselineAmount)}`}
        />
        <Kpi
          label="단가 효과"
          value={won(pe.effect)}
          sub={`가격 지수 ${pe.priceIndex ?? '-'} (직전 1년=100)`}
          tone={pe.effect > 0 ? 'ok' : pe.effect < 0 ? 'warn' : 'neutral'}
        />
      </div>
      {t.noBaseline > 0 && (
        <div className="notice info">
          기준 단가(직전 구매·계약 단가·목표가·1차 견적)가 없거나 환율이 없어 절감을 계산하지 못한 라인이{' '}
          {t.noBaseline}개 있습니다.
        </div>
      )}
      {s.months.length > 1 && (
        <div className="section">
          <h3>월별 절감 (원가 절감 + 원가 회피)</h3>
          <BarChart
            label="월별 절감"
            points={s.months.map((m) => ({
              key: m.month,
              label: monthLabel(m.month),
              value: m.total || null,
              detail: `원가 절감 ${won(m.hard)} · 회피 ${won(m.soft)}`,
            }))}
            format={(v) => won(v)}
            axisFormat={(v) => krw(v)}
          />
        </div>
      )}
      <div className="section">
        <h3>소싱 건별</h3>
        {s.events.length === 0 ? (
          <div className="empty">기간에 낙찰된 RFx·역경매가 없습니다.</div>
        ) : (
          <table className="plain">
            <thead>
              <tr>
                <th>건</th>
                <th>낙찰일</th>
                <th>협력사</th>
                <th className="num">낙찰액</th>
                <th className="num">기준액</th>
                <th className="num">절감</th>
                <th className="num">절감률</th>
              </tr>
            </thead>
            <tbody>
              {s.events.map((e) => (
                <tr key={e.eventId}>
                  <td>
                    <span className="mono">{e.code}</span> {e.title}
                    <div className="muted">
                      {e.event === 'rfx' ? 'RFx' : '역경매'} · {e.lines}라인
                      {e.noBaseline ? ` · 기준 없음 ${e.noBaseline}` : ''}
                    </div>
                  </td>
                  <td className="nowrap">{e.awardedOn}</td>
                  <td>{e.suppliers.join(', ')}</td>
                  <td className="num nowrap">{won(e.awarded)}</td>
                  <td className="num nowrap">{won(e.baselineAmount)}</td>
                  <td className="num nowrap">{won(e.total)}</td>
                  <td className="num">{pct(e.pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {s.entries.length > 0 && (
        <div className="section">
          <h3>라인별 절감</h3>
          <table className="plain">
            <thead>
              <tr>
                <th>품목</th>
                <th>협력사</th>
                <th className="num">수량</th>
                <th>기준</th>
                <th className="num">기준 단가 → 낙찰 단가</th>
                <th className="num">절감</th>
              </tr>
            </thead>
            <tbody>
              {s.entries.slice(0, 40).map((e) => (
                <tr key={`${e.eventId}/${e.item.id}/${e.supplier.id}`}>
                  <td>
                    {e.item.name}
                    <div className="mono">
                      {e.item.code} · {e.eventCode}
                    </div>
                  </td>
                  <td>{e.supplier.name}</td>
                  <td className="num nowrap">
                    {num(e.qty, 2)} {e.item.uom}
                  </td>
                  <td>
                    {e.typeLabel ? (
                      <Badge tone={e.type === 'hard' ? 'ok' : 'info'}>{e.typeLabel}</Badge>
                    ) : (
                      <Badge tone="neutral">기준 없음</Badge>
                    )}
                    {e.baselineLabel && <div className="muted">{e.baselineLabel}</div>}
                  </td>
                  <td className="num nowrap">
                    {num(e.baselinePrice, 2)} → {num(e.awardPrice, 2)}{' '}
                    {e.currency !== 'KRW' ? e.currency : ''}
                  </td>
                  <td className="num nowrap">
                    {won(e.savings)}
                    {e.pct !== null && <div className="muted">{e.pct}%</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="section">
        <h3>
          단가 효과 — 직전 1년({pe.window.from} ~ {pe.window.to}) 평균 단가 대비
        </h3>
        <p className="muted">
          비교 가능한 지출 {won(pe.coveredSpend)} ({pct(pe.coverage)}) · 양수는 예전보다 싸게 산 금액입니다.
        </p>
        {pe.items.length === 0 ? (
          <div className="empty">직전 1년에도 구매한 품목이 없습니다.</div>
        ) : (
          <table className="plain">
            <thead>
              <tr>
                <th>품목</th>
                <th className="num">수량</th>
                <th className="num">직전 평균</th>
                <th className="num">이번 평균</th>
                <th className="num">변동</th>
                <th className="num">효과</th>
              </tr>
            </thead>
            <tbody>
              {pe.items.map((r) => (
                <tr key={r.item.id}>
                  <td>
                    {r.item.name}
                    <div className="mono">{r.item.code}</div>
                  </td>
                  <td className="num nowrap">
                    {num(r.qty, 2)} {r.item.uom}
                  </td>
                  <td className="num">{num(r.prevAvg, 2)}</td>
                  <td className="num">{num(r.avg, 2)}</td>
                  <td
                    className={`num ${r.change === null ? '' : r.change > 0 ? 'up' : r.change < 0 ? 'down' : ''}`}
                  >
                    {r.change === null
                      ? '-'
                      : `${r.change > 0 ? '▲ +' : r.change < 0 ? '▼ ' : ''}${r.change}%`}
                  </td>
                  <td className="num nowrap">{won(r.effect)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {s.suppliers.length > 0 && (
        <div className="section">
          <h3>협력사별 절감</h3>
          <table className="plain">
            <tbody>
              {s.suppliers.map((r) => (
                <tr key={r.supplier.id}>
                  <td>
                    <button
                      type="button"
                      className="link"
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
                    </button>
                  </td>
                  <td className="num nowrap">{won(r.total)}</td>
                  <td className="muted nowrap">
                    원가 절감 {krw(r.hard)} · 회피 {krw(r.soft)} · {r.events}건
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- delivery

const PERF_DIMS: Array<[PerfDim, string]> = [
  ['supplier', '협력사'],
  ['category', '대분류'],
  ['item', '품목'],
  ['month', '월'],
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
  if (!rows.length) return <div className="empty">기간에 납기가 든 발주 라인이 없습니다.</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{PERF_DIMS.find(([k]) => k === by)?.[1]}</th>
            <th className="num">납기 준수</th>
            <th className="num">정시 / 측정</th>
            <th className="num">지연</th>
            <th className="num">평균 지연일</th>
            <th className="num">도래 전</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>
                {by === 'supplier' && onSupplier ? (
                  <button type="button" className="link" disabled={busy} onClick={() => onSupplier(r.key)}>
                    {r.name}
                  </button>
                ) : (
                  r.name
                )}
                {r.code && <div className="mono">{r.code}</div>}
              </td>
              <td className="num">{pct(r.otd)}</td>
              <td className="num">
                {r.onTime} / {r.measured}
              </td>
              <td className="num">{r.late || '-'}</td>
              <td className="num">{r.avgDaysLate === null ? '-' : `${r.avgDaysLate}일`}</td>
              <td className="num">{r.pending || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OverdueTable({ rows }: { rows: Overdue[] }) {
  if (!rows.length) return <div className="empty">현재 납기가 지난 미입고 라인이 없습니다.</div>;
  return (
    <table className="plain">
      <thead>
        <tr>
          <th>발주</th>
          <th>협력사</th>
          <th>품목</th>
          <th className="num">미입고</th>
          <th>납기</th>
          <th className="num">지연</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((l) => (
          <tr key={`${l.poId}/${l.lineNo}`}>
            <td className="mono nowrap">
              {l.poCode}-{l.lineNo}
            </td>
            <td>{l.supplier.name}</td>
            <td>{l.item.name}</td>
            <td className="num nowrap">
              {num(l.open, 2)} {l.item.uom}
            </td>
            <td className="nowrap">{l.due}</td>
            <td className="num">
              <Badge tone={l.daysLate > 7 ? 'bad' : 'warn'}>{l.daysLate}일</Badge>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DeliveryView({ d, view }: { d: Delivery; view: View }) {
  const { busy, go } = useRunner(view);
  const run = (extra: Query) =>
    go('analytics_delivery', {
      from: d.period.from,
      to: d.period.to,
      by: d.by,
      ...filterArgs(d.filters),
      ...extra,
    });
  const t = d.totals;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">납기 준수율 (OTD)</h1>
          <p className="subtitle">
            {d.period.from} ~ {d.period.to} · 확정 납기(없으면 요청 납기) + {d.graceDays}일 안에 전량 입고되면
            정시
          </p>
        </div>
        <Nav go={go} busy={busy} active="analytics_delivery" period={d.period} spend={d.can?.spend ?? true} />
      </div>
      <PeriodBar period={d.period} busy={busy} onApply={(p) => void run(p)} />
      <FilterTags filters={d.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <div className="kpis wide">
        <Kpi
          label="납기 준수율"
          value={pct(t.otd)}
          tone={vsTarget(t.otd, d.target)}
          sub={targetNote(t.otd, d.target, '%')}
        />
        <Kpi label="정시 / 측정" value={`${num(t.onTime)} / ${num(t.measured)}`} sub="라인" />
        <Kpi
          label="지연"
          value={`${num(t.late)}라인`}
          sub={t.avgDaysLate === null ? undefined : `평균 ${t.avgDaysLate}일`}
          tone={t.late ? 'warn' : 'neutral'}
        />
        <Kpi label="도래 전" value={`${num(t.pending)}라인`} sub="미입고·납기 전" />
        <Kpi label="현재 지연 라인" value={num(d.overdue.length)} tone={d.overdue.length ? 'warn' : 'ok'} />
      </div>
      <div className="section">
        <h3>월별 납기 준수율</h3>
        <OtdChart months={d.months} target={d.target} />
      </div>
      <div className="chips">
        {PERF_DIMS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            className="chip"
            aria-pressed={d.by === k}
            disabled={busy}
            onClick={() => void run({ by: k })}
          >
            {l}별
          </button>
        ))}
      </div>
      <DeliveryTable
        rows={d.rows}
        by={d.by}
        busy={busy}
        onSupplier={(id) =>
          void go('analytics_supplier', { supplier: id, from: d.period.from, to: d.period.to })
        }
      />
      <div className="section">
        <h3>현재 납기 경과 미입고 라인</h3>
        <OverdueTable rows={d.overdue} />
      </div>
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
  if (!rows.length) return <div className="empty">기간에 입고·검사·NCR이 없습니다.</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{PERF_DIMS.find(([k]) => k === by)?.[1]}</th>
            <th className="num">PPM</th>
            <th className="num">입고 / 불합격</th>
            <th className="num">로트 합격률</th>
            <th className="num">NCR</th>
            <th className="num">클레임</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>
                {by === 'supplier' && onSupplier ? (
                  <button type="button" className="link" disabled={busy} onClick={() => onSupplier(r.key)}>
                    {r.name}
                  </button>
                ) : (
                  r.name
                )}
                {r.code && <div className="mono">{r.code}</div>}
              </td>
              <td className="num">{num(r.ppm)}</td>
              <td className="num nowrap">
                {num(r.received)} / {num(r.rejected)}
              </td>
              <td className="num">
                {pct(r.lar)}
                {r.lots > 0 && (
                  <div className="muted">
                    {r.lotsAccepted}/{r.lots}
                  </div>
                )}
              </td>
              <td className="num">{r.ncrs || '-'}</td>
              <td className="num nowrap">{r.claims ? won(r.claims) : '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function QualityView({ q, view }: { q: Quality; view: View }) {
  const { busy, go } = useRunner(view);
  const run = (extra: Query) =>
    go('analytics_quality', {
      from: q.period.from,
      to: q.period.to,
      by: q.by,
      ...filterArgs(q.filters),
      ...extra,
    });
  const t = q.totals;
  const maxDefect = Math.max(1, ...q.defectTypes.map((d) => d.count));
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">품질 지표</h1>
          <p className="subtitle">
            {q.period.from} ~ {q.period.to} · 입고 불량률(PPM), 수입검사 로트 합격률, 부적합(NCR)
          </p>
        </div>
        <Nav go={go} busy={busy} active="analytics_quality" period={q.period} spend={q.can?.spend ?? true} />
      </div>
      <PeriodBar period={q.period} busy={busy} onApply={(p) => void run(p)} />
      <FilterTags filters={q.filters} onRemove={(k) => void run({ [k]: undefined })} />
      <div className="kpis wide">
        <Kpi
          label="입고 불량 PPM"
          value={num(t.ppm)}
          tone={vsTarget(t.ppm, q.targets.ppm, true)}
          sub={targetNote(t.ppm, q.targets.ppm, '', true)}
        />
        <Kpi
          label="로트 합격률"
          value={pct(t.lar)}
          tone={vsTarget(t.lar, q.targets.lar)}
          sub={`${t.lotsAccepted}/${t.lots} · ${targetNote(t.lar, q.targets.lar, '%')}`}
        />
        <Kpi label="입고 수량" value={num(t.received)} sub={`불합격 ${num(t.rejected)}`} />
        <Kpi label="부적합(NCR)" value={`${num(t.ncrs)}건`} />
        <Kpi label="클레임" value={won(t.claims)} />
      </div>
      <div className="two-col">
        <div className="section">
          <h3>월별 입고 불량 PPM</h3>
          <PpmChart months={q.months} target={q.targets.ppm} />
        </div>
        <div className="section">
          <h3>불량 유형 (NCR)</h3>
          {q.defectTypes.length === 0 ? (
            <div className="empty">기간에 NCR이 없습니다.</div>
          ) : (
            <table className="plain">
              <tbody>
                {q.defectTypes.map((d) => (
                  <tr key={d.type}>
                    <td>{d.label}</td>
                    <td className="nowrap">
                      <ShareBar share={(d.count / maxDefect) * 100} />
                    </td>
                    <td className="num">{d.count}건</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="chips">
        {PERF_DIMS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            className="chip"
            aria-pressed={q.by === k}
            disabled={busy}
            onClick={() => void run({ by: k })}
          >
            {l}별
          </button>
        ))}
      </div>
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
            협력사 성과 · {s.period.from} ~ {s.period.to}
            {s.supplier.grade ? ` · 등급 ${s.supplier.grade}` : ''}
          </p>
        </div>
        <Nav go={go} busy={busy} active="analytics_supplier" period={s.period} spend={s.can.spend} />
      </div>
      <PeriodBar
        period={s.period}
        busy={busy}
        onApply={(np) => void go('analytics_supplier', { supplier: s.supplier.id, ...np })}
      />
      <div className="kpis wide">
        {s.spend && (
          <Kpi
            label="지출"
            value={won(s.spend.total)}
            sub={yoy(s.spend.change)}
            busy={busy}
            onClick={() => void go('analytics_spend', { ...p, supplier: s.supplier.id, by: 'item' })}
          />
        )}
        {s.spend && (
          <Kpi label="계약 단가 적용" value={pct(s.spend.contractedShare)} sub={`발주 ${s.spend.orders}건`} />
        )}
        {s.savings && <Kpi label="소싱 절감" value={won(s.savings.total)} sub={`${s.savings.events}건`} />}
        <Kpi
          label="납기 준수율"
          value={pct(d.otd)}
          tone={vsTarget(d.otd, s.targets.otd)}
          sub={`${d.onTime}/${d.measured} · ${targetNote(d.otd, s.targets.otd, '%')}`}
        />
        <Kpi
          label="입고 불량 PPM"
          value={num(q.ppm)}
          tone={vsTarget(q.ppm, s.targets.ppm, true)}
          sub={targetNote(q.ppm, s.targets.ppm, '', true)}
        />
        <Kpi
          label="로트 합격률"
          value={pct(q.lar)}
          tone={vsTarget(q.lar, s.targets.lar)}
          sub={`${q.lotsAccepted}/${q.lots}`}
        />
        <Kpi
          label="부적합(NCR)"
          value={`${num(q.ncrs)}건`}
          sub={q.claims ? `클레임 ${won(q.claims)}` : undefined}
        />
      </div>
      <div className="two-col">
        {s.spend && (
          <div className="section">
            <h3>월별 지출</h3>
            <SpendChart months={s.spend.months} />
          </div>
        )}
        <div className="section">
          <h3>월별 납기 준수율</h3>
          <OtdChart months={s.delivery.months} target={s.targets.otd} />
        </div>
        <div className="section">
          <h3>월별 입고 불량 PPM</h3>
          <PpmChart months={s.quality.months} target={s.targets.ppm} />
        </div>
      </div>
      {s.spend && s.spend.items.length > 0 && (
        <div className="section">
          <h3>품목별 지출</h3>
          <RankTable
            rows={s.spend.items}
            busy={busy}
            onPick={(r) => void go('analytics_spend', { ...p, item: r.key, by: 'supplier' })}
          />
        </div>
      )}
      <div className="section">
        <h3>품목별 납기</h3>
        <DeliveryTable rows={s.delivery.rows} by="item" busy={busy} />
      </div>
      <div className="section">
        <h3>품목별 품질</h3>
        <QualityTable rows={s.quality.rows} by="item" busy={busy} />
      </div>
      <div className="section">
        <h3>현재 납기 경과 미입고 라인</h3>
        <OverdueTable rows={s.delivery.overdue} />
      </div>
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
  const rateValue = Number(rateText.replaceAll(',', ''));
  const valid = currency && validFrom && rateText && Number.isFinite(rateValue) && rateValue > 0;
  const missing = fx.currencies.filter((c) => c.missing);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">환율</h1>
          <p className="subtitle">분석용 환율 (1 단위당 원화) · 발주일·입고일에 유효한 환율로 환산</p>
        </div>
        <Nav go={go} busy={busy} active="fx_rate_list" />
      </div>
      {missing.length > 0 && (
        <div className="notice error">
          발주에 쓰였지만 환율이 없는 통화: {missing.map((c) => c.code).join(', ')} — 이 통화의 금액은
          지출·절감 합계에서 빠집니다.
        </div>
      )}
      <div className="section">
        <h3>환율 등록</h3>
        <div className="row">
          <select
            aria-label="통화"
            value={currency}
            disabled={busy}
            onChange={(e) => setCurrency(e.target.value)}
          >
            {fx.currencies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} {c.name}
              </option>
            ))}
          </select>
          <input
            className="input"
            type="date"
            aria-label="적용 시작일"
            value={validFrom}
            onChange={(e) => setValidFrom(e.target.value)}
          />
          <input
            className="input"
            inputMode="decimal"
            aria-label="1 단위당 원화"
            placeholder="1 단위당 원화"
            value={rateText}
            onChange={(e) => setRateText(e.target.value)}
          />
          <input
            className="input"
            aria-label="출처"
            placeholder="출처 (선택)"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
          <button
            type="button"
            className="btn primary"
            disabled={busy || !valid}
            onClick={async () => {
              const next = await go('fx_rate_set', {
                currency,
                validFrom,
                rate: rateValue,
                source: source.trim() || null,
              });
              if (next) {
                setNotice(`${currency} ${num(rateValue, 4)}원 (${validFrom}부터) 등록했습니다.`);
                await view.informModel(
                  `사용자가 환율을 등록했습니다: ${currency} ${rateValue}원, ${validFrom}부터.`,
                );
              }
            }}
          >
            등록
          </button>
        </div>
        <p className="muted">같은 통화·적용일이 있으면 덮어씁니다. 다음 적용일 전까지 유효합니다.</p>
      </div>
      <div className="section">
        <h3>통화별 최신 환율</h3>
        <table className="plain">
          <tbody>
            {fx.currencies.map((c) => (
              <tr key={c.code}>
                <td className="mono">{c.code}</td>
                <td>{c.name}</td>
                <td className="num">{c.latest ? `${num(c.latest.rate, 4)}원` : '-'}</td>
                <td className="muted">{c.latest ? `${c.latest.validFrom}부터` : ''}</td>
                <td>
                  {c.missing ? (
                    <Badge tone="bad">! 환율 없음 · 발주 사용 중</Badge>
                  ) : c.usedInOrders ? (
                    <Badge tone="ok">발주 사용 중</Badge>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="section">
        <h3>등록 이력</h3>
        {fx.rates.length === 0 ? (
          <div className="empty">등록된 환율이 없습니다.</div>
        ) : (
          <table className="plain">
            <thead>
              <tr>
                <th>통화</th>
                <th>적용일</th>
                <th className="num">환율</th>
                <th>출처</th>
                <th>등록</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {fx.rates.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.currency}</td>
                  <td>{r.validFrom}</td>
                  <td className="num">{num(r.rate, 4)}</td>
                  <td>{r.source ?? '-'}</td>
                  <td className="muted">{r.createdBy ?? '-'}</td>
                  <td className="nowrap">
                    {confirmId === r.id ? (
                      <span className="row">
                        <button
                          type="button"
                          className="btn danger"
                          disabled={busy}
                          onClick={async () => {
                            const next = await go('fx_rate_delete', { id: r.id });
                            setConfirmId(null);
                            if (next) {
                              setNotice(`${r.currency} ${r.validFrom} 환율을 삭제했습니다.`);
                              await view.informModel(
                                `사용자가 환율 ${r.currency} ${r.validFrom}을 삭제했습니다.`,
                              );
                            }
                          }}
                        >
                          삭제 확인
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={busy}
                          onClick={() => setConfirmId(null)}
                        >
                          취소
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={busy}
                        onClick={() => setConfirmId(r.id)}
                      >
                        삭제
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AnalyticsApp />
  </StrictMode>,
);
