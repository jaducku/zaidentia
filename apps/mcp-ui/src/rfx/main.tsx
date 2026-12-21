import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { RFX_STATUS_LABELS, RFX_STATUSES } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Field, fmtQty, Loading, Pager, ReasonConfirm } from '../shared/ui.js';
import '../shared/styles.css';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type RfxStatus = 'draft' | 'published' | 'closed' | 'opened' | 'awarding' | 'awarded' | 'cancelled';
type SupplierStatus = 'invited' | 'viewed' | 'declined' | 'quoted';

interface Summary {
  id: string;
  code: string;
  rfxType: 'rfi' | 'rfq' | 'rfp';
  typeLabel: string;
  title: string;
  status: RfxStatus;
  statusLabel: string;
  currency: string;
  currentRound: number;
  dueAt: string | null;
  lineCount: number;
  supplierCount: number;
  respondedCount: number;
  owner: string | null;
}

interface Detail extends Summary {
  description: string | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  sealed: boolean;
  costBreakdown: 'none' | 'optional' | 'required';
  costBreakdownLabel: string;
  sourceBom: { id: string; itemCode: string; revision: string } | null;
  lines: Array<{
    id: string;
    lineNo: number;
    item: { code: string; name: string; spec: string | null };
    qty: number;
    uom: string;
    needBy: string | null;
    targetPrice: number | null;
    note: string | null;
  }>;
  rounds: Array<{
    round: number;
    dueAt: string;
    message: string | null;
    openedAt: string | null;
    openedBy: string | null;
  }>;
  suppliers: Array<{
    supplier: { id: string; code: string; name: string };
    status: SupplierStatus;
    statusLabel: string;
    source: 'avl' | 'manual';
    activeRound: number;
    inCurrentRound: boolean;
    declineReason: string | null;
    quote: { round: number; revision: number; submittedAt: string; totalAmount: number | null } | null;
  }>;
  messages: Array<{
    id: string;
    parentId: string | null;
    authorType: 'buyer' | 'supplier';
    supplier: { id: string; name: string } | null;
    authorName: string | null;
    body: string;
    isPublic: boolean;
    createdAt: string;
    answered: boolean;
  }>;
  awards: Array<{
    lineNo: number;
    itemCode: string;
    supplier: { name: string };
    qty: number;
    unitPrice: number;
    amount: number;
    status: string;
  }>;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  sealedNow: boolean;
  canOpen: boolean;
  can: { write: boolean; open: boolean; award: boolean };
  unansweredQuestions: number;
}

interface Cell {
  supplierId: string;
  round: number;
  noBid: boolean;
  unitPrice: number | null;
  amount: number | null;
  leadTimeDays: number | null;
  moq: number | null;
  toolingCost: number | null;
  tco: number | null;
  rank: number | null;
  vsTargetPct: number | null;
  vsShouldCostPct: number | null;
  hasCostBreakdown: boolean;
  prevRoundPrice: number | null;
  remark: string | null;
}

interface Comparison {
  rfx: Summary;
  openedRounds: number[];
  suppliers: Array<{
    supplierId: string;
    code: string;
    name: string;
    round: number;
    validUntil: string | null;
    paymentTerms: string | null;
    note: string | null;
    total: number;
    tco: number;
    linesBid: number;
    avgLeadTimeDays: number | null;
  }>;
  lines: Array<{
    lineId: string;
    lineNo: number;
    item: { code: string; name: string };
    qty: number;
    uom: string;
    targetPrice: number | null;
    currentPrice: { unitPrice: number; supplierName: string } | null;
    shouldCost: number | null;
    cells: Cell[];
  }>;
  recommendation: {
    perLine: Array<{ lineId: string; supplierId: string }>;
    perLineTotal: number;
    singleSupplier: { supplierId: string; name: string; tco: number } | null;
  };
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'rfx_list'; page: Page<Summary>; query: Record<string, unknown> }
  | { kind: 'rfx'; rfx: Detail }
  | { kind: 'rfx_compare'; comparison: Comparison }
  | { kind: 'rfx_cost'; cost: CostDetail };

type CostCategory = 'material' | 'process' | 'overhead' | 'logistics' | 'profit' | 'other';
const COST_CATEGORIES: Array<[CostCategory, string]> = [
  ['material', msg('재료비')],
  ['process', msg('가공비')],
  ['overhead', msg('경비·관리비')],
  ['logistics', msg('물류·포장비')],
  ['profit', msg('이윤')],
  ['other', msg('기타')],
];
interface CostLine {
  category: CostCategory;
  name: string;
  spec?: string | null;
  qty?: number | null;
  unit?: string | null;
  unitCost?: number | null;
  amount: number;
}
interface CostBlock {
  total: number;
  totals: Partial<Record<CostCategory, number>>;
  lines: CostLine[];
}
interface CostDetail {
  rfx: Summary;
  line: {
    lineId: string;
    lineNo: number;
    item: { code: string; name: string };
    qty: number;
    uom: string;
    targetPrice: number | null;
    currentPrice: { unitPrice: number; supplierName: string } | null;
  };
  shouldCost: (CostBlock & { basis: string | null }) | null;
  suppliers: Array<{
    supplierId: string;
    name: string;
    unitPrice: number;
    rank: number | null;
    vsShouldCostPct: number | null;
    breakdown: CostBlock | null;
    categoryDiffPct: Partial<Record<CostCategory, number | null>>;
  }>;
}

