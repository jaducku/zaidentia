import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { ASN_STATUS_LABELS, PO_STATUS_LABELS, PO_STATUSES } from '@zaidentia/shared/labels';
import { createContext, StrictMode, useContext, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Field, fmtQty, Loading, Pager, ReasonConfirm } from '../shared/ui.js';
import '../shared/styles.css';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type PoStatus = 'draft' | 'approving' | 'issued' | 'confirmed' | 'closed' | 'cancelled';
type Party = 'buyer' | 'supplier';

interface Supplier {
  id: string;
  code: string;
  name: string;
}
interface PoLine {
  id: string;
  lineNo: number;
  item: { id: string; code: string; name: string; spec: string | null };
  qty: number;
  uom: string;
  unitPrice: number;
  amount: number;
  needDate: string;
  promisedDate: string | null;
  dueDate: string;
  late: boolean;
  status: 'open' | 'cancelled';
  state: 'open' | 'partial' | 'received' | 'cancelled';
  stateLabel: string;
  receivedQty: number;
  rejectedQty: number;
  inTransitQty: number;
  remainingQty: number;
  shippableQty: number;
  completedOn: string | null;
  overdueDays: number | null;
  note: string | null;
}
interface PoChange {
  id: string;
  seq: number;
  initiator: Party;
  initiatorLabel: string;
  kind: 'confirmation' | 'change';
  kindLabel: string;
  status: 'open' | 'accepted' | 'rejected' | 'withdrawn';
  statusLabel: string;
  reason: string | null;
  response: string | null;
  baseRevision: number;
  lines: string[];
  createdBy: string | null;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}
interface Asn {
  id: string;
  code: string;
  poId: string;
  poCode: string;
  supplier: Supplier;
  status: 'shipped' | 'received' | 'cancelled';
  statusLabel: string;
  shipDate: string;
  eta: string | null;
  carrier: string | null;
  trackingNo: string | null;
  note: string | null;
  packingFile: { id: string; name: string } | null;
  lines: Array<{
    lineNo: number;
    poLineId: string;
    item: string;
    qty: number;
    uom: string;
    lotNo: string | null;
  }>;
  createdAt: string;
  receivedAt: string | null;
}
interface Receipt {
  id: string;
  code: string;
  asnCode: string | null;
  receivedOn: string;
  note: string | null;
  receivedBy: string | null;
  lines: Array<{
    lineNo: number;
    item: string;
    acceptedQty: number;
    rejectedQty: number;
    rejectReason: string | null;
    lotNo: string | null;
    inspection: {
      lotId: string;
      code: string;
      status: 'pending' | 'accepted' | 'rejected';
      statusLabel: string;
      ncrCode: string | null;
      disposition: string | null;
    } | null;
  }>;
}
interface PoSummary {
  id: string;
  code: string;
  supplier: Supplier;
  status: PoStatus;
  statusLabel: string;
  source: 'manual' | 'rfx' | 'auction';
  sourceLabel: string;
  currency: string;
  totalAmount: number;
  revision: number;
  lineCount: number;
  nextDue: string | null;
  overdueLines: number;
  progress: number;
  openChange: { id: string; initiator: Party; kind: 'confirmation' | 'change' } | null;
  ackDueDate: string | null;
  owner: string | null;
  issuedAt: string | null;
  updatedAt: string;
}
interface PoDetail extends PoSummary {
  paymentTerms: string | null;
  deliveryTerms: string | null;
  shipTo: string | null;
  note: string | null;
  rfx: { id: string; code: string; title: string } | null;
  auction: { id: string; code: string; title: string } | null;
  approvalRequestId: string | null;
  confirmedAt: string | null;
  closedAt: string | null;
  closeReason: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  lines: PoLine[];
  changes: PoChange[];
  asns: Asn[];
  receipts: Receipt[];
  warnings: string[];
  can: {
    edit: boolean;
    submit: boolean;
    cancel: boolean;
    close: boolean;
    propose: boolean;
    decide: boolean;
    receive: boolean;
  };
}
interface DeliveryRow {
  poId: string;
  poCode: string;
  poStatus: PoStatus;
  supplier: Supplier;
  lineNo: number;
  item: { id: string; code: string; name: string };
  qty: number;
  uom: string;
  remainingQty: number;
  inTransitQty: number;
  needDate: string;
  promisedDate: string | null;
  dueDate: string;
  overdueDays: number | null;
  confirmed: boolean;
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'po_list'; page: Page<PoSummary>; query: Record<string, unknown> }
  | { kind: 'po'; po: PoDetail }
  | { kind: 'po_delivery'; page: Page<DeliveryRow> & { overdue: number }; query: Record<string, unknown> }
  | { kind: 'asn_list'; page: Page<Asn>; query: Record<string, unknown> }
  | { kind: 'asn'; asn: Asn }
  | { kind: 'asn_packing_link'; asnId: string; url: string; fileName: string };

