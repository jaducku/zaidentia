import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { AUCTION_STATUS_LABELS, AUCTION_STATUSES } from '@zaidentia/shared/labels';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, openInOwnView, rememberList } from '../shared/nav.js';
import { Badge, Field, fmtQty, Loading, Pager, ReasonConfirm } from '../shared/ui.js';
import '../shared/styles.css';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type Status = 'draft' | 'scheduled' | 'running' | 'closed' | 'awarding' | 'awarded' | 'cancelled';

interface Summary {
  id: string;
  code: string;
  title: string;
  status: Status;
  statusLabel: string;
  currency: string;
  visibility: 'price' | 'rank';
  visibilityLabel: string;
  startsAt: string;
  endsAt: string;
  lineCount: number;
  supplierCount: number;
  bidderCount: number;
  bestTotal: number | null;
  owner: string | null;
}

interface Detail extends Summary {
  description: string | null;
  plannedEndsAt: string;
  extensionMinutes: number;
  maxExtensions: number;
  extensionCount: number;
  decrementType: 'percent' | 'amount';
  decrementValue: number;
  ceilingTotal: number | null;
  baselineTotal: number | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  rfx: { id: string; code: string } | null;
  lines: Array<{
    id: string;
    lineNo: number;
    item: { code: string; name: string; spec: string | null };
    qty: number;
    uom: string;
    targetPrice: number | null;
    leaderUnitPrice: number | null;
  }>;
  ranking: Array<{
    supplierId: string;
    code: string;
    name: string;
    accepted: boolean;
    bidCount: number;
    bestTotal: number | null;
    lastBidAt: string | null;
    rank: number | null;
    savingPct: number | null;
  }>;
  bids: Array<{ supplierName: string; total: number; at: string }>;
  savings: { vsBaselinePct: number | null; vsCeilingPct: number | null; amount: number | null };
  award: { supplierId: string; name: string; total: number } | null;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  serverTime: string;
  can: { write: boolean; award: boolean };
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'auction_list'; page: Page<Summary>; query: Record<string, unknown> }
  | { kind: 'auction'; auction: Detail };

const TONE: Record<Status, Tone> = {
  draft: 'neutral',
  scheduled: 'info',
  running: 'warn',
  closed: 'info',
  awarding: 'info',
  awarded: 'ok',
  cancelled: 'neutral',
};
const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'medium' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const live = (s: Status) => s === 'scheduled' || s === 'running';

function AuctionApp() {
  const view = useSrmView<ViewData>('auctions');
  const { data, error } = view;
  if (!data) return error ? <div className="app notice error">{error}</div> : <Loading />;
  return (
    <main className="app">
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {data.kind === 'auction_list' && <ListView data={data} view={view} />}
      {data.kind === 'auction' && <DetailView d={data.auction} view={view} />}
    </main>
  );
}

type View = ReturnType<typeof useSrmView<ViewData>>;

