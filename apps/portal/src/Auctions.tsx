import { intlLocale, t } from '@zaidentia/shared/i18n';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { type FormEvent, useEffect, useRef, useState } from 'react';

const api = createApi('portal');

type Status = 'draft' | 'scheduled' | 'running' | 'closed' | 'awarding' | 'awarded' | 'cancelled';

interface Row {
  id: string;
  code: string;
  title: string;
  status: Status;
  statusLabel: string;
  startsAt: string;
  endsAt: string;
  result: 'awarded' | 'not_awarded' | null;
}

interface Auction {
  id: string;
  code: string;
  title: string;
  description: string | null;
  currency: string;
  status: Status;
  statusLabel: string;
  startsAt: string;
  endsAt: string;
  plannedEndsAt: string;
  serverTime: string;
  rules: {
    visibility: 'price' | 'rank';
    visibilityLabel: string;
    decrementText: string;
    extensionMinutes: number;
    maxExtensions: number;
    extensionCount: number;
    ceilingTotal: number | null;
  };
  paymentTerms: string | null;
  deliveryTerms: string | null;
  accepted: boolean;
  lines: Array<{
    id: string;
    lineNo: number;
    item: { code: string; name: string; spec: string | null };
    qty: number;
    uom: string;
    note: string | null;
  }>;
  myBest: number | null;
  myBestLines: Array<{ lineId: string; unitPrice: number }> | null;
  myRank: number | null;
  bidderCount: number;
  bestTotal: number | null;
  maxNextTotal: number | null;
  canBid: boolean;
  myBids: Array<{ total: number; at: string }>;
  result: { awarded: boolean } | null;
}