const PO_TONE: Record<PoStatus, Tone> = {
  draft: 'neutral',
  approving: 'info',
  issued: 'warn',
  confirmed: 'info',
  closed: 'ok',
  cancelled: 'neutral',
};
const LINE_TONE: Record<PoLine['state'], Tone> = {
  open: 'neutral',
  partial: 'warn',
  received: 'ok',
  cancelled: 'neutral',
};
const ASN_TONE: Record<Asn['status'], Tone> = { shipped: 'info', received: 'ok', cancelled: 'neutral' };
const CHANGE_TONE: Record<PoChange['status'], Tone> = {
  open: 'warn',
  accepted: 'ok',
  rejected: 'bad',
  withdrawn: 'neutral',
};

const money = (n: number) => n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

type View = ReturnType<typeof useSrmView<ViewData>>;

/** Success message of the last action, shown above whichever view the action led to. */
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
  return { busy, go };
}

function OrdersApp() {
  const view = useSrmView<ViewData>('orders');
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
        {data.kind === 'po_list' && <PoListView data={data} view={view} />}
        {data.kind === 'po' && (
          <PoView key={`${data.po.id}:${data.po.status}:${data.po.revision}`} d={data.po} view={view} />
        )}
        {data.kind === 'po_delivery' && <DeliveryView data={data} view={view} />}
        {data.kind === 'asn_list' && <AsnListView data={data} view={view} />}
        {data.kind === 'asn' && <AsnView a={data.asn} view={view} />}
        {data.kind === 'asn_packing_link' && (
          <div className="section">
            <p>{data.fileName}</p>
            <button type="button" className="btn primary" onClick={() => void view.openLink(data.url)}>
              {t`파일 열기 (5분간 유효)`}
            </button>
          </div>
        )}
      </main>
    </NoticeContext.Provider>
  );
}