function ListView({ data, view }: { data: Extract<ViewData, { kind: 'auction_list' }>; view: View }) {
  const [busy, setBusy] = useState(false);
  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  const { page } = data;
  rememberList('auction_list', { ...data.query, page: page.page });
  const statuses = (data.query.statuses as string[] | undefined) ?? [];
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`역경매`}</h1>
          <p className="subtitle">
            {t`“RFQ-2026-00005로 역경매 만들어줘”처럼 대화로 작성하고, 공지·낙찰은 이 화면에서 합니다.`}
          </p>
        </div>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={AUCTION_STATUSES.map((v) => ({ value: v, label: AUCTION_STATUS_LABELS[v] }))}
          selected={statuses}
          disabled={busy}
          onChange={(values) => {
            const { statuses: _s, ...rest } = data.query;
            void go('auction_list', { ...rest, ...(values.length ? { statuses: values } : {}), page: 1 });
          }}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <div className="empty">{t`역경매가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`번호`}</th>
                <th>{t`제목`}</th>
                <th>{t`상태`}</th>
                <th>{t`일정`}</th>
                <th className="num">{t`입찰`}</th>
                <th className="num">{t`최저 합계`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((a) => (
                <tr
                  key={a.id}
                  className="clickable"
                  onClick={() => void go('auction_get', { auctionId: a.id })}
                >
                  <td className="mono">{a.code}</td>
                  <td>
                    <strong>{a.title}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {t`${a.lineCount}개 라인`} · {a.visibilityLabel}
                    </div>
                  </td>
                  <td>
                    <Badge tone={TONE[a.status]}>{a.statusLabel}</Badge>
                  </td>
                  <td className="muted">
                    {when(a.startsAt)}
                    <br />~ {when(a.endsAt)}
                  </td>
                  <td className="num">
                    {a.bidderCount}/{a.supplierCount}
                  </td>
                  <td className="num">{money(a.bestTotal)}</td>
                </tr>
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
        onPage={(p) => void go('auction_list', { ...data.query, page: p })}
      />
    </>
  );
}

/** Remaining time to a server timestamp, corrected for the client's clock offset. */
function useCountdown(target: string, serverTime: string) {
  const offset = useRef(Date.parse(serverTime) - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset.current);
  useEffect(() => {
    offset.current = Date.parse(serverTime) - Date.now();
  }, [serverTime]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() + offset.current), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Date.parse(target) - now);
}

function fmtLeft(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`;
}

