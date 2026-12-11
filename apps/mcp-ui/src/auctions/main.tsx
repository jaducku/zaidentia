import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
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
  n === null || n === undefined ? '-' : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'medium' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : '요청을 처리하지 못했습니다.';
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
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">역경매</h1>
          <p className="subtitle">
            “RFQ-2026-00005로 역경매 만들어줘”처럼 대화로 작성하고, 공지·낙찰은 이 화면에서 합니다.
          </p>
        </div>
      </div>
      {page.items.length === 0 ? (
        <div className="empty">역경매가 없습니다.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>번호</th>
                <th>제목</th>
                <th>상태</th>
                <th>일정</th>
                <th className="num">입찰</th>
                <th className="num">최저 합계</th>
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
                      {a.lineCount}개 라인 · {a.visibilityLabel}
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
    const t = setInterval(() => setNow(Date.now() + offset.current), 1000);
    return () => clearInterval(t);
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
    const t = setInterval(() => void refreshRef.current(), 10_000);
    return () => clearInterval(t);
  }, [isLive]);
  const ended = isLive && left === 0;
  useEffect(() => {
    if (ended) void refreshRef.current();
  }, [ended]);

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
            {d.code} · {d.visibilityLabel} · 담당 {d.owner ?? '-'}
            {d.rfx ? ` · ${d.rfx.code}에서 전환` : ''}
          </p>
        </div>
        <div className="row">
          {d.status === 'draft' && d.can.write && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('publish')}>
              공지
            </button>
          )}
          {live(d.status) && d.can.write && (
            <button type="button" className="btn" disabled={busy} onClick={() => setMode('extend')}>
              연장
            </button>
          )}
          {['draft', 'scheduled', 'running', 'closed'].includes(d.status) && d.can.write && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('cancel')}>
              취소
            </button>
          )}
        </div>
      </div>

      {live(d.status) && (
        <div className="clock" aria-live="polite">
          <span className="muted">{d.status === 'scheduled' ? '시작까지' : '종료까지'}</span>
          <strong className="mono">{fmtLeft(left)}</strong>
          <span className="muted">
            {d.status === 'running'
              ? `종료 ${when(d.endsAt)} · 연장 ${d.extensionCount}/${d.maxExtensions}회`
              : `시작 ${when(d.startsAt)}`}
          </span>
          <button type="button" className="btn" onClick={() => void refresh()}>
            새로고침
          </button>
        </div>
      )}

      {mode === 'publish' && (
        <div className="confirm">
          <strong>{d.code} 공지</strong>
          <span className="muted">
            초대 협력사 {d.supplierCount}곳에 메일과 포털로 알립니다. {when(d.startsAt)}에 시작해{' '}
            {when(d.endsAt)}에 종료됩니다(연장 가능).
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
                  '공지했습니다.',
                  `사용자가 ${d.code} 역경매를 협력사 ${d.supplierCount}곳에 공지했습니다.`,
                )
              }
            >
              공지 확정
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              닫기
            </button>
          </div>
        </div>
      )}
      {mode === 'extend' && (
        <label className="field">
          <span className="field-label">연장할 시간(분)</span>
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
          title={`${d.code} 종료 연장 (협력사에게 메일이 나갑니다)`}
          actionLabel={`${minutes}분 연장`}
          busy={busy || !(Number(minutes) >= 1)}
          onConfirm={(r) =>
            act(
              'auction_extend',
              { auctionId: d.id, minutes: Number(minutes), reason: r },
              '연장했습니다.',
              `사용자가 ${d.code} 역경매 종료를 ${minutes}분 연장했습니다. 사유: ${r}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={`${d.code} 취소${d.status !== 'draft' ? ' (협력사에게 메일이 나갑니다)' : ''}`}
          actionLabel="역경매 취소"
          danger
          busy={busy}
          onConfirm={(r) =>
            act(
              'auction_cancel',
              { auctionId: d.id, reason: r },
              '취소했습니다.',
              `사용자가 ${d.code} 역경매를 취소했습니다. 사유: ${r}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}
      {d.approval && (
        <div className="notice info">
          낙찰 결재 {d.approval.code}: {d.approval.statusLabel}
          {d.award ? ` · ${d.award.name} ${money(d.award.total)} ${d.currency}` : ''}
        </div>
      )}

      <div className="grid">
        <Field label="시작가(합계 상한)">
          {d.ceilingTotal !== null ? `${money(d.ceilingTotal)} ${d.currency}` : '없음'}
        </Field>
        <Field label="기준 금액">
          {d.baselineTotal !== null ? `${money(d.baselineTotal)} ${d.currency}` : null}
        </Field>
        <Field label="현재 최저">{d.bestTotal !== null ? `${money(d.bestTotal)} ${d.currency}` : null}</Field>
        <Field label="절감 (기준 대비)">
          {d.savings.vsBaselinePct !== null
            ? `${d.savings.vsBaselinePct}% · ${money(d.savings.amount)}`
            : null}
        </Field>
        <Field label="최소 인하폭">
          {d.decrementType === 'percent'
            ? `${d.decrementValue}%`
            : `${money(d.decrementValue)} ${d.currency}`}
        </Field>
        <Field label="자동 연장">
          {d.extensionMinutes
            ? `마감 ${d.extensionMinutes}분 안 입찰 시 (최대 ${d.maxExtensions}회)`
            : '없음'}
        </Field>
      </div>

      <div className="section">
        <h3>순위</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="num">순위</th>
                <th>협력사</th>
                <th className="num">최저 합계</th>
                <th className="num">기준 대비</th>
                <th className="num">입찰</th>
                <th>마지막 입찰</th>
                {d.status === 'closed' && d.can.award && <th>낙찰</th>}
              </tr>
            </thead>
            <tbody>
              {d.ranking.map((r) => (
                <tr key={r.supplierId} className={r.rank === 1 ? 'lead' : undefined}>
                  <td className="num">{r.rank ?? '-'}</td>
                  <td>
                    <strong>{r.name}</strong>
                    {!r.accepted && r.bestTotal === null && <span className="muted"> · 규칙 미동의</span>}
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
                          aria-label={`${r.name} 낙찰`}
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
          <h3>낙찰 상신</h3>
          <p className="muted">
            {picked?.name} {money(picked?.bestTotal)} {d.currency}
            {picked && picked.rank !== 1 ? ' — 1위가 아닙니다. 사유를 구체적으로 적어 주세요.' : ''}
          </p>
          <textarea
            className="input"
            style={{ width: '100%', minHeight: 64 }}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="상신 사유 (2자 이상)"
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
                  '낙찰 결재를 올렸습니다.',
                  `사용자가 ${d.code} 역경매 낙찰(${picked?.name}, ${money(picked?.bestTotal)} ${d.currency}) 결재를 올렸습니다.`,
                )
              }
            >
              결재 올리기
            </button>
          </div>
        </div>
      )}

      <div className="section">
        <h3>라인</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>라인</th>
                <th>품목</th>
                <th className="num">수량</th>
                <th className="num">목표 단가</th>
                <th className="num">1위 단가</th>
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
          <h3>입찰 내역 (최근 {d.bids.length}건)</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>시각</th>
                  <th>협력사</th>
                  <th className="num">합계</th>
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
