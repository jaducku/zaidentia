import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { ASN_STATUS_LABELS, PO_STATUS_LABELS, PO_STATUSES } from '@zaidentia/shared/labels';
import { createContext, StrictMode, useContext, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Empty, Field, fmtQty, Loading, Notice, Pager, ReasonConfirm, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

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
        {data.kind === 'po_list' && <PoListView data={data} view={view} />}
        {data.kind === 'po' && (
          <PoView key={`${data.po.id}:${data.po.status}:${data.po.revision}`} d={data.po} view={view} />
        )}
        {data.kind === 'po_delivery' && <DeliveryView data={data} view={view} />}
        {data.kind === 'asn_list' && <AsnListView data={data} view={view} />}
        {data.kind === 'asn' && <AsnView a={data.asn} view={view} />}
        {data.kind === 'asn_packing_link' && (
          <Section>
            <p>{data.fileName}</p>
            <Button size="sm" onClick={() => void view.openLink(data.url)}>
              {t`파일 열기 (5분간 유효)`}
            </Button>
          </Section>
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
    <Tabs
      value={active}
      activationMode="manual"
      onValueChange={(tool) => {
        const item = items.find(([k]) => k === tool);
        if (item) void go(item[0], item[2]);
      }}
    >
      <TabsList aria-label={t`발주 화면`}>
        {items.map(([tool, label]) => (
          <TabsTrigger key={tool} value={tool} disabled={busy}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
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
        <Empty>{t`조건에 맞는 발주가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`발주번호`}</TableHead>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead className="num">{t`금액`}</TableHead>
              <TableHead>{t`입고`}</TableHead>
              <TableHead>{t`다음 납기`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((p) => (
              <TableRow key={p.id} className="clickable" onClick={() => void go('po_get', { poId: p.id })}>
                <TableCell className="mono nowrap">
                  {p.code}
                  {p.revision > 0 && <span className="muted"> r{p.revision}</span>}
                </TableCell>
                <TableCell>
                  {p.supplier.name}
                  <div className="muted text-xs">{t`${p.sourceLabel} · 라인 ${p.lineCount}`}</div>
                </TableCell>
                <TableCell>
                  <Badge tone={PO_TONE[p.status]}>{p.statusLabel}</Badge>{' '}
                  {p.openChange && (
                    <Badge tone="warn">
                      {p.openChange.initiator === 'supplier' ? t`협력사 제안` : t`변경 회신 대기`}
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="num">
                  {money(p.totalAmount)} <span className="muted">{p.currency}</span>
                </TableCell>
                <TableCell>
                  <Meter percent={p.progress} /> <span className="muted">{p.progress}%</span>
                </TableCell>
                <TableCell className={p.overdueLines ? 'warn-text nowrap' : 'muted nowrap'}>
                  {p.nextDue ?? '-'}
                  {p.overdueLines ? t` (지연 ${p.overdueLines})` : ''}
                </TableCell>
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
            <Button size="sm" disabled={busy} onClick={() => setMode('submit')}>
              {tx('action')`발행`}
            </Button>
          )}
          {d.can.decide && pending && (
            <Button size="sm" disabled={busy} onClick={() => setMode('decide')}>
              {t`협력사 제안 검토`}
            </Button>
          )}
          {d.can.receive && (
            <Button size="sm" disabled={busy} onClick={() => startReceive(shipped[0] ?? null)}>
              {tx('action')`입고`}
            </Button>
          )}
          {d.can.close && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setMode('close')}>
              {t`잔량 마감`}
            </Button>
          )}
          {d.can.cancel && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('verb')`취소`}
            </Button>
          )}
          <BackToList go={go} busy={busy} tool="po_list" />
        </div>
      </div>

      {d.warnings.map((w) => (
        <Notice key={w} tone="info">
          {w}
        </Notice>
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

      <Section title={t`라인`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>{t`품목`}</TableHead>
              <TableHead className="num">{t`수량`}</TableHead>
              <TableHead className="num">{t`단가`}</TableHead>
              <TableHead className="num">{t`금액`}</TableHead>
              <TableHead>{t`요청 납기`}</TableHead>
              <TableHead>{t`확약일`}</TableHead>
              <TableHead className="num">{t`입고/운송중`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.lines.map((l) => (
              <TableRow key={l.id} className={l.status === 'cancelled' ? 'muted' : undefined}>
                <TableCell>{l.lineNo}</TableCell>
                <TableCell>
                  <span className="mono nowrap">{l.item.code}</span> {l.item.name}
                  {l.note && <div className="muted text-xs">{l.note}</div>}
                </TableCell>
                <TableCell className="num">
                  {fmtQty(l.qty)} <span className="muted">{l.uom}</span>
                </TableCell>
                <TableCell className="num">{money(l.unitPrice)}</TableCell>
                <TableCell className="num">{money(l.amount)}</TableCell>
                <TableCell className="nowrap">{l.needDate}</TableCell>
                <TableCell className={l.late ? 'warn-text nowrap' : 'nowrap'}>
                  {l.promisedDate ?? '-'}
                </TableCell>
                <TableCell className="num">
                  {fmtQty(l.receivedQty)}
                  {l.inTransitQty > 0 && <span className="muted"> / {fmtQty(l.inTransitQty)}</span>}
                  {l.rejectedQty > 0 && <div className="warn-text">{t`불합격 ${fmtQty(l.rejectedQty)}`}</div>}
                </TableCell>
                <TableCell>
                  <Badge tone={LINE_TONE[l.state]}>{l.stateLabel}</Badge>
                  {l.overdueDays ? <div className="warn-text">{t`${l.overdueDays}일 지연`}</div> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      {d.asns.length > 0 && (
        <Section title={t`출하 통지`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`번호`}</TableHead>
                <TableHead>{t`상태`}</TableHead>
                <TableHead>{t`출하일 / 도착 예정`}</TableHead>
                <TableHead>{t`운송`}</TableHead>
                <TableHead>{t`라인`}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.asns.map((a) => (
                <TableRow
                  key={a.id}
                  className="clickable"
                  onClick={() => void go('asn_get', { asnId: a.id })}
                >
                  <TableCell className="mono nowrap">{a.code}</TableCell>
                  <TableCell>
                    <Badge tone={ASN_TONE[a.status]}>{a.statusLabel}</Badge>
                  </TableCell>
                  <TableCell>
                    {a.shipDate} / {a.eta ?? '-'}
                  </TableCell>
                  <TableCell>{[a.carrier, a.trackingNo].filter(Boolean).join(' ') || '-'}</TableCell>
                  <TableCell>
                    {a.lines.map((l) => (
                      <div key={l.poLineId}>
                        #{l.lineNo} {fmtQty(l.qty)} {l.uom}
                        {l.lotNo && <span className="muted"> LOT {l.lotNo}</span>}
                      </div>
                    ))}
                  </TableCell>
                  <TableCell>
                    <div className="row">
                      {a.status === 'shipped' && d.can.receive && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            startReceive(a);
                          }}
                        >
                          {tx('action')`입고`}
                        </Button>
                      )}
                      {a.packingFile && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void go('asn_packing_open', { asnId: a.id });
                          }}
                        >
                          {t`📎 포장 명세서`}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      {d.receipts.length > 0 && (
        <Section title={t`입고 기록`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`번호`}</TableHead>
                <TableHead>{t`입고일`}</TableHead>
                <TableHead>{t`출하 통지`}</TableHead>
                <TableHead>{t`라인`}</TableHead>
                <TableHead>{t`처리자`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.receipts.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="mono nowrap">{r.code}</TableCell>
                  <TableCell className="nowrap">{r.receivedOn}</TableCell>
                  <TableCell className="mono nowrap">{r.asnCode ?? '-'}</TableCell>
                  <TableCell>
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
                      </div>
                    ))}
                    {r.note && <div className="muted">{r.note}</div>}
                  </TableCell>
                  <TableCell>{r.receivedBy ?? '-'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      {d.changes.length > 0 && (
        <Section title={t`확인·변경 이력`}>
          {d.changes.map((c) => (
            <div key={c.id} className="grid gap-1">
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
              <ul className="m-0 list-disc pl-5">
                {c.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {c.response && (
                <div className="muted">{t`회신${c.decidedBy ? ` (${c.decidedBy})` : ''}: ${c.response}`}</div>
              )}
            </div>
          ))}
        </Section>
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
      className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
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
      <Textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t`결재 의견 (선택)`}
        maxLength={1000}
      />
      <div className="row">
        <Button size="sm" type="submit" disabled={busy}>
          {tx('action')`발행`}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {t`닫기`}
        </Button>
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
      className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
      onSubmit={(e) => {
        e.preventDefault();
        void onDecide(decision, response.trim());
      }}
    >
      <strong>
        {t`협력사 ${change.kindLabel} (${change.createdBy ?? t`협력사`}, ${when(change.createdAt)})`}
      </strong>
      {change.reason && <span>{t`사유: ${change.reason}`}</span>}
      <ul className="m-0 list-disc pl-5">
        {change.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <Tabs value={decision} onValueChange={(v) => setDecision(v as 'accepted' | 'rejected')}>
        <TabsList aria-label={t`결정`}>
          <TabsTrigger value="accepted">{t`수락 (발주에 반영)`}</TabsTrigger>
          <TabsTrigger value="rejected">{tx('action')`거절`}</TabsTrigger>
        </TabsList>
      </Tabs>
      <Textarea
        value={response}
        onChange={(e) => setResponse(e.target.value)}
        placeholder={
          decision === 'rejected' ? t`거절 사유 (협력사에 전달, 필수)` : t`협력사에 보낼 메모 (선택)`
        }
        maxLength={2000}
      />
      <div className="row">
        <Button
          variant={decision === 'rejected' ? 'destructive' : 'default'}
          size="sm"
          type="submit"
          disabled={busy || !valid}
        >
          {decision === 'accepted' ? tx('action')`수락` : tx('action')`거절`}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {t`닫기`}
        </Button>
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
      className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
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
      <div className="flex flex-wrap items-center gap-3">
        <Label className="font-normal">
          {t`기준`}
          <NativeSelect
            className="w-auto [&>select]:h-8"
            value={asn?.id ?? ''}
            onChange={(e) => onPick(shipped.find((a) => a.id === e.target.value) ?? null)}
          >
            {shipped.map((a) => (
              <option key={a.id} value={a.id}>
                {t`${a.code} (출하 ${a.shipDate})`}
              </option>
            ))}
            <option value="">{t`출하 통지 없이 직접 입고`}</option>
          </NativeSelect>
        </Label>
        <Label className="font-normal">
          {t`입고일`}
          <Input
            className="h-8"
            type="date"
            value={receivedOn}
            max={today()}
            onChange={(e) => setReceivedOn(e.target.value)}
          />
        </Label>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>{t`품목`}</TableHead>
            <TableHead className="num">{asn ? t`출하 수량` : t`잔량`}</TableHead>
            <TableHead>{t`합격`}</TableHead>
            <TableHead>{t`불합격`}</TableHead>
            <TableHead>{t`불합격 사유`}</TableHead>
            <TableHead>LOT</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows
            .filter((r) => r.line)
            .map(({ line, qty }) => {
              const v = drafts[line.lineNo]!;
              return (
                <TableRow key={line.id}>
                  <TableCell>{line.lineNo}</TableCell>
                  <TableCell>
                    <span className="mono nowrap">{line.item.code}</span> {line.item.name}
                  </TableCell>
                  <TableCell className="num">
                    {fmtQty(qty)} {line.uom}
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-8 w-[90px]"
                      inputMode="decimal"
                      aria-label={t`${line.lineNo} 합격 수량`}
                      value={v.accepted}
                      onChange={(e) => set(line.lineNo, { accepted: e.target.value })}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-8 w-20"
                      inputMode="decimal"
                      aria-label={t`${line.lineNo} 불합격 수량`}
                      value={v.rejected}
                      onChange={(e) => set(line.lineNo, { rejected: e.target.value })}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-8"
                      aria-label={t`${line.lineNo} 불합격 사유`}
                      value={v.reason}
                      disabled={!Number(v.rejected)}
                      onChange={(e) => set(line.lineNo, { reason: e.target.value })}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-8 w-[110px]"
                      aria-label={`${line.lineNo} LOT`}
                      value={v.lot}
                      onChange={(e) => set(line.lineNo, { lot: e.target.value })}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
        </TableBody>
      </Table>
      <Input
        className="h-8"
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
        <Button size="sm" type="submit" disabled={busy || !lines.length || problems.length > 0}>
          {t`입고 확정`}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {t`닫기`}
        </Button>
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
        <Empty>{t`해당하는 미입고 라인이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`납기`}</TableHead>
              <TableHead>{t`발주`}</TableHead>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead>{t`품목`}</TableHead>
              <TableHead className="num">{t`잔량`}</TableHead>
              <TableHead className="num">{t`운송중`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((r) => (
              <TableRow
                key={`${r.poId}:${r.lineNo}`}
                className="clickable"
                onClick={() => void go('po_get', { poId: r.poId })}
              >
                <TableCell className={r.overdueDays ? 'warn-text nowrap' : 'nowrap'}>
                  {r.dueDate}
                  {r.overdueDays ? t` (${r.overdueDays}일 지연)` : ''}
                  {r.promisedDate && r.promisedDate !== r.needDate && (
                    <div className="muted text-xs">{t`요청 ${r.needDate}`}</div>
                  )}
                </TableCell>
                <TableCell className="mono nowrap">
                  {r.poCode}-{r.lineNo}
                </TableCell>
                <TableCell>{r.supplier.name}</TableCell>
                <TableCell>
                  <span className="mono nowrap">{r.item.code}</span> {r.item.name}
                </TableCell>
                <TableCell className="num">
                  {fmtQty(r.remainingQty)} <span className="muted">{r.uom}</span>
                </TableCell>
                <TableCell className="num">{r.inTransitQty ? fmtQty(r.inTransitQty) : '-'}</TableCell>
                <TableCell>
                  {r.confirmed ? (
                    <Badge tone="info">{t`확인됨`}</Badge>
                  ) : (
                    <Badge tone="warn">{t`미확인`}</Badge>
                  )}
                </TableCell>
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
        <Empty>{t`출하 통지가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`발주`}</TableHead>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`출하일`}</TableHead>
              <TableHead>{t`도착 예정`}</TableHead>
              <TableHead className="num">{t`라인`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((a) => (
              <TableRow key={a.id} className="clickable" onClick={() => void go('asn_get', { asnId: a.id })}>
                <TableCell className="mono nowrap">{a.code}</TableCell>
                <TableCell className="mono nowrap">{a.poCode}</TableCell>
                <TableCell>{a.supplier.name}</TableCell>
                <TableCell>
                  <Badge tone={ASN_TONE[a.status]}>{a.statusLabel}</Badge>
                </TableCell>
                <TableCell className="nowrap">{a.shipDate}</TableCell>
                <TableCell className="nowrap">{a.eta ?? '-'}</TableCell>
                <TableCell className="num">{a.lines.length}</TableCell>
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
          <Button size="sm" disabled={busy} onClick={() => void go('po_get', { poId: a.poId })}>
            {t`발주 보기`}
          </Button>
          <BackToList go={go} busy={busy} tool="asn_list" args={{ statuses: ['shipped'] }} />
          {a.packingFile && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void go('asn_packing_open', { asnId: a.id })}
            >
              📎 {a.packingFile.name}
            </Button>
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
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>{t`품목`}</TableHead>
            <TableHead className="num">{t`수량`}</TableHead>
            <TableHead>LOT</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {a.lines.map((l) => (
            <TableRow key={l.poLineId}>
              <TableCell>{l.lineNo}</TableCell>
              <TableCell>{l.item}</TableCell>
              <TableCell className="num">
                {fmtQty(l.qty)} <span className="muted">{l.uom}</span>
              </TableCell>
              <TableCell className="mono nowrap">{l.lotNo ?? '-'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <OrdersApp />
  </StrictMode>,
);