const TONE: Record<Status, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  draft: 'neutral',
  scheduled: 'info',
  running: 'warn',
  closed: 'neutral',
  awarding: 'neutral',
  awarded: 'neutral',
  cancelled: 'neutral',
};
const num = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const live = (s: Status) => s === 'scheduled' || s === 'running';
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`);

/** Reverse auctions the supplier is invited to: rules, live rank and bidding. */
export function AuctionsPage({
  openId,
  onOpen,
}: {
  openId: string | null;
  onOpen: (id: string | null) => void;
}) {
  return openId ? <AuctionView id={openId} onBack={() => onOpen(null)} /> : <AuctionList onOpen={onOpen} />;
}

function AuctionList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: Row[] }>('/auctions'));
  const rows = list.data?.items ?? [];
  return (
    <>
      <PageHead
        title={t`역경매`}
        description={t`초대받은 역경매입니다. 진행 시간 동안 단가를 낮춰 여러 번 입찰할 수 있습니다.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`번호`}</th>
              <th>{t`제목`}</th>
              <th>{t`상태`}</th>
              <th>{t`일정`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono small">{r.code}</td>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(r.id)}>
                    {r.title}
                  </button>
                </td>
                <td>
                  {r.result === 'awarded' ? (
                    <Badge tone="ok">{t`낙찰`}</Badge>
                  ) : r.result === 'not_awarded' ? (
                    <Badge tone="neutral">{t`미선정`}</Badge>
                  ) : (
                    <Badge tone={TONE[r.status]}>{r.statusLabel}</Badge>
                  )}
                </td>
                <td className="small">
                  {fmtDateTime(r.startsAt)} ~ {fmtDateTime(r.endsAt)}
                </td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={4} className="muted">
                  {t`초대받은 역경매가 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function useCountdown(target: string, serverTime: string) {
  const offset = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    offset.current = Date.parse(serverTime) - Date.now();
    setNow(Date.now() + offset.current);
  }, [serverTime]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset.current), 500);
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

function AuctionView({ id, onBack }: { id: string; onBack: () => void }) {
  const first = useLoad(() => api.get<Auction>(`/auctions/${id}`), [id]);
  const [a, setA] = useState<Auction | null>(null);
  useEffect(() => {
    if (first.data) setA(first.data);
  }, [first.data]);

  // Poll while the auction is live so rank, best price and the end time stay current.
  const status = a?.status;
  useEffect(() => {
    if (!status || !live(status)) return;
    const t = setInterval(async () => {
      try {
        setA(await api.get<Auction>(`/auctions/${id}`));
      } catch {
        // the next tick retries
      }
    }, 3000);
    return () => clearInterval(t);
  }, [id, status]);

  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!a) return <div className="muted">{t`불러오는 중…`}</div>;
  return <AuctionBody a={a} onChange={setA} onBack={onBack} />;
}

function AuctionBody({
  a,
  onChange,
  onBack,
}: {
  a: Auction;
  onChange: (a: Auction) => void;
  onBack: () => void;
}) {
  const left = useCountdown(a.status === 'scheduled' ? a.startsAt : a.endsAt, a.serverTime);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      a.lines.map((l) => [l.id, String(a.myBestLines?.find((x) => x.lineId === l.id)?.unitPrice ?? '')]),
    ),
  );
  const parse = (v: string) => Number(v.replace(/,/g, '').trim());
  const total =
    Math.round(
      a.lines.reduce((s, l) => {
        const p = parse(prices[l.id] ?? '');
        return s + (Number.isFinite(p) ? p * l.qty : 0);
      }, 0) * 100,
    ) / 100;
  const complete = a.lines.every((l) => (prices[l.id] ?? '').trim() !== '' && parse(prices[l.id]!) > 0);
  const tooHigh = a.maxNextTotal !== null && total > a.maxNextTotal;

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      onChange(await api.post<Auction>(`/auctions/${a.id}/accept`, {}));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function bid(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await api.post<Auction>(`/auctions/${a.id}/bids`, {
        lines: a.lines.map((l) => ({ lineId: l.id, unitPrice: parse(prices[l.id]!) })),
      });
      onChange(next);
      setNotice(
        t`입찰했습니다: 합계 ${num(next.myBest)} ${a.currency} (${fmtDateTime(next.serverTime)}). 순위는 위에서 실시간으로 바뀝니다.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn sm" onClick={onBack} style={{ marginBottom: 12 }}>
        {t`← 역경매 목록`}
      </button>
      <PageHead title={a.title} description={`${a.code} · ${a.statusLabel}`} />
      {a.result && (
        <div className={`notice ${a.result.awarded ? 'success' : ''}`}>
          {a.result.awarded
            ? t`낙찰되었습니다. 합의 단가는 단가 메뉴에서 확인하세요.`
            : t`이번 역경매에서는 선정되지 않았습니다.`}
        </div>
      )}
      {live(a.status) && (
        <div className="auction-clock card card-pad">
          <div>
            <div className="small muted">{a.status === 'scheduled' ? t`시작까지` : t`종료까지`}</div>
            <div className="auction-left">{fmtLeft(left)}</div>
            <div className="small muted">
              {a.status === 'scheduled'
                ? t`시작 ${fmtDateTime(a.startsAt)}`
                : t`종료 ${fmtDateTime(a.endsAt)}`}
              {a.rules.extensionCount > 0 && t` · ${a.rules.extensionCount}회 연장됨`}
            </div>
          </div>
          <div>
            <div className="small muted">{t`내 순위`}</div>
            <div className="auction-big">{a.myRank ? t`${a.myRank}위` : '-'}</div>
            <div className="small muted">{t`입찰 ${a.bidderCount}개사`}</div>
          </div>
          <div>
            <div className="small muted">{t`내 최저 합계`}</div>
            <div className="auction-big">{num(a.myBest)}</div>
            <div className="small muted">{a.currency}</div>
          </div>
          {a.rules.visibility === 'price' && (
            <div>
              <div className="small muted">{t`현재 최저 합계`}</div>
              <div className="auction-big">{num(a.bestTotal)}</div>
              <div className="small muted">{a.currency}</div>
            </div>
          )}
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: 16 }}>
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`입찰 규칙`}</h2>
          <dl className="kv">
            <dt>{t`진행`}</dt>
            <dd>
              {fmtDateTime(a.startsAt)} ~ {fmtDateTime(a.plannedEndsAt)}
            </dd>
            <dt>{t`시작가(합계 상한)`}</dt>
            <dd>{a.rules.ceilingTotal !== null ? `${num(a.rules.ceilingTotal)} ${a.currency}` : t`없음`}</dd>
            <dt>{t`최소 인하폭`}</dt>
            <dd>{t`내 직전 입찰보다 ${a.rules.decrementText} 이상`}</dd>
            <dt>{t`자동 연장`}</dt>
            <dd>
              {a.rules.extensionMinutes
                ? t`마감 ${a.rules.extensionMinutes}분 안에 입찰이 들어오면 ${a.rules.extensionMinutes}분 연장 (최대 ${a.rules.maxExtensions}회)`
                : t`없음`}
            </dd>
            <dt>{t`공개 범위`}</dt>
            <dd>
              {a.rules.visibility === 'price'
                ? t`현재 최저 합계와 내 순위`
                : t`내 순위만 (다른 회사 가격 비공개)`}
            </dd>
            <dt>{t`결제·인도`}</dt>
            <dd>
              {a.paymentTerms ?? '-'} / {a.deliveryTerms ?? '-'}
            </dd>
          </dl>
          {a.description && <p className="small">{a.description}</p>}
        </div>
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`내 입찰 내역`}</h2>
          {a.myBids.length === 0 ? (
            <p className="muted small">{t`아직 입찰하지 않았습니다.`}</p>
          ) : (
            <table>
              <tbody>
                {a.myBids.map((b) => (
                  <tr key={b.at}>
                    <td className="small mono">{fmtDateTime(b.at)}</td>
                    <td className="num">
                      {num(b.total)} {a.currency}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {live(a.status) && !a.accepted && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`규칙 동의`}</h2>
          <label className="row small">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            {t`위 입찰 규칙을 확인했으며, 제출한 입찰은 취소할 수 없고 낙찰 시 이 가격으로 공급하는 데 동의합니다.`}
          </label>
          <div className="row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn primary"
              disabled={!agree || busy}
              onClick={() => void accept()}
            >
              {t`동의하고 참여`}
            </button>
          </div>
        </div>
      )}

      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}

      <form className="card" style={{ overflow: 'auto', marginBottom: 16 }} onSubmit={bid}>
        <table>
          <thead>
            <tr>
              <th style={{ minWidth: 200 }}>{t`품목`}</th>
              <th className="num">{t`수량`}</th>
              <th>{t`단가 (${a.currency})`}</th>
              <th className="num">{t`금액`}</th>
            </tr>
          </thead>
          <tbody>
            {a.lines.map((l) => {
              const p = parse(prices[l.id] ?? '');
              return (
                <tr key={l.id}>
                  <td>
                    <strong>{l.item.name}</strong>
                    <div className="small muted">
                      {l.lineNo} · {l.item.code}
                      {l.item.spec ? ` · ${l.item.spec}` : ''}
                    </div>
                    {l.note && <div className="small">{l.note}</div>}
                  </td>
                  <td className="num small">
                    {num(l.qty)} {l.uom}
                  </td>
                  <td>
                    <input
                      className="input num"
                      style={{ width: 130 }}
                      inputMode="decimal"
                      aria-label={t`${l.item.name} 입찰 단가`}
                      disabled={!a.canBid}
                      value={prices[l.id] ?? ''}
                      onChange={(e) => setPrices((cur) => ({ ...cur, [l.id]: e.target.value }))}
                    />
                  </td>
                  <td className="num small">
                    {Number.isFinite(p) && p > 0 ? num(Math.round(p * l.qty * 100) / 100) : '-'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="card-pad row">
          <span>
            {t`입찰 합계`} <strong>{num(total)}</strong> {a.currency}
          </span>
          {a.maxNextTotal !== null && (
            <span className={tooHigh ? 'cost-mismatch' : 'small muted'}>
              {t`입찰 가능한 최고 합계 ${num(a.maxNextTotal)}`}
              {tooHigh ? t` · ${num(Math.round((total - a.maxNextTotal) * 100) / 100)} 더 낮춰야 합니다` : ''}
            </span>
          )}
          <span className="spacer" />
          <button type="submit" className="btn primary" disabled={!a.canBid || busy || !complete || tooHigh}>
            {busy ? t`입찰 중…` : t`입찰`}
          </button>
        </div>
        {!a.canBid && live(a.status) && (
          <div className="card-pad small muted" style={{ paddingTop: 0 }}>
            {a.status === 'scheduled'
              ? t`시작 시각이 되면 입찰할 수 있습니다.`
              : t`규칙에 동의하면 입찰할 수 있습니다.`}
          </div>
        )}
      </form>
    </>
  );
}