function DetailView({ d, view }: { d: Detail; view: View }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<'none' | 'publish' | 'extend' | 'cancel'>('none');
  const [minutes, setMinutes] = useState('10');
  const [winner, setWinner] = useState(() => d.ranking.find((r) => r.rank === 1)?.supplierId ?? '');
  const [reason, setReason] = useState('');
  const target = d.status === 'scheduled' ? d.startsAt : d.endsAt;
  const left = useCountdown(target, d.serverTime);

  // Live monitor: refresh while the auction is scheduled or running, and once when the clock runs out.
  const refreshing = useRef(false);
  async function refresh() {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      view.setData(await view.call<ViewData>('auction_get', { auctionId: d.id }));
    } catch {
      // keep the last data; the next tick retries
    } finally {
      refreshing.current = false;
    }
  }
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const isLive = live(d.status);
  useEffect(() => {
    if (!isLive) return;
    const timer = setInterval(() => void refreshRef.current(), 10_000);
    return () => clearInterval(timer);
  }, [isLive]);
  const ended = isLive && left === 0;
  useEffect(() => {
    if (ended) void refreshRef.current();
  }, [ended]);

  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  async function act(tool: string, args: Record<string, unknown>, done: string, tell: string) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
      setNotice(done);
      setMode('none');
      await view.informModel(tell);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const bidders = d.ranking.filter((r) => r.bestTotal !== null);
  const picked = d.ranking.find((r) => r.supplierId === winner);
  return (
    <>
      {notice && <div className="notice success">{notice}</div>}
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.title}</h1>
            <Badge tone={TONE[d.status]}>{d.statusLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {d.code} · {d.visibilityLabel} · {t`담당 ${d.owner ?? '-'}`}
            {d.rfx ? t` · ${d.rfx.code}에서 전환` : ''}
          </p>
        </div>
        <div className="row">
          {d.status === 'draft' && d.can.write && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('publish')}>
              {t`공지`}
            </button>
          )}
          {live(d.status) && d.can.write && (
            <button type="button" className="btn" disabled={busy} onClick={() => setMode('extend')}>
              {t`연장`}
            </button>
          )}
          {['draft', 'scheduled', 'running', 'closed'].includes(d.status) && d.can.write && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('action')`취소`}
            </button>
          )}
          {d.rfx && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void openInOwnView(view, t`RFx ${d.rfx!.code} 보여줘`)}
            >
              {t`RFx 보기`}
            </button>
          )}
          <BackToList go={go} busy={busy} tool="auction_list" />
        </div>
      </div>

      {live(d.status) && (
        <div className="clock" aria-live="polite">
          <span className="muted">{d.status === 'scheduled' ? t`시작까지` : t`종료까지`}</span>
          <strong className="mono">{fmtLeft(left)}</strong>
          <span className="muted">
            {d.status === 'running'
              ? t`종료 ${when(d.endsAt)} · 연장 ${d.extensionCount}/${d.maxExtensions}회`
              : t`시작 ${when(d.startsAt)}`}
          </span>
          <button type="button" className="btn" onClick={() => void refresh()}>
            {t`새로고침`}
          </button>
        </div>
      )}

      {mode === 'publish' && (
        <div className="confirm">
          <strong>{t`${d.code} 공지`}</strong>
          <span className="muted">
            {t`초대 협력사 ${d.supplierCount}곳에 메일과 포털로 알립니다. ${when(d.startsAt)}에 시작해 ${when(d.endsAt)}에 종료됩니다(연장 가능).`}
          </span>
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() =>
                void act(
                  'auction_publish',
                  { auctionId: d.id },
                  t`공지했습니다.`,
                  t`사용자가 ${d.code} 역경매를 협력사 ${d.supplierCount}곳에 공지했습니다.`,
                )
              }
            >
              {t`공지 확정`}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
          </div>
        </div>
      )}
      {mode === 'extend' && (
        <label className="field">
          <span className="field-label">{t`연장할 시간(분)`}</span>
          <input
            className="input"
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
          />
        </label>
      )}
      {mode === 'extend' && (
        <ReasonConfirm
          title={t`${d.code} 종료 연장 (협력사에게 메일이 나갑니다)`}
          actionLabel={t`${minutes}분 연장`}
          busy={busy || !(Number(minutes) >= 1)}
          onConfirm={(r) =>
            act(
              'auction_extend',
              { auctionId: d.id, minutes: Number(minutes), reason: r },
              t`연장했습니다.`,
              t`사용자가 ${d.code} 역경매 종료를 ${minutes}분 연장했습니다. 사유: ${r}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`${d.code} 취소${d.status !== 'draft' ? t` (협력사에게 메일이 나갑니다)` : ''}`}
          actionLabel={t`역경매 취소`}
          danger
          busy={busy}
          onConfirm={(r) =>
            act(
              'auction_cancel',
              { auctionId: d.id, reason: r },
              t`취소했습니다.`,
              t`사용자가 ${d.code} 역경매를 취소했습니다. 사유: ${r}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}
      {d.approval && (
        <div className="notice info">
          {t`낙찰 결재 ${d.approval.code}: ${d.approval.statusLabel}`}
          {d.award ? ` · ${d.award.name} ${money(d.award.total)} ${d.currency}` : ''}
        </div>
      )}

      <div className="grid">
        <Field label={t`시작가(합계 상한)`}>
          {d.ceilingTotal !== null ? `${money(d.ceilingTotal)} ${d.currency}` : t`없음`}
        </Field>
        <Field label={t`기준 금액`}>
          {d.baselineTotal !== null ? `${money(d.baselineTotal)} ${d.currency}` : null}
        </Field>
        <Field label={t`현재 최저`}>
          {d.bestTotal !== null ? `${money(d.bestTotal)} ${d.currency}` : null}
        </Field>
        <Field label={t`절감 (기준 대비)`}>
          {d.savings.vsBaselinePct !== null
            ? `${d.savings.vsBaselinePct}% · ${money(d.savings.amount)}`
            : null}
        </Field>
        <Field label={t`최소 인하폭`}>
          {d.decrementType === 'percent'
            ? `${d.decrementValue}%`
            : `${money(d.decrementValue)} ${d.currency}`}
        </Field>
        <Field label={t`자동 연장`}>
          {d.extensionMinutes
            ? t`마감 ${d.extensionMinutes}분 안 입찰 시 (최대 ${d.maxExtensions}회)`
            : t`없음`}
        </Field>
      </div>

      <div className="section">
        <h3>{t`순위`}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="num">{t`순위`}</th>
                <th>{t`협력사`}</th>
                <th className="num">{t`최저 합계`}</th>
                <th className="num">{t`기준 대비`}</th>
                <th className="num">{t`입찰`}</th>
                <th>{t`마지막 입찰`}</th>
                {d.status === 'closed' && d.can.award && <th>{tx('action')`낙찰`}</th>}
              </tr>
            </thead>
            <tbody>
              {d.ranking.map((r) => (
                <tr key={r.supplierId} className={r.rank === 1 ? 'lead' : undefined}>
                  <td className="num">{r.rank ?? '-'}</td>
                  <td>
                    <strong>{r.name}</strong>
                    {!r.accepted && r.bestTotal === null && (
                      <span className="muted"> {t`· 규칙 미동의`}</span>
                    )}
                  </td>
                  <td className="num">{money(r.bestTotal)}</td>
                  <td className="num">{r.savingPct !== null ? `-${r.savingPct}%` : '-'}</td>
                  <td className="num">{r.bidCount}</td>
                  <td className="muted">{when(r.lastBidAt)}</td>
                  {d.status === 'closed' && d.can.award && (
                    <td>
                      {r.bestTotal !== null && (
                        <input
                          type="radio"
                          name="winner"
                          aria-label={t`${r.name} 낙찰`}
                          checked={winner === r.supplierId}
                          onChange={() => setWinner(r.supplierId)}
                        />
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {d.status === 'closed' && d.can.award && bidders.length > 0 && (
        <div className="section">
          <h3>{t`낙찰 상신`}</h3>
          <p className="muted">
            {picked?.name} {money(picked?.bestTotal)} {d.currency}
            {picked && picked.rank !== 1 ? t` — 1위가 아닙니다. 사유를 구체적으로 적어 주세요.` : ''}
          </p>
          <textarea
            className="input"
            style={{ width: '100%', minHeight: 64 }}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t`상신 사유 (2자 이상)`}
          />
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={busy || !winner || reason.trim().length < 2}
              onClick={() =>
                void act(
                  'auction_award_propose',
                  { auctionId: d.id, supplierId: winner, reason: reason.trim() },
                  t`낙찰 결재를 올렸습니다.`,
                  t`사용자가 ${d.code} 역경매 낙찰(${picked?.name}, ${money(picked?.bestTotal)} ${d.currency}) 결재를 올렸습니다.`,
                )
              }
            >
              {t`결재 올리기`}
            </button>
          </div>
        </div>
      )}

      <div className="section">
        <h3>{t`라인`}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`라인`}</th>
                <th>{t`품목`}</th>
                <th className="num">{t`수량`}</th>
                <th className="num">{t`목표 단가`}</th>
                <th className="num">{t`1위 단가`}</th>
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.id}>
                  <td className="mono">{l.lineNo}</td>
                  <td>
                    <strong>{l.item.name}</strong>
                    <div className="mono">{l.item.code}</div>
                  </td>
                  <td className="num">
                    {fmtQty(l.qty)} {l.uom}
                  </td>
                  <td className="num">{money(l.targetPrice)}</td>
                  <td className="num">{money(l.leaderUnitPrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {d.bids.length > 0 && (
        <div className="section">
          <h3>{t`입찰 내역 (최근 ${d.bids.length}건)`}</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t`시각`}</th>
                  <th>{t`협력사`}</th>
                  <th className="num">{t`합계`}</th>
                </tr>
              </thead>
              <tbody>
                {d.bids.map((b) => (
                  <tr key={`${b.at}-${b.supplierName}`}>
                    <td className="mono">{when(b.at)}</td>
                    <td>{b.supplierName}</td>
                    <td className="num">{money(b.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuctionApp />
  </StrictMode>,
);
