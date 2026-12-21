import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { AUCTION_STATUS_LABELS, AUCTION_STATUSES } from '@zaidentia/shared/labels';
import { StrictMode, useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, openInOwnView, rememberList } from '../shared/nav.js';
import { Badge, Empty, Field, fmtQty, Loading, Notice, Pager, ReasonConfirm, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Field as FormField } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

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
  if (!data)
    return error ? (
      <div className="app">
        <Notice tone="error">{error}</Notice>
      </div>
    ) : (
      <Loading />
    );
  return (
    <main className="app">
      {error && <Notice tone="error">{error}</Notice>}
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
        <Empty>{t`역경매가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`제목`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`일정`}</TableHead>
              <TableHead className="num">{t`입찰`}</TableHead>
              <TableHead className="num">{t`최저 합계`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((a) => (
              <TableRow
                key={a.id}
                className="clickable"
                onClick={() => void go('auction_get', { auctionId: a.id })}
              >
                <TableCell className="mono">{a.code}</TableCell>
                <TableCell>
                  <strong>{a.title}</strong>
                  <div className="muted text-xs">
                    {t`${a.lineCount}개 라인`} · {a.visibilityLabel}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={TONE[a.status]}>{a.statusLabel}</Badge>
                </TableCell>
                <TableCell className="muted">
                  {when(a.startsAt)}
                  <br />~ {when(a.endsAt)}
                </TableCell>
                <TableCell className="num">
                  {a.bidderCount}/{a.supplierCount}
                </TableCell>
                <TableCell className="num">{money(a.bestTotal)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
  const formId = useId();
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
      {notice && <Notice tone="success">{notice}</Notice>}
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
            <Button size="sm" disabled={busy} onClick={() => setMode('publish')}>
              {t`공지`}
            </Button>
          )}
          {live(d.status) && d.can.write && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setMode('extend')}>
              {t`연장`}
            </Button>
          )}
          {['draft', 'scheduled', 'running', 'closed'].includes(d.status) && d.can.write && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('action')`취소`}
            </Button>
          )}
          {d.rfx && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void openInOwnView(view, t`RFx ${d.rfx!.code} 보여줘`)}
            >
              {t`RFx 보기`}
            </Button>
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
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            {t`새로고침`}
          </Button>
        </div>
      )}

      {mode === 'publish' && (
        <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
          <strong>{t`${d.code} 공지`}</strong>
          <span className="muted">
            {t`초대 협력사 ${d.supplierCount}곳에 메일과 포털로 알립니다. ${when(d.startsAt)}에 시작해 ${when(d.endsAt)}에 종료됩니다(연장 가능).`}
          </span>
          <div className="row">
            <Button
              size="sm"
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
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {t`닫기`}
            </Button>
          </div>
        </div>
      )}
      {mode === 'extend' && (
        <FormField label={t`연장할 시간(분)`} htmlFor={`${formId}-minutes`}>
          <Input
            id={`${formId}-minutes`}
            className="h-8 w-32"
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
          />
        </FormField>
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
        <Notice tone="info">
          {t`낙찰 결재 ${d.approval.code}: ${d.approval.statusLabel}`}
          {d.award ? ` · ${d.award.name} ${money(d.award.total)} ${d.currency}` : ''}
        </Notice>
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

      <Section title={t`순위`}>
        <RadioGroup className="block" value={winner ?? ''} onValueChange={setWinner} aria-label={t`낙찰자`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="num">{t`순위`}</TableHead>
                <TableHead>{t`협력사`}</TableHead>
                <TableHead className="num">{t`최저 합계`}</TableHead>
                <TableHead className="num">{t`기준 대비`}</TableHead>
                <TableHead className="num">{t`입찰`}</TableHead>
                <TableHead>{t`마지막 입찰`}</TableHead>
                {d.status === 'closed' && d.can.award && <TableHead>{tx('action')`낙찰`}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.ranking.map((r) => (
                <TableRow key={r.supplierId} className={r.rank === 1 ? 'lead' : undefined}>
                  <TableCell className="num">{r.rank ?? '-'}</TableCell>
                  <TableCell>
                    <strong>{r.name}</strong>
                    {!r.accepted && r.bestTotal === null && (
                      <span className="muted"> {t`· 규칙 미동의`}</span>
                    )}
                  </TableCell>
                  <TableCell className="num">{money(r.bestTotal)}</TableCell>
                  <TableCell className="num">{r.savingPct !== null ? `-${r.savingPct}%` : '-'}</TableCell>
                  <TableCell className="num">{r.bidCount}</TableCell>
                  <TableCell className="muted">{when(r.lastBidAt)}</TableCell>
                  {d.status === 'closed' && d.can.award && (
                    <TableCell>
                      {r.bestTotal !== null && (
                        <RadioGroupItem value={r.supplierId} aria-label={t`${r.name} 낙찰`} />
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </RadioGroup>
      </Section>

      {d.status === 'closed' && d.can.award && bidders.length > 0 && (
        <Section title={t`낙찰 상신`}>
          <p className="muted m-0">
            {picked?.name} {money(picked?.bestTotal)} {d.currency}
            {picked && picked.rank !== 1 ? t` — 1위가 아닙니다. 사유를 구체적으로 적어 주세요.` : ''}
          </p>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t`상신 사유 (2자 이상)`}
          />
          <div className="row">
            <Button
              size="sm"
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
            </Button>
          </div>
        </Section>
      )}

      <Section title={t`라인`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`라인`}</TableHead>
              <TableHead>{t`품목`}</TableHead>
              <TableHead className="num">{t`수량`}</TableHead>
              <TableHead className="num">{t`목표 단가`}</TableHead>
              <TableHead className="num">{t`1위 단가`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="mono">{l.lineNo}</TableCell>
                <TableCell>
                  <strong>{l.item.name}</strong>
                  <div className="mono">{l.item.code}</div>
                </TableCell>
                <TableCell className="num">
                  {fmtQty(l.qty)} {l.uom}
                </TableCell>
                <TableCell className="num">{money(l.targetPrice)}</TableCell>
                <TableCell className="num">{money(l.leaderUnitPrice)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      {d.bids.length > 0 && (
        <Section title={t`입찰 내역 (최근 ${d.bids.length}건)`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`시각`}</TableHead>
                <TableHead>{t`협력사`}</TableHead>
                <TableHead className="num">{t`합계`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.bids.map((b) => (
                <TableRow key={`${b.at}-${b.supplierName}`}>
                  <TableCell className="mono">{when(b.at)}</TableCell>
                  <TableCell>{b.supplierName}</TableCell>
                  <TableCell className="num">{money(b.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuctionApp />
  </StrictMode>,
);
