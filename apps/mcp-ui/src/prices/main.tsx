import { intlLocale, localized, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { Badge, Field, fmtQty, Loading, Pager } from '../shared/ui.js';
import '../shared/styles.css';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type PriceState = 'current' | 'future' | 'expired' | 'superseded' | 'cancelled';
type CostCategory = 'material' | 'process' | 'overhead' | 'logistics' | 'profit' | 'other';

interface Price {
  id: string;
  item: { id: string; code: string; name: string; spec: string | null };
  supplier: { id: string; code: string; name: string };
  currency: string;
  unitPrice: number;
  uom: string;
  minQty: number;
  validFrom: string;
  validTo: string | null;
  leadTimeDays: number | null;
  moq: number | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  state: PriceState;
  stateLabel: string;
  daysToExpiry: number | null;
  source: 'rfx' | 'manual' | 'import';
  sourceLabel: string;
  rfx: { id: string; code: string } | null;
  auction: { id: string; code: string } | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
}

interface ShouldCost {
  id: string;
  item: { id: string; code: string; name: string };
  currency: string;
  total: number;
  totals: Partial<Record<CostCategory, number>>;
  lines: Array<{
    category: CostCategory;
    name: string;
    spec?: string | null;
    qty?: number | null;
    unit?: string | null;
    unitCost?: number | null;
    amount: number;
  }>;
  basis: string | null;
  createdBy: string | null;
  createdAt: string;
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | {
      kind: 'price_list';
      page: Page<Price> & { asOf: string };
      query: Record<string, unknown>;
      canWrite: boolean;
    }
  | { kind: 'price'; price: Price; canWrite: boolean }
  | { kind: 'should_cost'; shouldCost: ShouldCost | null; itemId?: string };

const STATE_TONE: Record<PriceState, Tone> = {
  current: 'ok',
  future: 'info',
  expired: 'neutral',
  superseded: 'neutral',
  cancelled: 'neutral',
};
const COST_LABELS: Record<CostCategory, string> = localized({
  material: '재료비',
  process: '가공비',
  overhead: '경비·관리비',
  logistics: '물류·포장비',
  profit: '이윤',
  other: '기타',
});
const STATE_FILTERS: Array<{ label: string; states: PriceState[] }> = [
  { label: msg('유효·예정'), states: ['current', 'future'] },
  { label: msg('유효'), states: ['current'] },
  { label: msg('만료'), states: ['expired'] },
  { label: msg('전체 이력'), states: ['current', 'future', 'expired', 'superseded', 'cancelled'] },
];

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 4 });
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const sameStates = (a: unknown, b: PriceState[]) =>
  Array.isArray(a)
    ? a.length === b.length && b.every((s) => a.includes(s))
    : b.length === 2 && b[0] === 'current';

function PricesApp() {
  const view = useSrmView<ViewData>('prices');
  const { data, error } = view;
  if (!data) return error ? <div className="app notice error">{error}</div> : <Loading />;
  return (
    <main className="app">
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {data.kind === 'price_list' && <ListView data={data} view={view} />}
      {data.kind === 'price' && <PriceDetail p={data.price} canWrite={data.canWrite} view={view} />}
      {data.kind === 'should_cost' && <ShouldCostView s={data.shouldCost} view={view} />}
    </main>
  );
}

type View = ReturnType<typeof useSrmView<ViewData>>;

function useGo(view: View) {
  const [busy, setBusy] = useState(false);
  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
      return true;
    } catch (err) {
      view.setError(errText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, go };
}

function period(p: Price) {
  return `${p.validFrom} ~ ${p.validTo ?? ''}`;
}