const STATUS_TONE: Record<RfxStatus, Tone> = {
  draft: 'neutral',
  published: 'info',
  closed: 'warn',
  opened: 'warn',
  awarding: 'info',
  awarded: 'ok',
  cancelled: 'neutral',
};
const SUP_TONE: Record<SupplierStatus, Tone> = {
  invited: 'neutral',
  viewed: 'info',
  declined: 'bad',
  quoted: 'ok',
};

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '-';
/** datetime-local value (browser local time) → ISO with offset. */
const toIso = (local: string) => new Date(local).toISOString();
const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;

function RfxApp() {
  const view = useSrmView<ViewData>('rfx');
  const { data, error } = view;
  if (!data) return error ? <div className="app notice error">{error}</div> : <Loading />;
  return (
    <main className="app">
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {data.kind === 'rfx_list' && <ListView data={data} view={view} />}
      {data.kind === 'rfx' && <DetailView d={data.rfx} view={view} />}
      {data.kind === 'rfx_compare' && <CompareView c={data.comparison} view={view} />}
      {data.kind === 'rfx_cost' && <CostView c={data.cost} view={view} />}
    </main>
  );
}

type View = ReturnType<typeof useSrmView<ViewData>>;

function ListView({ data, view }: { data: Extract<ViewData, { kind: 'rfx_list' }>; view: View }) {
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
  rememberList('rfx_list', { ...data.query, page: page.page });
  const { status: _s, mine: _m, ...rest } = data.query;
  const status = (data.query.status as string[] | undefined) ?? [];
  const mine = data.query.mine === true;
  const search = (next: { status: string[]; mine: boolean }) =>
    void go('rfx_list', {
      ...rest,
      ...(next.status.length ? { status: next.status } : {}),
      ...(next.mine ? { mine: true } : {}),
      page: 1,
    });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`견적 요청 (RFx)`}</h1>
          <p className="subtitle">
            {t`“브래킷 100개 RFQ 만들어줘”처럼 대화로 작성하고, 발송·개찰·낙찰은 이 화면에서 합니다.`}
          </p>
        </div>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={RFX_STATUSES.map((v) => ({ value: v, label: RFX_STATUS_LABELS[v] }))}
          selected={status}
          disabled={busy}
          onChange={(values) => search({ status: values, mine })}
        />
        <MultiSelect
          label={t`조건`}
          options={[{ value: 'mine', label: t`내 담당` }]}
          selected={mine ? ['mine'] : []}
          disabled={busy}
          onChange={(values) => search({ status, mine: values.includes('mine') })}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <div className="empty">{t`RFx가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`번호`}</th>
                <th>{t`제목`}</th>
                <th>{t`상태`}</th>
                <th>{tx('field')`마감`}</th>
                <th className="num">{t`응답`}</th>
                <th>{t`담당`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => void go('rfx_get', { rfxId: r.id })}>
                  <td className="mono">{r.code}</td>
                  <td>
                    <strong>{r.title}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {r.typeLabel} · {t`${r.lineCount}개 라인`}
                      {r.currentRound > 1 ? t` · ${r.currentRound}차` : ''}
                    </div>
                  </td>
                  <td>
                    <Badge tone={STATUS_TONE[r.status]}>{r.statusLabel}</Badge>
                  </td>
                  <td className="muted">{when(r.dueAt)}</td>
                  <td className="num">
                    {r.respondedCount}/{r.supplierCount}
                  </td>
                  <td className="muted">{r.owner ?? '-'}</td>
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
        onPage={(p) => void go('rfx_list', { ...data.query, page: p })}
      />
    </>
  );
}

function DetailView({ d, view }: { d: Detail; view: View }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<'none' | 'publish' | 'cancel' | 'extend' | 'open'>('none');
  const [due, setDue] = useState(() => localInput(new Date(Date.now() + 3 * 86400_000)));
  const [extendReason, setExtendReason] = useState('');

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
      const next = await view.call<ViewData>(tool, args);
      view.setData(next);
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

  const pending = d.suppliers.filter(
    (s) => s.inCurrentRound && (s.status === 'invited' || s.status === 'viewed'),
  );
  const canCancel = d.can.write && !['awarded', 'cancelled', 'awarding'].includes(d.status);
  return (
    <>
      {notice && <div className="notice success">{notice}</div>}
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.title}</h1>
            <Badge tone={STATUS_TONE[d.status]}>{d.statusLabel}</Badge>
            {d.sealed && <span className="tag">{t`밀봉`}</span>}
            {d.costBreakdown !== 'none' && (
              <span className="tag">{t`원가 내역 ${d.costBreakdownLabel}`}</span>
            )}
          </div>
          <p className="subtitle mono">
            {d.code} · {d.typeLabel}
            {d.currentRound > 1 ? t` · ${d.currentRound}차` : ''} · {t`담당 ${d.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {d.status === 'draft' && d.can.write && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('publish')}>
              {tx('action')`발송`}
            </button>
          )}
          {d.canOpen && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('open')}>
              {t`개찰`}
            </button>
          )}
          {(d.status === 'opened' ||
            d.status === 'awarding' ||
            d.status === 'awarded' ||
            (!d.sealed && d.status !== 'draft')) && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void act('rfx_compare', { rfxId: d.id }, '', t`사용자가 ${d.code} 견적 비교표를 열었습니다.`)
              }
            >
              {t`견적 비교`}
            </button>
          )}
          {(d.status === 'published' || d.status === 'closed') && d.can.write && (
            <button type="button" className="btn" disabled={busy} onClick={() => setMode('extend')}>
              {t`마감 변경`}
            </button>
          )}
          {canCancel && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('action')`취소`}
            </button>
          )}
          <BackToList go={go} busy={busy} tool="rfx_list" />
        </div>
      </div>

      {mode === 'publish' && (
        <div className="confirm">
          <strong>{t`협력사 ${d.suppliers.length}곳에 발송합니다. 마감 ${when(d.dueAt)}`}</strong>
          <span className="muted">
            {t`발송하면 협력사에게 메일이 나가고 포털에서 요청을 볼 수 있습니다. 발송 후에는 라인을 바꿀 수 없습니다.`}
          </span>
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() =>
                act(
                  'rfx_publish',
                  { rfxId: d.id },
                  t`발송했습니다.`,
                  t`사용자가 ${d.code}를 협력사 ${d.suppliers.length}곳에 발송했습니다.`,
                )
              }
            >
              {t`발송 확정`}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
          </div>
        </div>
      )}
      {mode === 'open' && (
        <div className="confirm">
          <strong>{t`${d.currentRound}차 견적을 개찰합니다.`}</strong>
          <span className="muted">
            {t`개찰하면 제출된 견적 금액이 담당자에게 공개되며 되돌릴 수 없습니다. 개찰 기록은 감사 로그에 남습니다.`}
            {pending.length === 0 && d.status === 'published'
              ? t` 모든 협력사가 응답해 마감 전 개찰합니다.`
              : ''}
          </span>
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() =>
                act(
                  'rfx_open',
                  { rfxId: d.id },
                  t`개찰했습니다. [견적 비교]에서 비교표를 보세요.`,
                  t`사용자가 ${d.code} ${d.currentRound}차를 개찰했습니다. rfx_compare로 비교 결과를 볼 수 있습니다.`,
                )
              }
            >
              {t`개찰 확정`}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
          </div>
        </div>
      )}
      {mode === 'extend' && (
        <form
          className="confirm"
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              'rfx_extend',
              { rfxId: d.id, dueAt: toIso(due), reason: extendReason.trim() },
              t`마감을 변경했습니다.`,
              t`사용자가 ${d.code} 마감을 ${due}(으)로 변경했습니다. 사유: ${extendReason}`,
            );
          }}
        >
          <strong>{t`마감 변경 (협력사에게 메일이 나갑니다)`}</strong>
          <input
            className="input"
            type="datetime-local"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            required
          />
          <textarea
            value={extendReason}
            onChange={(e) => setExtendReason(e.target.value)}
            placeholder={t`사유 (2자 이상)`}
            required
            minLength={2}
          />
          <div className="row">
            <button type="submit" className="btn primary" disabled={busy || extendReason.trim().length < 2}>
              {tx('action')`변경`}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
          </div>
        </form>
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`${d.code} 취소${d.status !== 'draft' ? t` (협력사에게 취소 메일이 나갑니다)` : ''}`}
          actionLabel={t`RFx 취소`}
          danger
          busy={busy}
          onConfirm={(reason) =>
            act(
              'rfx_cancel',
              { rfxId: d.id, reason },
              t`취소했습니다.`,
              t`사용자가 ${d.code}를 취소했습니다. 사유: ${reason}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}

      <div className="grid">
        <Field label={tx('field')`마감`}>{when(d.dueAt)}</Field>
        <Field label={t`통화`}>{d.currency}</Field>
        <Field label={t`결제 조건`}>{d.paymentTerms}</Field>
        <Field label={t`인도 조건`}>{d.deliveryTerms}</Field>
        <Field label={t`응답`}>{t`${d.respondedCount}/${d.supplierCount}곳`}</Field>
        {d.sourceBom && (
          <Field label={t`원천 BOM`}>
            {d.sourceBom.itemCode} Rev.{d.sourceBom.revision}
          </Field>
        )}
      </div>
      {d.description && <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{d.description}</p>}
      {d.approval && (
        <div className="notice info">
          {t`낙찰 결재 ${d.approval.code}: ${d.approval.statusLabel}`}
          {d.approval.status === 'pending' && t` — 결재함(approval_list)에서 진행 상황을 볼 수 있습니다.`}
        </div>
      )}
      {d.sealedNow && d.status !== 'draft' && (
        <div className="notice info">{t`밀봉 견적: 개찰 전에는 제출 여부만 보이고 금액은 보이지 않습니다.`}</div>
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
                <th>{t`납기`}</th>
                <th className="num">{t`목표 단가(내부)`}</th>
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.id}>
                  <td className="mono">{l.lineNo}</td>
                  <td>
                    <strong>{l.item.name}</strong>
                    <div className="mono">
                      {[l.item.code, l.item.spec, l.note].filter(Boolean).join(' · ')}
                    </div>
                  </td>
                  <td className="num">
                    {fmtQty(l.qty)} {l.uom}
                  </td>
                  <td className="muted">{l.needBy ?? '-'}</td>
                  <td className="num">{money(l.targetPrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="section">
        <h3>{t`협력사`}</h3>
        {d.suppliers.length === 0 ? (
          <div className="muted">{t`초대한 협력사가 없습니다. 대화로 “AVL 협력사 초대해줘”라고 요청하세요.`}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t`협력사`}</th>
                  <th>{t`응답`}</th>
                  <th>{t`견적`}</th>
                  <th className="num">{t`합계`}</th>
                </tr>
              </thead>
              <tbody>
                {d.suppliers.map((s) => (
                  <tr key={s.supplier.id}>
                    <td>
                      <strong>{s.supplier.name}</strong>
                      <div className="mono">
                        {s.supplier.code}
                        {s.source === 'avl' ? ' · AVL' : ''}
                        {!s.inCurrentRound && d.currentRound > 1 ? t` · ${s.activeRound}차까지 참여` : ''}
                      </div>
                    </td>
                    <td>
                      <Badge tone={SUP_TONE[s.status]}>{s.statusLabel}</Badge>
                      {s.declineReason && (
                        <div className="muted" style={{ fontSize: 12 }}>
                          {s.declineReason}
                        </div>
                      )}
                    </td>
                    <td className="muted">
                      {s.quote
                        ? t`${s.quote.round}차 · ${when(s.quote.submittedAt)}${s.quote.revision > 1 ? t` (수정 ${s.quote.revision - 1}회)` : ''}`
                        : '-'}
                    </td>
                    <td className="num">
                      {s.quote ? (s.quote.totalAmount === null ? t`밀봉` : money(s.quote.totalAmount)) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <QnA d={d} view={view} onChanged={(msg) => setNotice(msg)} />

      {d.awards.length > 0 && (
        <div className="section">
          <h3>
            {t`낙찰`}
            {d.status === 'awarding' ? t` (결재 대기)` : ''}
          </h3>
          <ul className="list">
            {d.awards.map((a) => (
              <li key={`${a.lineNo}-${a.supplier.name}`}>
                <span className="mono">{a.lineNo}</span>
                <span>{a.itemCode}</span>
                <strong>{a.supplier.name}</strong>
                <span>
                  {fmtQty(a.qty)} × {money(a.unitPrice)} = {money(a.amount)} {d.currency}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.rounds.length > 1 && (
        <div className="section">
          <h3>{t`차수`}</h3>
          <ul className="list">
            {d.rounds.map((r) => (
              <li key={r.round}>
                <strong>{t`${r.round}차`}</strong>
                <span className="muted">{t`마감 ${when(r.dueAt)}`}</span>
                <span className="muted">
                  {r.openedAt ? t`개찰 ${when(r.openedAt)} (${r.openedBy ?? '-'})` : t`미개찰`}
                </span>
                {r.message && <span>{r.message}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function QnA({ d, view, onChanged }: { d: Detail; view: View; onChanged: (msg: string) => void }) {
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [isPublic, setPublic] = useState(true);
  const [busy, setBusy] = useState(false);
  const questions = d.messages.filter((m) => !m.parentId);
  const replies = (id: string) => d.messages.filter((m) => m.parentId === id);
  if (d.status === 'draft') return null;
  async function send(questionId: string | null) {
    setBusy(true);
    try {
      const next = await view.call<ViewData>('rfx_answer', {
        rfxId: d.id,
        ...(questionId ? { questionId } : {}),
        body: body.trim(),
        public: isPublic,
      });
      view.setData(next);
      view.setError(null);
      setReplyTo(null);
      setBody('');
      onChanged(questionId ? t`답변을 보냈습니다.` : t`공지를 보냈습니다.`);
      await view.informModel(
        questionId
          ? t`사용자가 ${d.code}에 질문 답변을 보냈습니다: ${body.trim()}`
          : t`사용자가 ${d.code}에 공지을 보냈습니다: ${body.trim()}`,
      );
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  const form = (questionId: string | null) => (
    <form
      className="confirm"
      onSubmit={(e) => {
        e.preventDefault();
        void send(questionId);
      }}
    >
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={questionId ? t`답변` : t`모든 초대 협력사에게 보낼 공지`}
        required
      />
      {questionId && (
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} />
          {t`모든 초대 협력사에게 공개 (질문한 회사는 밝혀지지 않음)`}
        </label>
      )}
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy || !body.trim()}>
          {t`보내기`}
        </button>
        <button type="button" className="btn" onClick={() => setReplyTo(null)}>
          {t`닫기`}
        </button>
      </div>
    </form>
  );
  return (
    <div className="section">
      <div className="row">
        <h3 style={{ margin: 0 }}>
          {t`질의응답`}
          {d.unansweredQuestions > 0 ? t` · 미답변 ${d.unansweredQuestions}건` : ''}
        </h3>
        <span className="spacer" />
        {d.can.write && replyTo === null && (
          <button type="button" className="btn" onClick={() => setReplyTo('')}>
            {t`공지 보내기`}
          </button>
        )}
      </div>
      {replyTo === '' && form(null)}
      {questions.length === 0 ? (
        <div className="muted">{t`질의응답이 없습니다.`}</div>
      ) : (
        <ul className="list" style={{ marginTop: 8 }}>
          {questions.map((q) => (
            <li key={q.id} style={{ display: 'block' }}>
              <div className="muted" style={{ fontSize: 12 }}>
                {q.authorType === 'buyer' ? t`공지 · ${q.authorName ?? ''}` : q.supplier?.name} ·{' '}
                {when(q.createdAt)}
                {!q.answered && <Badge tone="warn">{t`미답변`}</Badge>}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{q.body}</div>
              {replies(q.id).map((r) => (
                <div key={r.id} className="reply">
                  <div className="muted" style={{ fontSize: 12 }}>
                    {r.isPublic ? t`답변 (공개)` : t`답변 (질문 협력사에게만)`} · {r.authorName} ·{' '}
                    {when(r.createdAt)}
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{r.body}</div>
                </div>
              ))}
              {q.authorType === 'supplier' && !q.answered && d.can.write && replyTo !== q.id && (
                <button type="button" className="btn ghost" onClick={() => setReplyTo(q.id)}>
                  {t`답변하기`}
                </button>
              )}
              {replyTo === q.id && form(q.id)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Pick = Record<string, Record<string, string>>; // lineId → supplierId → qty text

function CompareView({ c, view }: { c: Comparison; view: View }) {
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<Pick>({});
  const [reason, setReason] = useState('');
  const [round, setRound] = useState<{ ids: Set<string>; due: string; message: string } | null>(null);
  const canAct = c.rfx.status === 'opened';
  const name = new Map(c.suppliers.map((s) => [s.supplierId, s.name]));

  const applyPerLine = () => {
    const next: Pick = {};
    for (const r of c.recommendation.perLine) {
      const line = c.lines.find((l) => l.lineId === r.lineId)!;
      next[r.lineId] = { [r.supplierId]: String(line.qty) };
    }
    setPick(next);
  };
  const applySingle = (supplierId: string) => {
    const next: Pick = {};
    for (const l of c.lines)
      if (l.cells.some((x) => x.supplierId === supplierId && x.unitPrice !== null))
        next[l.lineId] = { [supplierId]: String(l.qty) };
    setPick(next);
  };
  const toggle = (lineId: string, supplierId: string, qty: number) =>
    setPick((cur) => {
      const line = { ...(cur[lineId] ?? {}) };
      if (supplierId in line) delete line[supplierId];
      else line[supplierId] = String(Object.keys(line).length ? 0 : qty);
      return { ...cur, [lineId]: line };
    });
  const setQty = (lineId: string, supplierId: string, v: string) =>
    setPick((cur) => ({ ...cur, [lineId]: { ...(cur[lineId] ?? {}), [supplierId]: v } }));

  const awards = Object.entries(pick).flatMap(([lineId, m]) =>
    Object.entries(m).map(([supplierId, q]) => ({ lineId, supplierId, qty: Number(q.replace(/,/g, '')) })),
  );
  const total = awards.reduce((s, a) => {
    const cell = c.lines.find((l) => l.lineId === a.lineId)?.cells.find((x) => x.supplierId === a.supplierId);
    return s + (cell?.unitPrice ?? 0) * (Number.isFinite(a.qty) ? a.qty : 0);
  }, 0);
  const overLines = c.lines.filter(
    (l) => awards.filter((a) => a.lineId === l.lineId).reduce((s, a) => s + a.qty, 0) > l.qty + 1e-9,
  );

  async function propose() {
    setBusy(true);
    try {
      const next = await view.call<ViewData>('rfx_award_propose', {
        rfxId: c.rfx.id,
        awards: awards.filter((a) => a.qty > 0),
        reason: reason.trim(),
      });
      view.setData(next);
      view.setError(null);
      await view.informModel(
        t`사용자가 ${c.rfx.code} 낙찰 결재를 올렸습니다 (${awards.length}건, ${money(total)} ${c.rfx.currency}). 사유: ${reason.trim()}`,
      );
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  async function newRound() {
    if (!round) return;
    setBusy(true);
    try {
      const next = await view.call<ViewData>('rfx_new_round', {
        rfxId: c.rfx.id,
        supplierIds: [...round.ids],
        dueAt: toIso(round.due),
        message: round.message.trim(),
      });
      view.setData(next);
      view.setError(null);
      await view.informModel(
        t`사용자가 ${c.rfx.code} 재견적(다음 차수)을 협력사 ${round.ids.size}곳에 요청했습니다.`,
      );
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{t`견적 비교 · ${c.rfx.title}`}</h1>
            <Badge tone={STATUS_TONE[c.rfx.status]}>{c.rfx.statusLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {c.rfx.code} · {t`${c.openedRounds.join(', ')}차 개찰분`} · {c.rfx.currency} ·{' '}
            {t`순위는 총소유비용(단가×max(수량, MOQ)+일회성 비용) 기준`}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={async () => {
            try {
              view.setData(await view.call<ViewData>('rfx_get', { rfxId: c.rfx.id }));
            } catch (err) {
              view.setError(errText(err));
            }
          }}
        >
          {t`RFx 상세`}
        </button>
      </div>

      <div className="table-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th>{t`라인 / 품목`}</th>
              {c.suppliers.map((s) => (
                <th key={s.supplierId} className="num">
                  {s.name}
                  <div className="muted" style={{ fontWeight: 400 }}>
                    {t`${s.round}차`} · {t`${s.linesBid}/${c.lines.length}라인`}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {c.lines.map((l) => (
              <tr key={l.lineId}>
                <td>
                  <strong>
                    {l.lineNo} {l.item.name}
                  </strong>
                  <div className="mono">
                    {l.item.code} · {fmtQty(l.qty)} {l.uom}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {t`목표 ${money(l.targetPrice)}`} · {t`현재 단가 ${money(l.currentPrice?.unitPrice)}`}
                    {l.shouldCost !== null && t` · 적정 원가 ${money(l.shouldCost)}`}
                  </div>
                  {(l.shouldCost !== null || l.cells.some((x) => x.hasCostBreakdown)) && (
                    <button
                      type="button"
                      className="link"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          view.setData(
                            await view.call<ViewData>('rfx_cost', { rfxId: c.rfx.id, lineId: l.lineId }),
                          );
                          view.setError(null);
                        } catch (err) {
                          view.setError(errText(err));
                        }
                      }}
                    >
                      {t`원가 분석`}
                    </button>
                  )}
                </td>
                {c.suppliers.map((s) => {
                  const x = l.cells.find((cell) => cell.supplierId === s.supplierId);
                  const chosen = pick[l.lineId]?.[s.supplierId];
                  if (!x || x.unitPrice === null) {
                    return (
                      <td key={s.supplierId} className="num muted">
                        {x?.noBid ? t`미응찰` : '-'}
                      </td>
                    );
                  }
                  return (
                    <td
                      key={s.supplierId}
                      className={`num${x.rank === 1 ? ' best' : ''}${chosen !== undefined ? ' picked' : ''}`}
                    >
                      <div>
                        <strong>{money(x.unitPrice)}</strong>
                        {x.rank !== null && <span className="rank">#{x.rank}</span>}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        TCO {money(x.tco)}
                        {x.vsTargetPct !== null &&
                          t` · 목표 ${x.vsTargetPct > 0 ? '+' : ''}${x.vsTargetPct}%`}
                        {x.vsShouldCostPct !== null &&
                          t` · 적정원가 ${x.vsShouldCostPct > 0 ? '+' : ''}${x.vsShouldCostPct}%`}
                        {x.hasCostBreakdown && t` · 원가내역`}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {[
                          x.leadTimeDays !== null ? t`${x.leadTimeDays}일` : null,
                          x.moq ? `MOQ ${fmtQty(x.moq)}` : null,
                          x.toolingCost ? t`일회성 ${money(x.toolingCost)}` : null,
                          x.prevRoundPrice !== null ? t`직전 ${money(x.prevRoundPrice)}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      {x.remark && <div style={{ fontSize: 12 }}>{x.remark}</div>}
                      {canAct && c.rfx.rfxType !== 'rfi' && (
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 4, marginTop: 4 }}>
                          {chosen !== undefined && (
                            <input
                              className="input"
                              style={{ width: 90, textAlign: 'right' }}
                              aria-label={t`${s.name} 낙찰 수량`}
                              value={chosen}
                              onChange={(e) => setQty(l.lineId, s.supplierId, e.target.value)}
                            />
                          )}
                          <button
                            type="button"
                            className={`btn${chosen !== undefined ? ' primary' : ''}`}
                            onClick={() => toggle(l.lineId, s.supplierId, l.qty)}
                          >
                            {chosen !== undefined ? t`선택됨` : tx('action')`선택`}
                          </button>
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <td>
                <strong>{t`합계`}</strong>
              </td>
              {c.suppliers.map((s) => (
                <td key={s.supplierId} className="num">
                  <strong>{money(s.total)}</strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    TCO {money(s.tco)}
                    {s.avgLeadTimeDays !== null ? t` · 평균 ${s.avgLeadTimeDays}일` : ''}
                  </div>
                  {s.paymentTerms && (
                    <div className="muted" style={{ fontSize: 12 }}>
                      {s.paymentTerms}
                    </div>
                  )}
                  {s.validUntil && (
                    <div className="muted" style={{ fontSize: 12 }}>
                      {t`유효 ${s.validUntil}`}
                    </div>
                  )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="row">
        <span className="muted">
          {t`라인별 최저 조합 ${money(c.recommendation.perLineTotal)}`}
          {c.recommendation.singleSupplier
            ? t` · 단일 협력사 최저 ${c.recommendation.singleSupplier.name} ${money(c.recommendation.singleSupplier.tco)}`
            : ''}
        </span>
      </div>

      {canAct && c.rfx.rfxType !== 'rfi' && (
        <div className="section">
          <h3>{t`낙찰 상신`}</h3>
          <div className="row" style={{ marginBottom: 8 }}>
            <button type="button" className="btn" onClick={applyPerLine}>
              {t`라인별 최저 적용`}
            </button>
            {c.recommendation.singleSupplier && (
              <button
                type="button"
                className="btn"
                onClick={() => applySingle(c.recommendation.singleSupplier!.supplierId)}
              >
                {t`${c.recommendation.singleSupplier.name} 일괄 적용`}
              </button>
            )}
            <button type="button" className="btn ghost" onClick={() => setPick({})}>
              {tx('action')`선택 해제`}
            </button>
          </div>
          {awards.length === 0 ? (
            <div className="muted">
              {t`비교표에서 라인별 낙찰 협력사를 선택하세요. 한 라인에 여러 곳을 고르면 수량을 나눠 입력합니다.`}
            </div>
          ) : (
            <form
              className="confirm"
              onSubmit={(e) => {
                e.preventDefault();
                void propose();
              }}
            >
              <ul className="list">
                {awards.map((a) => {
                  const l = c.lines.find((x) => x.lineId === a.lineId)!;
                  return (
                    <li key={`${a.lineId}-${a.supplierId}`}>
                      <span className="mono">{l.lineNo}</span>
                      <span>{l.item.name}</span>
                      <strong>{name.get(a.supplierId)}</strong>
                      <span>
                        {Number.isFinite(a.qty) ? fmtQty(a.qty) : '?'} {l.uom}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <strong>{t`합계 ${money(total)} ${c.rfx.currency}`}</strong>
              {overLines.length > 0 && (
                <div className="notice error">
                  {t`낙찰 수량이 요청 수량을 넘는 라인: ${overLines.map((l) => l.lineNo).join(', ')}`}
                </div>
              )}
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t`낙찰 사유 (결재 문서에 기록, 2자 이상)`}
                required
                minLength={2}
              />
              <div className="row">
                <button
                  type="submit"
                  className="btn primary"
                  disabled={busy || reason.trim().length < 2 || overLines.length > 0}
                >
                  {t`결재 올리기`}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {canAct && (
        <div className="section">
          <h3>{t`재견적 (다음 차수)`}</h3>
          {round === null ? (
            <button
              type="button"
              className="btn"
              onClick={() =>
                setRound({
                  ids: new Set(c.suppliers.map((s) => s.supplierId)),
                  due: localInput(new Date(Date.now() + 2 * 86400_000)),
                  message: '',
                })
              }
            >
              {t`재견적 요청 작성`}
            </button>
          ) : (
            <form
              className="confirm"
              onSubmit={(e) => {
                e.preventDefault();
                void newRound();
              }}
            >
              <div className="row">
                {c.suppliers.map((s) => (
                  <label key={s.supplierId} className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={round.ids.has(s.supplierId)}
                      onChange={(e) => {
                        const ids = new Set(round.ids);
                        if (e.target.checked) ids.add(s.supplierId);
                        else ids.delete(s.supplierId);
                        setRound({ ...round, ids });
                      }}
                    />
                    {s.name}
                  </label>
                ))}
              </div>
              <input
                className="input"
                type="datetime-local"
                value={round.due}
                onChange={(e) => setRound({ ...round, due: e.target.value })}
                required
              />
              <textarea
                value={round.message}
                onChange={(e) => setRound({ ...round, message: e.target.value })}
                placeholder={t`협력사에게 보낼 요청 사항 (예: 목표 단가 수준으로 재검토 부탁드립니다)`}
                required
                minLength={2}
              />
              <div className="row">
                <button
                  type="submit"
                  className="btn primary"
                  disabled={busy || round.ids.size === 0 || round.message.trim().length < 2}
                >
                  {t`재견적 요청`}
                </button>
                <button type="button" className="btn" onClick={() => setRound(null)}>
                  {t`닫기`}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
      {!canAct && c.rfx.status !== 'awarded' && (
        <div className="notice info">
          {c.rfx.status === 'awarding'
            ? t`낙찰 결재가 진행중입니다.`
            : t`개찰 완료 상태에서 낙찰·재견적을 할 수 있습니다.`}
        </div>
      )}
    </>
  );
}

const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? '' : `${v > 0 ? '+' : ''}${v}%`;

/** One RFx line: supplier cost breakdowns by category next to the internal should-cost. */
function CostView({ c, view }: { c: CostDetail; view: View }) {
  const [busy, setBusy] = useState(false);
  const back = async () => {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>('rfx_compare', { rfxId: c.rfx.id }));
      view.setError(null);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const sc = c.shouldCost;
  const used = COST_CATEGORIES.filter(
    ([k]) => sc?.totals[k] || c.suppliers.some((s) => s.breakdown?.totals[k]),
  );
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`원가 분석 · ${c.line.lineNo} ${c.line.item.name}`}</h1>
          <p className="subtitle mono">
            {c.rfx.code} · {c.line.item.code} · {fmtQty(c.line.qty)} {c.line.uom} ·{' '}
            {t`단위당 ${c.rfx.currency}`}
          </p>
        </div>
        <button type="button" className="btn" disabled={busy} onClick={() => void back()}>
          {t`견적 비교`}
        </button>
      </div>
      <p className="muted">
        {t`목표 ${money(c.line.targetPrice)}`} · {t`현재 단가 ${money(c.line.currentPrice?.unitPrice)}`}
        {c.line.currentPrice ? ` (${c.line.currentPrice.supplierName})` : ''}
        {t`. 괄호 안은 적정 원가 대비 차이이며, 10% 넘게 높은 항목을 표시합니다.`}
      </p>
      {used.length === 0 ? (
        <div className="empty">{t`원가 내역을 제출한 협력사가 없고 적정 원가도 등록되지 않았습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table className="matrix">
            <thead>
              <tr>
                <th>{t`원가 항목`}</th>
                <th className="num">{t`적정 원가`}</th>
                {c.suppliers.map((s) => (
                  <th key={s.supplierId} className="num">
                    {s.name}
                    {s.rank !== null && <span className="rank">#{s.rank}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {used.map(([k, label]) => (
                <tr key={k}>
                  <td>{tr(label)}</td>
                  <td className="num">{sc ? money(sc.totals[k] ?? 0) : '-'}</td>
                  {c.suppliers.map((s) => {
                    const d = s.categoryDiffPct[k];
                    return (
                      <td
                        key={s.supplierId}
                        className={`num${d !== null && d !== undefined && d > 10 ? ' over' : ''}`}
                      >
                        {s.breakdown ? money(s.breakdown.totals[k] ?? 0) : '-'}
                        {d !== null && d !== undefined && (
                          <div className="muted" style={{ fontSize: 12 }}>
                            {pct(d)}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <td>
                  <strong>{t`단가`}</strong>
                </td>
                <td className="num">
                  <strong>{sc ? money(sc.total) : '-'}</strong>
                </td>
                {c.suppliers.map((s) => (
                  <td key={s.supplierId} className="num">
                    <strong>{money(s.unitPrice)}</strong>
                    {s.vsShouldCostPct !== null && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {pct(s.vsShouldCostPct)}
                      </div>
                    )}
                    {!s.breakdown && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {t`내역 미제출`}
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {sc?.basis && (
        <div className="section">
          <h3>{t`적정 원가 산정 근거`}</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{sc.basis}</p>
        </div>
      )}
      {[
        ...(sc ? [{ key: 'should', name: t`적정 원가`, block: sc as CostBlock }] : []),
        ...c.suppliers
          .filter((s) => s.breakdown)
          .map((s) => ({ key: s.supplierId, name: s.name, block: s.breakdown! })),
      ].map((b) => (
        <details key={b.key} className="section">
          <summary>{t`${b.name} 상세 내역 (${b.block.lines.length}행)`}</summary>
          <CostLines lines={b.block.lines} />
        </details>
      ))}
    </>
  );
}

function CostLines({ lines }: { lines: CostLine[] }) {
  const label = new Map(COST_CATEGORIES);
  return (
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
          {lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static rows
            <tr key={i}>
              <td>{tr(label.get(l.category))}</td>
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
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RfxApp />
  </StrictMode>,
);
