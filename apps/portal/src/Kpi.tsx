import { intlLocale, t } from '@zaidentia/shared/i18n';
import { createApi, PageHead, useLoad } from '@zaidentia/ui';
import { useEffect, useRef, useState } from 'react';

const api = createApi('portal');

interface PerfTotals {
  measured: number;
  onTime: number;
  late: number;
  pending: number;
  otd: number | null;
  avgDaysLate: number | null;
}
interface QualityTotals {
  received: number;
  rejected: number;
  ppm: number | null;
  lots: number;
  lotsAccepted: number;
  lar: number | null;
  ncrs: number;
}
interface Kpi {
  period: { from: string; to: string };
  targets: { otd: number; ppm: number; lar: number };
  graceDays: number;
  delivery: {
    totals: PerfTotals;
    months: Array<PerfTotals & { month: string }>;
    overdue: Array<{
      poId: string;
      poCode: string;
      lineNo: number;
      item: { code: string; name: string; uom: string };
      due: string;
      open: number;
      daysLate: number;
    }>;
  };
  quality: {
    totals: QualityTotals;
    months: Array<QualityTotals & { month: string }>;
    defectTypes: Array<{ type: string; label: string; count: number }>;
  };
  rejections: Array<{
    receivedOn: string;
    receiptCode: string;
    poCode: string;
    itemCode: string;
    itemName: string;
    uom: string;
    accepted: number;
    rejected: number;
    reason: string | null;
  }>;
}

const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: digits });
const pct = (n: number | null) => (n === null ? '-' : `${n}%`);
const met = (v: number | null, target: number, lowerIsBetter = false) =>
  v === null ? null : lowerIsBetter ? v <= target : v >= target;