function ListView({ data, view }: { data: Extract<ViewData, { kind: 'price_list' }>; view: View }) {
  const { busy, go } = useGo(view);
  const [q, setQ] = useState(String(data.query.query ?? ''));
  const [open, setOpen] = useState<string | null>(null);
  const { page } = data;
  const reload = (extra: Record<string, unknown>) => go('price_list', { ...data.query, page: 1, ...extra });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`단가 마스터`}</h1>
          <p className="subtitle">
            {t`${page.asOf} 기준 · RFx 낙찰 단가는 결재가 끝나면 자동 반영됩니다. “브래킷 단가 이력 보여줘”처럼 물어보세요.`}
          </p>
        </div>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void reload({ query: q.trim() || undefined });
        }}
      >
        <input
          className="input"
          placeholder={t`품목코드·품목명·협력사명`}
          aria-label={t`검색어`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="submit" className="btn" disabled={busy}>
          {t`검색`}
        </button>
        <div className="chips">
          {STATE_FILTERS.map((f) => (
            <button
              type="button"
              key={f.label}
              className="chip"
              aria-pressed={sameStates(data.query.states, f.states) && !data.query.expiringWithinDays}
              disabled={busy}
              onClick={() => void reload({ states: f.states, expiringWithinDays: undefined })}
            >
              {tr(f.label)}
            </button>
          ))}
          <button
            type="button"
            className="chip"
            aria-pressed={!!data.query.expiringWithinDays}
            disabled={busy}
            onClick={() => void reload({ states: undefined, expiringWithinDays: 30 })}
          >
            {t`30일 내 만료`}
          </button>
        </div>
      </form>
      {page.items.length === 0 ? (
        <div className="empty">{t`조건에 맞는 단가가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`품목`}</th>
                <th>{t`협력사`}</th>
                <th className="num">{t`단가`}</th>
                <th className="num">{t`적용 수량`}</th>
                <th>{t`기간`}</th>
                <th>{t`상태`}</th>
                <th>{t`출처`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((p) => (
                <PriceRow
                  key={p.id}
                  p={p}
                  open={open === p.id}
                  onToggle={() => setOpen(open === p.id ? null : p.id)}
                  canWrite={data.canWrite}
                  view={view}
                  onChanged={() => void go('price_list', data.query)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        page={page.page}
        shown={page.items.length}
        pageSize={page.pageSize}
        total={page.total}
        busy={busy}
        onPage={(n) => void go('price_list', { ...data.query, page: n })}
      />
    </>
  );
}

function PriceRow({
  p,
  open,
  onToggle,
  canWrite,
  view,
  onChanged,
}: {
  p: Price;
  open: boolean;
  onToggle: () => void;
  canWrite: boolean;
  view: View;
  onChanged: () => void;
}) {
  return (
    <>
      <tr className="clickable" onClick={onToggle} aria-expanded={open}>
        <td>
          <strong>{p.item.name}</strong>
          <div className="mono">{p.item.code}</div>
        </td>
        <td>{p.supplier.name}</td>
        <td className="num">
          <strong>{money(p.unitPrice)}</strong> {p.currency}/{p.uom}
        </td>
        <td className="num">{p.minQty ? t`${fmtQty(p.minQty)} 이상` : t`전체`}</td>
        <td className="mono">{period(p)}</td>
        <td>
          <Badge tone={p.daysToExpiry !== null && p.daysToExpiry <= 30 ? 'warn' : STATE_TONE[p.state]}>
            {p.stateLabel}
            {p.daysToExpiry !== null && p.daysToExpiry <= 30
              ? ` · ${p.daysToExpiry === 0 ? t`오늘 만료` : t`${p.daysToExpiry}일 남음`}`
              : ''}
          </Badge>
        </td>
        <td className="muted">
          {p.sourceLabel}
          {p.auction ? ` ${p.auction.code}` : p.rfx ? ` ${p.rfx.code}` : ''}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={7}>
            <PriceBody p={p} canWrite={canWrite} view={view} onChanged={onChanged} />
          </td>
        </tr>
      )}
    </>
  );
}

function PriceBody({
  p,
  canWrite,
  view,
  onChanged,
}: {
  p: Price;
  canWrite: boolean;
  view: View;
  onChanged?: () => void;
}) {
  const { busy, go } = useGo(view);
  const [ending, setEnding] = useState(false);
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const endable = canWrite && (p.state === 'current' || p.state === 'future');

  async function end() {
    try {
      await view.call<ViewData>('price_end', { priceId: p.id, validTo: to, reason: reason.trim() });
      view.setError(null);
      await view.informModel(
        to < p.validFrom
          ? t`사용자가 ${p.item.code} / ${p.supplier.name} 단가(${money(p.unitPrice)} ${p.currency})를 취소했습니다. 사유: ${reason.trim()}`
          : t`사용자가 ${p.item.code} / ${p.supplier.name} 단가(${money(p.unitPrice)} ${p.currency})를 ${to}까지로 종료했습니다. 사유: ${reason.trim()}`,
      );
      setEnding(false);
      if (onChanged) onChanged();
      else
        await go('price_list', {
          itemId: p.item.id,
          supplierId: p.supplier.id,
          states: STATE_FILTERS[3]!.states,
        });
    } catch (err) {
      view.setError(errText(err));
    }
  }

  return (
    <div className="section" style={{ margin: 0 }}>
      <div className="grid">
        <Field label={t`리드타임`}>{p.leadTimeDays !== null ? t`${p.leadTimeDays}일` : null}</Field>
        <Field label="MOQ">{p.moq ? fmtQty(p.moq) : null}</Field>
        <Field label={t`결제 조건`}>{p.paymentTerms}</Field>
        <Field label={t`인도 조건`}>{p.deliveryTerms}</Field>
        <Field label={t`사유`}>{p.reason}</Field>
        <Field label={t`등록`}>
          {p.createdBy ?? '-'} · {new Date(p.createdAt).toLocaleDateString(intlLocale())}
        </Field>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void go('price_list', {
              itemId: p.item.id,
              supplierId: p.supplier.id,
              states: STATE_FILTERS[3]!.states,
            })
          }
        >
          {t`이 협력사 단가 이력`}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void go('price_list', { itemId: p.item.id })}
        >
          {t`이 품목 협력사별 단가`}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void go('should_cost_get', { itemId: p.item.id })}
        >
          {t`적정 원가`}
        </button>
        {endable && !ending && (
          <button type="button" className="btn danger" onClick={() => setEnding(true)}>
            {p.state === 'future' ? t`종료·취소` : tx('action')`종료`}
          </button>
        )}
      </div>
      {ending && (
        <div className="confirm">
          <strong>{t`단가 종료`}</strong>
          <p className="muted">
            {t`마지막 적용일을 정합니다. 시작일(${p.validFrom})보다 이른 날을 고르면 단가가 취소됩니다.`}
          </p>
          <label className="field">
            <span className="field-label">{t`마지막 적용일`}</span>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">{t`사유 (감사 로그에 기록)`}</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="row">
            <button
              type="button"
              className="btn danger"
              disabled={busy || reason.trim().length < 2 || !to}
              onClick={() => void end()}
            >
              {to < p.validFrom ? tx('action')`취소` : tx('action')`종료`}
            </button>
            <button type="button" className="btn" onClick={() => setEnding(false)}>
              {t`닫기`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function PriceDetail({ p, canWrite, view }: { p: Price; canWrite: boolean; view: View }) {
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">
              {p.item.name} · {p.supplier.name}
            </h1>
            <Badge tone={STATE_TONE[p.state]}>{p.stateLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {p.item.code} · {money(p.unitPrice)} {p.currency}/{p.uom}
            {p.minQty ? t` · ${fmtQty(p.minQty)} 이상` : ''} · {period(p)} · {p.sourceLabel}
            {p.auction ? ` ${p.auction.code}` : p.rfx ? ` ${p.rfx.code}` : ''}
          </p>
        </div>
      </div>
      <PriceBody p={p} canWrite={canWrite} view={view} />
    </>
  );
}

function ShouldCostView({ s, view }: { s: ShouldCost | null; view: View }) {
  const { busy, go } = useGo(view);
  if (!s) {
    return (
      <div className="empty">
        {t`이 품목에는 적정 원가가 등록되지 않았습니다. 대화에서 “재료비·가공비로 적정 원가 등록해줘”라고 요청하세요.`}
      </div>
    );
  }
  const cats = (Object.keys(COST_LABELS) as CostCategory[]).filter((k) => s.totals[k]);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`적정 원가 · ${s.item.name}`}</h1>
          <p className="subtitle mono">
            {s.item.code} · {t`단위당 ${money(s.total)} ${s.currency}`} · {s.createdBy ?? '-'}{' '}
            {new Date(s.createdAt).toLocaleDateString(intlLocale())}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void go('price_list', { itemId: s.item.id })}
        >
          {t`현재 단가`}
        </button>
      </div>
      <div className="chips">
        {cats.map((k) => (
          <span key={k} className="chip">
            {COST_LABELS[k]} {money(s.totals[k])} (
            {Math.round(((s.totals[k] ?? 0) / (s.total || 1)) * 1000) / 10}%)
          </span>
        ))}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`항목`}</th>
              <th>{t`내용`}</th>
              <th className="num">{t`수량`}</th>
              <th className="num">{t`단가`}</th>
              <th className="num">{t`금액`}</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static rows
              <tr key={i}>
                <td>{COST_LABELS[l.category]}</td>
                <td>
                  {l.name}
                  {l.spec && <span className="muted"> · {l.spec}</span>}
                </td>
                <td className="num">
                  {l.qty !== null && l.qty !== undefined ? `${fmtQty(l.qty)} ${l.unit ?? ''}` : ''}
                </td>
                <td className="num">{money(l.unitCost)}</td>
                <td className="num">{money(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.basis && (
        <div className="section">
          <h3>{t`산정 근거`}</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{s.basis}</p>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PricesApp />
  </StrictMode>,
);