function Nav({
  go,
  busy,
  active,
}: {
  go: (tool: string, a: Record<string, unknown>) => unknown;
  busy: boolean;
  active: string;
}) {
  const items: Array<[string, string, Record<string, unknown>]> = [
    ['po_list', t`발주`, {}],
    ['po_delivery', t`납기 일정`, {}],
    ['asn_list', t`출하 통지`, { statuses: ['shipped'] }],
  ];
  return (
    <div className="row">
      {items
        .filter(([tool]) => tool !== active)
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

// ================================================================ list

/** Condition flags of po_list, picked together in one combo box (picked = sent as true). */
const PO_FLAGS = ['awaitingAck', 'overdue', 'mine'] as const;
const PO_FLAG_LABELS: Record<(typeof PO_FLAGS)[number], string> = {
  awaitingAck: msg('협력사 확인 대기'),
  overdue: msg('납기 지연'),
  mine: msg('내 담당'),
};

function PoListView({ data, view }: { data: Extract<ViewData, { kind: 'po_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const statuses = (query.statuses as string[] | undefined) ?? [];
  const flags = PO_FLAGS.filter((f) => query[f] === true);
  const search = (next: Record<string, unknown>) => {
    const args: Record<string, unknown> = { ...query, ...next, page: 1 };
    for (const k of ['statuses', ...PO_FLAGS]) if (args[k] === undefined) delete args[k];
    void go('po_list', args);
  };
  rememberList('po_list', { ...query, page: page.page });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`발주`}</h1>
          <p className="subtitle">
            {t`“RFQ-2026-0012 낙찰분으로 발주 만들어줘”처럼 대화로 초안을 만들고, 발행·입고는 이 화면에서 합니다.`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="po_list" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={PO_STATUSES.map((v) => ({ value: v, label: PO_STATUS_LABELS[v] }))}
          selected={statuses}
          disabled={busy}
          onChange={(values) => search({ statuses: values.length ? values : undefined })}
        />
        <MultiSelect
          label={t`조건`}
          options={PO_FLAGS.map((v) => ({ value: v, label: tr(PO_FLAG_LABELS[v]) }))}
          selected={flags}
          disabled={busy}
          onChange={(values) =>
            search(Object.fromEntries(PO_FLAGS.map((f) => [f, values.includes(f) ? true : undefined])))
          }
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <div className="empty">{t`조건에 맞는 발주가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`발주번호`}</th>
                <th>{t`협력사`}</th>
                <th>{t`상태`}</th>
                <th className="num">{t`금액`}</th>
                <th>{t`입고`}</th>
                <th>{t`다음 납기`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((p) => (
                <tr key={p.id} className="clickable" onClick={() => void go('po_get', { poId: p.id })}>
                  <td className="mono nowrap">
                    {p.code}
                    {p.revision > 0 && <span className="muted"> r{p.revision}</span>}
                  </td>
                  <td>
                    {p.supplier.name}
                    <div className="muted" style={{ fontSize: 12 }}>
                      {t`${p.sourceLabel} · 라인 ${p.lineCount}`}
                    </div>
                  </td>
                  <td>
                    <Badge tone={PO_TONE[p.status]}>{p.statusLabel}</Badge>{' '}
                    {p.openChange && (
                      <Badge tone="warn">
                        {p.openChange.initiator === 'supplier' ? t`협력사 제안` : t`변경 회신 대기`}
                      </Badge>
                    )}
                  </td>
                  <td className="num">
                    {money(p.totalAmount)} <span className="muted">{p.currency}</span>
                  </td>
                  <td>
                    <Meter percent={p.progress} /> <span className="muted">{p.progress}%</span>
                  </td>
                  <td className={p.overdueLines ? 'warn-text nowrap' : 'muted nowrap'}>
                    {p.nextDue ?? '-'}
                    {p.overdueLines ? t` (지연 ${p.overdueLines})` : ''}
                  </td>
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
        onPage={(p) => void go('po_list', { ...query, page: p })}
      />
    </>
  );
}

function Meter({ percent }: { percent: number }) {
  return (
    <span className="meter" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  );
}

// ================================================================ detail

type Mode = 'none' | 'submit' | 'cancel' | 'close' | 'decide' | 'receive';

function PoView({ d, view }: { d: PoDetail; view: View }) {
  const { busy, go } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const [mode, setMode] = useState<Mode>('none');
  const [receiveAsn, setReceiveAsn] = useState<Asn | null>(null);
  const pending = d.changes.find((c) => c.status === 'open') ?? null;
  const shipped = d.asns.filter((a) => a.status === 'shipped');

  async function act(tool: string, args: Record<string, unknown>, done: string | ((po: PoDetail) => string)) {
    const next = await go(tool, args);
    if (next) {
      if (typeof done !== 'string') done = next.kind === 'po' ? done(next.po) : t`처리했습니다.`;
      setNotice(done);
      setMode('none');
      await view.informModel(`${d.code} ${d.supplier.name}: ${done}`);
    }
  }
  function startReceive(asn: Asn | null) {
    setReceiveAsn(asn);
    setMode('receive');
  }
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.code}</h1>
            <Badge tone={PO_TONE[d.status]}>{d.statusLabel}</Badge>
            {d.revision > 0 && <Badge tone="neutral">{t`변경 ${d.revision}차`}</Badge>}
          </div>
          <p className="subtitle">
            {d.supplier.code} {d.supplier.name} · {d.sourceLabel}
            {d.rfx ? ` ${d.rfx.code}` : ''}
            {d.auction ? ` ${d.auction.code}` : ''}
            {t` · 담당 ${d.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {d.can.submit && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('submit')}>
              {tx('action')`발행`}
            </button>
          )}
          {d.can.decide && pending && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('decide')}>
              {t`협력사 제안 검토`}
            </button>
          )}
          {d.can.receive && (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => startReceive(shipped[0] ?? null)}
            >
              {tx('action')`입고`}
            </button>
          )}
          {d.can.close && (
            <button type="button" className="btn" disabled={busy} onClick={() => setMode('close')}>
              {t`잔량 마감`}
            </button>
          )}
          {d.can.cancel && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('verb')`취소`}
            </button>
          )}
          <BackToList go={go} busy={busy} tool="po_list" />
        </div>
      </div>

      {d.warnings.map((w) => (
        <div key={w} className="notice info">
          {w}
        </div>
      ))}

      {mode === 'submit' && (
        <SubmitForm
          d={d}
          busy={busy}
          onCancel={() => setMode('none')}
          onSubmit={(reason) =>
            act('po_submit', { poId: d.id, ...(reason ? { reason } : {}) }, (po) =>
              po.status === 'approving'
                ? t`결재를 올렸습니다. 승인되면 협력사에 자동으로 발행됩니다.`
                : t`협력사에 발행했습니다. 메일과 포털로 납기 확인을 요청했습니다.`,
            )
          }
        />
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={
            d.status === 'draft'
              ? t`작성중인 발주를 취소합니다.`
              : t`발주를 취소합니다. 협력사에 메일로 알립니다.`
          }
          actionLabel={t`발주 취소`}
          danger
          busy={busy}
          onConfirm={(reason) => act('po_cancel', { poId: d.id, reason }, t`취소했습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'close' && (
        <ReasonConfirm
          title={t`남은 수량을 더 받지 않고 발주를 완료 처리합니다. 협력사에 알립니다.`}
          actionLabel={t`잔량 마감`}
          busy={busy}
          onConfirm={(reason) =>
            act('po_close', { poId: d.id, reason }, t`잔량을 마감하고 완료 처리했습니다.`)
          }
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'decide' && pending && (
        <DecideForm
          change={pending}
          busy={busy}
          onCancel={() => setMode('none')}
          onDecide={(decision, response) =>
            act(
              'po_change_decide',
              { changeId: pending.id, decision, ...(response ? { response } : {}) },
              decision === 'accepted'
                ? t`협력사 제안을 수락해 발주에 반영했습니다.`
                : t`협력사 제안을 거절했습니다. 협력사에 알렸습니다.`,
            )
          }
        />
      )}
      {mode === 'receive' && (
        <ReceiveForm
          key={receiveAsn?.id ?? 'manual'}
          d={d}
          asn={receiveAsn}
          shipped={shipped}
          busy={busy}
          onPick={setReceiveAsn}
          onCancel={() => setMode('none')}
          onReceive={(args, summary) => act('po_receive', { poId: d.id, ...args }, summary)}
        />
      )}

      <div className="grid">
        <Field label={t`금액`}>
          <strong>
            {money(d.totalAmount)} {d.currency}
          </strong>
        </Field>
        <Field label={t`입고 진척`}>
          <Meter percent={d.progress} /> {d.progress}%
        </Field>
        <Field label={t`결제 조건`}>{d.paymentTerms}</Field>
        <Field label={t`인도 조건`}>{d.deliveryTerms}</Field>
        <Field label={t`납품 장소`}>{d.shipTo}</Field>
        <Field label={tx('field')`발행`}>{when(d.issuedAt)}</Field>
        {d.status === 'issued' && (
          <Field label={t`확인 기한`}>
            <span className={d.ackDueDate && d.ackDueDate < today() ? 'warn-text' : undefined}>
              {d.ackDueDate ?? '-'}
            </span>
          </Field>
        )}
        {d.confirmedAt && <Field label={t`협력사 확인`}>{when(d.confirmedAt)}</Field>}
        {d.closedAt && <Field label={t`완료`}>{when(d.closedAt)}</Field>}
        {d.closeReason && <Field label={t`마감 사유`}>{d.closeReason}</Field>}
        {d.cancelReason && <Field label={t`취소 사유`}>{d.cancelReason}</Field>}
        {d.note && <Field label={t`비고`}>{d.note}</Field>}
      </div>

      <div className="section">
        <h3>{t`라인`}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>{t`품목`}</th>
                <th className="num">{t`수량`}</th>
                <th className="num">{t`단가`}</th>
                <th className="num">{t`금액`}</th>
                <th>{t`요청 납기`}</th>
                <th>{t`확약일`}</th>
                <th className="num">{t`입고/운송중`}</th>
                <th>{t`상태`}</th>
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.id} className={l.status === 'cancelled' ? 'muted' : undefined}>
                  <td>{l.lineNo}</td>
                  <td>
                    <span className="mono nowrap">{l.item.code}</span> {l.item.name}
                    {l.note && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {l.note}
                      </div>
                    )}
                  </td>
                  <td className="num">
                    {fmtQty(l.qty)} <span className="muted">{l.uom}</span>
                  </td>
                  <td className="num">{money(l.unitPrice)}</td>
                  <td className="num">{money(l.amount)}</td>
                  <td className="nowrap">{l.needDate}</td>
                  <td className={l.late ? 'warn-text nowrap' : 'nowrap'}>{l.promisedDate ?? '-'}</td>
                  <td className="num">
                    {fmtQty(l.receivedQty)}
                    {l.inTransitQty > 0 && <span className="muted"> / {fmtQty(l.inTransitQty)}</span>}
                    {l.rejectedQty > 0 && (
                      <div className="warn-text">{t`불합격 ${fmtQty(l.rejectedQty)}`}</div>
                    )}
                  </td>
                  <td>
                    <Badge tone={LINE_TONE[l.state]}>{l.stateLabel}</Badge>
                    {l.overdueDays ? <div className="warn-text">{t`${l.overdueDays}일 지연`}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {d.asns.length > 0 && (
        <div className="section">
          <h3>{t`출하 통지`}</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t`번호`}</th>
                  <th>{t`상태`}</th>
                  <th>{t`출하일 / 도착 예정`}</th>
                  <th>{t`운송`}</th>
                  <th>{t`라인`}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.asns.map((a) => (
                  <tr key={a.id} className="clickable" onClick={() => void go('asn_get', { asnId: a.id })}>
                    <td className="mono nowrap">{a.code}</td>
                    <td>
                      <Badge tone={ASN_TONE[a.status]}>{a.statusLabel}</Badge>
                    </td>
                    <td>
                      {a.shipDate} / {a.eta ?? '-'}
                    </td>
                    <td>{[a.carrier, a.trackingNo].filter(Boolean).join(' ') || '-'}</td>
                    <td>
                      {a.lines.map((l) => (
                        <div key={l.poLineId}>
                          #{l.lineNo} {fmtQty(l.qty)} {l.uom}
                          {l.lotNo && <span className="muted"> LOT {l.lotNo}</span>}
                        </div>
                      ))}
                    </td>
                    <td>
                      <div className="row">
                        {a.status === 'shipped' && d.can.receive && (
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              startReceive(a);
                            }}
                          >
                            {tx('action')`입고`}
                          </button>
                        )}
                        {a.packingFile && (
                          <button
                            type="button"
                            className="btn ghost"
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void go('asn_packing_open', { asnId: a.id });
                            }}
                          >
                            {t`📎 포장 명세서`}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {d.receipts.length > 0 && (
        <div className="section">
          <h3>{t`입고 기록`}</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t`번호`}</th>
                  <th>{t`입고일`}</th>
                  <th>{t`출하 통지`}</th>
                  <th>{t`라인`}</th>
                  <th>{t`처리자`}</th>
                </tr>
              </thead>
              <tbody>
                {d.receipts.map((r) => (
                  <tr key={r.id}>
                    <td className="mono nowrap">{r.code}</td>
                    <td className="nowrap">{r.receivedOn}</td>
                    <td className="mono nowrap">{r.asnCode ?? '-'}</td>
                    <td>
                      {r.lines.map((l) => (
                        <div key={l.lineNo}>
                          {t`#${l.lineNo} 합격 ${fmtQty(l.acceptedQty)}`}
                          {l.rejectedQty > 0 && (
                            <span className="warn-text">
                              {' '}
                              {t`· 불합격 ${fmtQty(l.rejectedQty)} (${l.rejectReason})`}
                            </span>
                          )}
                          {l.lotNo && <span className="muted"> LOT {l.lotNo}</span>}
                          {l.inspection && (
                            <span>
                              {' '}
                              <Badge
                                tone={
                                  l.inspection.status === 'accepted'
                                    ? 'ok'
                                    : l.inspection.status === 'rejected'
                                      ? 'bad'
                                      : 'warn'
                                }
                              >
                                {t`수입검사 ${l.inspection.statusLabel}`}
                              </Badge>
                              <span className="muted">
                                {' '}
                                {l.inspection.code}
                                {l.inspection.ncrCode ? ` · ${l.inspection.ncrCode}` : ''}
                                {l.inspection.disposition ? ` · ${l.inspection.disposition}` : ''}
                              </span>
                            </span>
                          )}
                          {l.inspection && (
                            <span>
                              {' '}
                              <Badge
                                tone={
                                  l.inspection.status === 'accepted'
                                    ? 'ok'
                                    : l.inspection.status === 'rejected'
                                      ? 'bad'
                                      : 'warn'
                                }
                              >
                                {t`수입검사 ${l.inspection.statusLabel}`}
                              </Badge>
                              <span className="muted">
                                {' '}
                                {l.inspection.code}
                                {l.inspection.ncrCode ? ` · ${l.inspection.ncrCode}` : ''}
                                {l.inspection.disposition ? ` · ${l.inspection.disposition}` : ''}
                              </span>
                            </span>
                          )}
                        </div>
                      ))}
                      {r.note && <div className="muted">{r.note}</div>}
                    </td>
                    <td>{r.receivedBy ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {d.changes.length > 0 && (
        <div className="section">
          <h3>{t`확인·변경 이력`}</h3>
          {d.changes.map((c) => (
            <div key={c.id} style={{ marginBottom: 10 }}>
              <div className="row">
                <strong>
                  #{c.seq} {c.initiatorLabel} {c.kindLabel}
                </strong>
                <Badge tone={CHANGE_TONE[c.status]}>{c.statusLabel}</Badge>
                <span className="muted">
                  {when(c.createdAt)} {c.createdBy ?? ''} {t`· 기준 ${c.baseRevision}차`}
                </span>
              </div>
              {c.reason && <div className="muted">{t`사유: ${c.reason}`}</div>}
              <ul style={{ margin: '4px 0', paddingLeft: 20 }}>
                {c.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {c.response && (
                <div className="muted">{t`회신${c.decidedBy ? ` (${c.decidedBy})` : ''}: ${c.response}`}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function SubmitForm({
  d,
  busy,
  onSubmit,
  onCancel,
}: {
  d: PoDetail;
  busy: boolean;
  onSubmit: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="confirm"
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(reason.trim());
      }}
    >
      <strong>{t`${d.supplier.name}에 ${money(d.totalAmount)} ${d.currency} 발주를 발행합니다.`}</strong>
      <span className="muted">
        {d.source === 'manual'
          ? t`단가 마스터와 비교한 내용으로 결재를 올리고, 승인되면 협력사에 발행됩니다.`
          : t`낙찰 조건 그대로면 결재 없이 바로 협력사에 발행되고, 단가·수량이 낙찰과 다르면 결재를 올립니다.`}
      </span>
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t`결재 의견 (선택)`}
        maxLength={1000}
      />
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy}>
          {tx('action')`발행`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
      </div>
    </form>
  );
}

function DecideForm({
  change,
  busy,
  onDecide,
  onCancel,
}: {
  change: PoChange;
  busy: boolean;
  onDecide: (decision: 'accepted' | 'rejected', response: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [decision, setDecision] = useState<'accepted' | 'rejected'>('accepted');
  const [response, setResponse] = useState('');
  const valid = decision === 'accepted' || response.trim().length >= 2;
  return (
    <form
      className="confirm"
      onSubmit={(e) => {
        e.preventDefault();
        void onDecide(decision, response.trim());
      }}
    >
      <strong>
        {t`협력사 ${change.kindLabel} (${change.createdBy ?? t`협력사`}, ${when(change.createdAt)})`}
      </strong>
      {change.reason && <span>{t`사유: ${change.reason}`}</span>}
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        {change.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="row">
        <label className="row">
          <input
            type="radio"
            name="decision"
            checked={decision === 'accepted'}
            onChange={() => setDecision('accepted')}
          />
          {t`수락 (발주에 반영)`}
        </label>
        <label className="row">
          <input
            type="radio"
            name="decision"
            checked={decision === 'rejected'}
            onChange={() => setDecision('rejected')}
          />
          {tx('action')`거절`}
        </label>
      </div>
      <textarea
        value={response}
        onChange={(e) => setResponse(e.target.value)}
        placeholder={
          decision === 'rejected' ? t`거절 사유 (협력사에 전달, 필수)` : t`협력사에 보낼 메모 (선택)`
        }
        maxLength={2000}
      />
      <div className="row">
        <button
          type="submit"
          className={`btn ${decision === 'rejected' ? 'danger' : 'primary'}`}
          disabled={busy || !valid}
        >
          {decision === 'accepted' ? tx('action')`수락` : tx('action')`거절`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
      </div>
    </form>
  );
}

type ReceiveDraft = { accepted: string; rejected: string; reason: string; lot: string };

function ReceiveForm({
  d,
  asn,
  shipped,
  busy,
  onPick,
  onReceive,
  onCancel,
}: {
  d: PoDetail;
  asn: Asn | null;
  shipped: Asn[];
  busy: boolean;
  onPick: (asn: Asn | null) => void;
  onReceive: (args: Record<string, unknown>, summary: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const open = d.lines.filter((l) => l.status === 'open' && l.remainingQty > 0);
  const rows = asn
    ? asn.lines.map((al) => ({
        line: d.lines.find((l) => l.id === al.poLineId)!,
        qty: al.qty,
        lot: al.lotNo,
      }))
    : open.map((l) => ({ line: l, qty: l.remainingQty - l.inTransitQty, lot: null as string | null }));
  const [drafts, setDrafts] = useState<Record<number, ReceiveDraft>>(() =>
    Object.fromEntries(
      rows
        .filter((r) => r.line)
        .map((r) => [
          r.line.lineNo,
          { accepted: asn ? String(r.qty) : '', rejected: '', reason: '', lot: r.lot ?? '' },
        ]),
    ),
  );
  const [receivedOn, setReceivedOn] = useState(today());
  const [note, setNote] = useState('');
  const set = (lineNo: number, patch: Partial<ReceiveDraft>) =>
    setDrafts((prev) => ({ ...prev, [lineNo]: { ...prev[lineNo]!, ...patch } }));

  const lines = Object.entries(drafts)
    .map(([lineNo, v]) => ({
      lineNo: Number(lineNo),
      acceptedQty: Number(v.accepted || 0),
      rejectedQty: Number(v.rejected || 0),
      rejectReason: v.reason.trim() || undefined,
      lotNo: v.lot.trim() || undefined,
    }))
    .filter((l) => l.acceptedQty > 0 || l.rejectedQty > 0);
  const problems: string[] = [];
  for (const l of lines) {
    const line = d.lines.find((x) => x.lineNo === l.lineNo);
    if (Number.isNaN(l.acceptedQty) || Number.isNaN(l.rejectedQty) || l.acceptedQty < 0 || l.rejectedQty < 0)
      problems.push(t`#${l.lineNo}: 수량을 확인하세요.`);
    else if (line && l.acceptedQty > line.remainingQty + 1e-9)
      problems.push(t`#${l.lineNo}: 합격 수량이 잔량 ${fmtQty(line.remainingQty)}을 넘습니다.`);
    if (l.rejectedQty > 0 && !l.rejectReason) problems.push(t`#${l.lineNo}: 불합격 사유를 적어주세요.`);
  }
  const accepted = lines.reduce((s, l) => s + l.acceptedQty, 0);
  const rejected = lines.reduce((s, l) => s + l.rejectedQty, 0);
  return (
    <form
      className="confirm"
      onSubmit={(e) => {
        e.preventDefault();
        void onReceive(
          {
            ...(asn ? { asnId: asn.id } : {}),
            receivedOn,
            ...(note.trim() ? { note: note.trim() } : {}),
            lines,
          },
          t`입고했습니다 (합격 ${fmtQty(accepted)}${rejected ? t`, 불합격 ${fmtQty(rejected)}` : ''}).`,
        );
      }}
    >
      <strong>{t`입고 처리`}</strong>
      <div className="row">
        <label className="row">
          {t`기준`}
          <select
            className="input"
            value={asn?.id ?? ''}
            onChange={(e) => onPick(shipped.find((a) => a.id === e.target.value) ?? null)}
          >
            {shipped.map((a) => (
              <option key={a.id} value={a.id}>
                {t`${a.code} (출하 ${a.shipDate})`}
              </option>
            ))}
            <option value="">{t`출하 통지 없이 직접 입고`}</option>
          </select>
        </label>
        <label className="row">
          {t`입고일`}
          <input
            className="input"
            type="date"
            value={receivedOn}
            max={today()}
            onChange={(e) => setReceivedOn(e.target.value)}
          />
        </label>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t`품목`}</th>
              <th className="num">{asn ? t`출하 수량` : t`잔량`}</th>
              <th>{t`합격`}</th>
              <th>{t`불합격`}</th>
              <th>{t`불합격 사유`}</th>
              <th>LOT</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter((r) => r.line)
              .map(({ line, qty }) => {
                const v = drafts[line.lineNo]!;
                return (
                  <tr key={line.id}>
                    <td>{line.lineNo}</td>
                    <td>
                      <span className="mono nowrap">{line.item.code}</span> {line.item.name}
                    </td>
                    <td className="num">
                      {fmtQty(qty)} {line.uom}
                    </td>
                    <td>
                      <input
                        className="input"
                        style={{ width: 90 }}
                        inputMode="decimal"
                        aria-label={t`${line.lineNo} 합격 수량`}
                        value={v.accepted}
                        onChange={(e) => set(line.lineNo, { accepted: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        style={{ width: 80 }}
                        inputMode="decimal"
                        aria-label={t`${line.lineNo} 불합격 수량`}
                        value={v.rejected}
                        onChange={(e) => set(line.lineNo, { rejected: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        aria-label={t`${line.lineNo} 불합격 사유`}
                        value={v.reason}
                        disabled={!Number(v.rejected)}
                        onChange={(e) => set(line.lineNo, { reason: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        style={{ width: 110 }}
                        aria-label={`${line.lineNo} LOT`}
                        value={v.lot}
                        onChange={(e) => set(line.lineNo, { lot: e.target.value })}
                      />
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <input
        className="input"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={t`입고 메모 (선택)`}
        maxLength={1000}
      />
      {problems.map((p) => (
        <span key={p} className="warn-text">
          {p}
        </span>
      ))}
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy || !lines.length || problems.length > 0}>
          {t`입고 확정`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
      </div>
    </form>
  );
}

// ================================================================ delivery schedule

/** Conditions of po_delivery, picked together in one combo box. */
const DELIVERY_FLAGS = ['overdue', 'week'] as const;
const DELIVERY_FLAG_LABELS: Record<(typeof DELIVERY_FLAGS)[number], string> = {
  overdue: msg('지연'),
  week: msg('7일 이내'),
};
const inAWeek = () => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
};

function DeliveryView({ data, view }: { data: Extract<ViewData, { kind: 'po_delivery' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const flags = DELIVERY_FLAGS.filter((f) => (f === 'overdue' ? query.overdueOnly === true : !!query.to));
  rememberList('po_delivery', { ...query, page: page.page });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`납기 일정`}</h1>
          <p className="subtitle">
            {t`진행 중 발주의 미입고 라인 ${page.total}개 · 지연 ${page.overdue}개. 확약일이 있으면 확약일, 없으면 요청 납기 기준입니다.`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="po_delivery" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`조건`}
          options={DELIVERY_FLAGS.map((v) => ({ value: v, label: tr(DELIVERY_FLAG_LABELS[v]) }))}
          selected={flags}
          disabled={busy}
          onChange={(values) => {
            const { overdueOnly: _o, to: _t, ...rest } = query;
            void go('po_delivery', {
              ...rest,
              ...(values.includes('overdue') ? { overdueOnly: true } : {}),
              ...(values.includes('week') ? { to: inAWeek() } : {}),
              page: 1,
            });
          }}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <div className="empty">{t`해당하는 미입고 라인이 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`납기`}</th>
                <th>{t`발주`}</th>
                <th>{t`협력사`}</th>
                <th>{t`품목`}</th>
                <th className="num">{t`잔량`}</th>
                <th className="num">{t`운송중`}</th>
                <th>{t`상태`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((r) => (
                <tr
                  key={`${r.poId}:${r.lineNo}`}
                  className="clickable"
                  onClick={() => void go('po_get', { poId: r.poId })}
                >
                  <td className={r.overdueDays ? 'warn-text nowrap' : 'nowrap'}>
                    {r.dueDate}
                    {r.overdueDays ? t` (${r.overdueDays}일 지연)` : ''}
                    {r.promisedDate && r.promisedDate !== r.needDate && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {t`요청 ${r.needDate}`}
                      </div>
                    )}
                  </td>
                  <td className="mono nowrap">
                    {r.poCode}-{r.lineNo}
                  </td>
                  <td>{r.supplier.name}</td>
                  <td>
                    <span className="mono nowrap">{r.item.code}</span> {r.item.name}
                  </td>
                  <td className="num">
                    {fmtQty(r.remainingQty)} <span className="muted">{r.uom}</span>
                  </td>
                  <td className="num">{r.inTransitQty ? fmtQty(r.inTransitQty) : '-'}</td>
                  <td>
                    {r.confirmed ? (
                      <Badge tone="info">{t`확인됨`}</Badge>
                    ) : (
                      <Badge tone="warn">{t`미확인`}</Badge>
                    )}
                  </td>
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
        onPage={(p) => void go('po_delivery', { ...query, page: p })}
      />
    </>
  );
}

// ================================================================ ASN

const ASN_STATUSES = ['shipped', 'received', 'cancelled'] as const;

function AsnListView({ data, view }: { data: Extract<ViewData, { kind: 'asn_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const statuses = (query.statuses as string[] | undefined) ?? [];
  rememberList('asn_list', { ...query, page: page.page });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`출하 통지 (ASN)`}</h1>
          <p className="subtitle">
            {t`협력사가 포털에서 등록한 출하 내역입니다. 입고는 발주 화면에서 처리합니다.`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="asn_list" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={ASN_STATUSES.map((v) => ({ value: v, label: ASN_STATUS_LABELS[v] }))}
          selected={statuses}
          disabled={busy}
          onChange={(values) => {
            const { statuses: _s, ...rest } = query;
            void go('asn_list', { ...rest, ...(values.length ? { statuses: values } : {}), page: 1 });
          }}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <div className="empty">{t`출하 통지가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`번호`}</th>
                <th>{t`발주`}</th>
                <th>{t`협력사`}</th>
                <th>{t`상태`}</th>
                <th>{t`출하일`}</th>
                <th>{t`도착 예정`}</th>
                <th className="num">{t`라인`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((a) => (
                <tr key={a.id} className="clickable" onClick={() => void go('asn_get', { asnId: a.id })}>
                  <td className="mono nowrap">{a.code}</td>
                  <td className="mono nowrap">{a.poCode}</td>
                  <td>{a.supplier.name}</td>
                  <td>
                    <Badge tone={ASN_TONE[a.status]}>{a.statusLabel}</Badge>
                  </td>
                  <td className="nowrap">{a.shipDate}</td>
                  <td className="nowrap">{a.eta ?? '-'}</td>
                  <td className="num">{a.lines.length}</td>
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
        onPage={(p) => void go('asn_list', { ...query, page: p })}
      />
    </>
  );
}

function AsnView({ a, view }: { a: Asn; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{a.code}</h1>
            <Badge tone={ASN_TONE[a.status]}>{a.statusLabel}</Badge>
          </div>
          <p className="subtitle">{t`${a.supplier.name} · 발주 ${a.poCode}`}</p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void go('po_get', { poId: a.poId })}
          >
            {t`발주 보기`}
          </button>
          <BackToList go={go} busy={busy} tool="asn_list" args={{ statuses: ['shipped'] }} />
          {a.packingFile && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void go('asn_packing_open', { asnId: a.id })}
            >
              📎 {a.packingFile.name}
            </button>
          )}
        </div>
      </div>
      <div className="grid">
        <Field label={t`출하일`}>{a.shipDate}</Field>
        <Field label={t`도착 예정`}>{a.eta}</Field>
        <Field label={t`운송사`}>{a.carrier}</Field>
        <Field label={t`송장 번호`}>{a.trackingNo}</Field>
        <Field label={t`등록`}>{when(a.createdAt)}</Field>
        {a.receivedAt && <Field label={t`입고`}>{when(a.receivedAt)}</Field>}
        {a.note && <Field label={t`메모`}>{a.note}</Field>}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t`품목`}</th>
              <th className="num">{t`수량`}</th>
              <th>LOT</th>
            </tr>
          </thead>
          <tbody>
            {a.lines.map((l) => (
              <tr key={l.poLineId}>
                <td>{l.lineNo}</td>
                <td>{l.item}</td>
                <td className="num">
                  {fmtQty(l.qty)} <span className="muted">{l.uom}</span>
                </td>
                <td className="mono nowrap">{l.lotNo ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <OrdersApp />
  </StrictMode>,
);