/** Own delivery and quality KPIs, as the buyer measures them. */
export function KpiPage() {
  const [months, setMonths] = useState(12);
  const kpi = useLoad(() => api.get<Kpi>(`/kpi?months=${months}`), [months]);
  const k = kpi.data;
  return (
    <>
      <PageHead
        title={t`성과 지표`}
        description={t`발주사가 측정하는 납기 준수율과 입고 품질입니다. 매일 갱신됩니다.`}
        actions={
          <select className="input" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            <option value={6}>{t`최근 6개월`}</option>
            <option value={12}>{t`최근 12개월`}</option>
            <option value={24}>{t`최근 24개월`}</option>
          </select>
        }
      />
      {kpi.error && <div className="notice error">{kpi.error}</div>}
      {!k ? (
        kpi.loading && <div className="empty">{t`불러오는 중…`}</div>
      ) : (
        <>
          <div className="stats">
            <Stat
              label={t`납기 준수율`}
              value={pct(k.delivery.totals.otd)}
              ok={met(k.delivery.totals.otd, k.targets.otd)}
              sub={t`목표 ${k.targets.otd}% · 정시 ${k.delivery.totals.onTime}/${k.delivery.totals.measured}라인`}
            />
            <Stat
              label={t`입고 불량 PPM`}
              value={num(k.quality.totals.ppm)}
              ok={met(k.quality.totals.ppm, k.targets.ppm, true)}
              sub={t`목표 ${k.targets.ppm} 이하 · 불합격 ${num(k.quality.totals.rejected)}`}
            />
            <Stat
              label={t`수입검사 로트 합격률`}
              value={pct(k.quality.totals.lar)}
              ok={met(k.quality.totals.lar, k.targets.lar)}
              sub={t`목표 ${k.targets.lar}% · ${k.quality.totals.lotsAccepted}/${k.quality.totals.lots}로트`}
            />
            <Stat
              label={t`부적합(NCR)`}
              value={t`${k.quality.totals.ncrs}건`}
              sub={t`${k.period.from} 이후`}
            />
            <Stat
              label={t`납기 지난 미납 라인`}
              value={t`${k.delivery.overdue.length}개`}
              ok={k.delivery.overdue.length === 0}
              sub={t`지금 기준`}
            />
          </div>
          <div className="grid-2">
            <div className="card card-pad">
              <h2>{t`월별 납기 준수율`}</h2>
              <Trend
                label={t`월별 납기 준수율`}
                values={k.delivery.months.map((m) => ({
                  month: m.month,
                  value: m.otd,
                  note: m.measured ? t`${m.onTime}/${m.measured}라인` : '',
                }))}
                domain={[0, 100]}
                target={k.targets.otd}
                format={(v) => `${num(v, 1)}%`}
              />
              <p className="muted small">
                {t`확정 납기(없으면 요청 납기) + ${k.graceDays}일 안에 전량 입고된 라인의 비율입니다.`}
              </p>
            </div>
            <div className="card card-pad">
              <h2>{t`월별 입고 불량 PPM`}</h2>
              <Trend
                label={t`월별 입고 불량 PPM`}
                values={k.quality.months.map((m) => ({
                  month: m.month,
                  value: m.ppm,
                  note: m.received ? t`입고 ${num(m.received)} · 불합격 ${num(m.rejected)}` : '',
                }))}
                target={k.targets.ppm}
                format={(v) => num(v)}
              />
              <p className="muted small">{t`불합격 수량 ÷ 입고 수량 × 1,000,000`}</p>
            </div>
          </div>
          <div className="card card-pad" style={{ marginTop: 16 }}>
            <h2>{t`납기가 지난 미납 라인`}</h2>
            {k.delivery.overdue.length === 0 ? (
              <div className="empty">{t`납기가 지난 미납 라인이 없습니다.`}</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>{t`발주`}</th>
                    <th>{t`품목`}</th>
                    <th className="num">{t`미납`}</th>
                    <th>{t`납기`}</th>
                    <th className="num">{t`지연`}</th>
                  </tr>
                </thead>
                <tbody>
                  {k.delivery.overdue.map((l) => (
                    <tr key={`${l.poId}/${l.lineNo}`}>
                      <td className="mono">
                        {l.poCode}-{l.lineNo}
                      </td>
                      <td>
                        {l.item.name} <span className="muted">{l.item.code}</span>
                      </td>
                      <td className="num">
                        {num(l.open, 2)} {l.item.uom}
                      </td>
                      <td>{l.due}</td>
                      <td className="num">{t`${l.daysLate}일`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div style={{ marginTop: 16 }}>
            <div className="card card-pad">
              <h2>{t`최근 불합격 입고`}</h2>
              {k.rejections.length === 0 ? (
                <div className="empty">{t`불합격 입고가 없습니다.`}</div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>{t`입고일`}</th>
                      <th>{t`품목`}</th>
                      <th>{t`발주`}</th>
                      <th className="num">{t`불합격`}</th>
                      <th>{t`사유`}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {k.rejections.map((r) => (
                      <tr key={`${r.receiptCode}/${r.itemCode}`}>
                        <td className="nowrap">{r.receivedOn}</td>
                        <td>
                          {r.itemName} <span className="muted small">{r.itemCode}</span>
                        </td>
                        <td className="mono nowrap">{r.poCode}</td>
                        <td className="num nowrap">
                          {num(r.rejected, 2)} / {num(r.accepted + r.rejected, 2)} {r.uom}
                        </td>
                        <td>{r.reason ?? '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
          {k.quality.defectTypes.length > 0 && (
            <div className="card card-pad" style={{ marginTop: 16 }}>
              <h2>{t`부적합 유형`}</h2>
              <table>
                <tbody>
                  {k.quality.defectTypes.map((d) => (
                    <tr key={d.type}>
                      <td>{d.label}</td>
                      <td className="num">{t`${d.count}건`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

function Stat({
  label,
  value,
  sub,
  ok,
}: {
  label: string;
  value: string;
  sub?: string;
  ok?: boolean | null;
}) {
  const cls = ok === true ? ' ok' : ok === false ? ' warn' : '';
  return (
    <div className={`card stat${cls}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && (
        <div className="sub">
          {ok === true ? '✓ ' : ok === false ? '! ' : ''}
          {sub}
        </div>
      )}
    </div>
  );
}

/** Monthly columns (≤24px, 4px rounded end) with a dashed target line; values also in tooltips. */
function Trend({
  label,
  values,
  target,
  domain,
  format,
}: {
  label: string;
  values: Array<{ month: string; value: number | null; note: string }>;
  target: number;
  domain?: [number, number];
  format: (v: number) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(480);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 170;
  const padL = 40;
  const padR = 62;
  const padT = 10;
  const padB = 22;
  const data = values.map((v) => v.value ?? 0);
  const hi = domain ? domain[1] : niceCeil(Math.max(target, ...data, 1));
  const lo = domain ? domain[0] : 0;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const band = plotW / Math.max(1, values.length);
  const bw = Math.min(24, band * 0.62);
  const y = (v: number) => padT + ((hi - Math.min(hi, Math.max(lo, v))) / (hi - lo)) * plotH;
  const ticks = [lo, (lo + hi) / 2, hi];
  return (
    <div className="trend" ref={ref}>
      <svg width={W} height={H} role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end">
              {num(t)}
            </text>
          </g>
        ))}
        {values.map((v, i) => {
          const x = padL + i * band;
          const top = v.value === null ? null : y(v.value);
          const base = y(lo);
          const r = top === null ? 0 : Math.min(4, (base - top) / 2, bw / 2);
          const bx = x + (band - bw) / 2;
          return (
            <g key={v.month}>
              <rect className="hit" x={x} y={padT} width={band} height={plotH}>
                <title>
                  {`${v.month} ${v.value === null ? t`데이터 없음` : format(v.value)}${v.note ? ` (${v.note})` : ''}`}
                </title>
              </rect>
              {top !== null && base - top > 0.5 && (
                <path
                  className="col"
                  pointerEvents="none"
                  d={`M${bx},${base}V${top + r}Q${bx},${top} ${bx + r},${top}H${bx + bw - r}Q${bx + bw},${top} ${bx + bw},${top + r}V${base}Z`}
                />
              )}
              {i % Math.max(1, Math.ceil(30 / band)) === 0 && (
                <text x={x + band / 2} y={H - 6} textAnchor="middle">
                  {new Date(Date.UTC(2000, Number(v.month.slice(5)) - 1, 1)).toLocaleDateString(
                    intlLocale(),
                    {
                      month: 'short',
                      timeZone: 'UTC',
                    },
                  )}
                </text>
              )}
            </g>
          );
        })}
        <line className="base-line" x1={padL} x2={W - padR} y1={y(lo)} y2={y(lo)} />
        <line className="target-line" x1={padL} x2={W - padR} y1={y(target)} y2={y(target)} />
        <text className="target-label" x={W - padR + 6} y={y(target) + 4}>
          {t`목표 ${format(target)}`}
        </text>
      </svg>
    </div>
  );
}

function niceCeil(v: number) {
  const mag = 10 ** Math.floor(Math.log10(v));
  const n = v / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}
