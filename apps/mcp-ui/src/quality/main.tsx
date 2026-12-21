import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import {
  INSPECTION_LOT_STATUS_LABELS,
  INSPECTION_LOT_STATUSES,
  NCR_SOURCE_LABELS,
  NCR_SOURCES,
  NCR_STATUS_LABELS,
  NCR_STATUSES,
  PPAP_STATUS_LABELS,
  PPAP_STATUSES,
} from '@zaidentia/shared/labels';
import { createContext, StrictMode, useContext, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, openInOwnView, rememberList } from '../shared/nav.js';
import { Badge, Empty, Field, fmtQty, Loading, Notice, Pager, ReasonConfirm, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Paperclip, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

/** An inline form (decision, record, notice) in a small card. */
const CONFIRM = 'bg-card grid gap-2 rounded-lg border p-3 shadow-xs';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
interface Ref {
  id: string;
  code: string;
  name: string;
}
interface Characteristic {
  key: string;
  name: string;
  kind: 'measure' | 'attribute';
  nominal?: number | null;
  lsl?: number | null;
  usl?: number | null;
  unit?: string | null;
  critical?: boolean;
  method?: string | null;
}
interface Sampling {
  mode: 'aql' | 'fixed' | 'full';
  aql: number | null;
  codeLetter: string | null;
  sampleSize: number;
  accept: number;
  reject: number;
}
interface Result {
  key: string;
  inspected: number;
  defects: number;
  values: number[];
  note: string | null;
}
type LotStatus = 'pending' | 'accepted' | 'rejected';
interface LotSummary {
  id: string;
  code: string;
  status: LotStatus;
  statusLabel: string;
  supplier: Ref;
  item: Ref & { uom: string };
  po: { id: string; code: string; lineNo: number };
  receiptCode: string;
  lotNo: string | null;
  lotQty: number;
  receivedOn: string;
  sampling: Sampling;
  defects: number | null;
  inspectedAt: string | null;
  inspectedBy: string | null;
  waitingDays: number | null;
  ncr: { id: string; code: string; status: NcrStatus; disposition: string | null } | null;
}
interface LotDetail extends LotSummary {
  characteristics: Characteristic[];
  results: Result[];
  note: string | null;
  plan: { id: string; revision: number | null; supplierSpecific: boolean } | null;
  can: { record: boolean };
}
type NcrStatus = 'open' | 'issued' | 'closed' | 'cancelled';
type Disposition = 'return' | 'sort' | 'rework' | 'use_as_is' | 'scrap';
interface NcrSummary {
  id: string;
  code: string;
  source: 'incoming' | 'process' | 'customer' | 'other';
  sourceLabel: string;
  status: NcrStatus;
  statusLabel: string;
  title: string;
  supplier: Ref;
  item: (Ref & { uom: string }) | null;
  severity: 'critical' | 'major' | 'minor';
  severityLabel: string;
  defectTypeLabel: string;
  affectedQty: number | null;
  defectQty: number | null;
  disposition: Disposition | null;
  dispositionLabel: string | null;
  owner: string | null;
  createdAt: string;
  issuedAt: string | null;
  ack: { at: string; by: string | null; comment: string | null; disputed: boolean } | null;
  car: { id: string; code: string; status: string; statusLabel: string } | null;
}
interface NcrDetail extends NcrSummary {
  description: string;
  lotNo: string | null;
  po: { id: string; code: string } | null;
  lot: {
    id: string;
    code: string;
    lotQty: number;
    sampling: Sampling;
    defects: number | null;
    characteristics: Characteristic[];
    results: Result[];
  } | null;
  rejectedQty: number | null;
  dispositionNote: string | null;
  dispositionedAt: string | null;
  dispositionedBy: string | null;
  claimAmount: number | null;
  claimCurrency: string | null;
  claimNote: string | null;
  attachments: Array<{ id: string; fileId: string; name: string; size: number; createdAt: string }>;
  closedAt: string | null;
  closeComment: string | null;
  cancelReason: string | null;
  can: { edit: boolean; dispose: boolean; issue: boolean; close: boolean; cancel: boolean; attach: boolean };
}
type PpapStatus = 'draft' | 'requested' | 'submitted' | 'interim' | 'approved' | 'cancelled';
type ElementStatus = 'pending' | 'submitted' | 'accepted' | 'rejected';
interface PpapSummary {
  id: string;
  code: string;
  supplier: Ref;
  item: Ref;
  level: number;
  levelLabel: string;
  reasonLabel: string;
  status: PpapStatus;
  statusLabel: string;
  round: number;
  dueDate: string | null;
  overdueDays: number | null;
  interimUntil: string | null;
  progress: { submitted: number; accepted: number; total: number };
  owner: string | null;
  requestedAt: string | null;
  submittedAt: string | null;
}
interface PpapElement {
  element: number;
  name: string;
  physical: boolean;
  status: ElementStatus;
  statusLabel: string;
  note: string | null;
  comment: string | null;
  submittedAt: string | null;
  files: Array<{ id: string; fileId: string; name: string; size: number; round: number; createdAt: string }>;
}
interface PpapDetail extends PpapSummary {
  drawingRevision: string | null;
  requestNote: string | null;
  submitNote: string | null;
  decisionComment: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  cancelReason: string | null;
  elements: PpapElement[];
  reviews: Array<{
    round: number;
    decision: 'approved' | 'interim' | 'rejected';
    decisionLabel: string;
    comment: string | null;
    elements: Array<{ element: number; status: 'accepted' | 'rejected'; comment: string | null }>;
    interimUntil: string | null;
    decidedBy: string | null;
    createdAt: string;
  }>;
  avl: { status: string; statusLabel: string; validTo: string | null } | null;
  can: { edit: boolean; request: boolean; review: boolean; cancel: boolean };
  notice?: string | null;
}
interface Plan {
  id: string;
  item: Ref & { uom: string };
  supplier: Ref | null;
  mode: 'aql' | 'fixed' | 'full' | 'skip';
  modeLabel: string;
  aql: number | null;
  sampleSize: number | null;
  acceptNo: number | null;
  characteristics: Characteristic[];
  note: string | null;
  active: boolean;
  revision: number;
  updatedBy: string | null;
  updatedAt: string;
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'inspection_plan_list'; page: Page<Plan>; query: Record<string, unknown> }
  | {
      kind: 'inspection_plan';
      item: Ref & { uom: string };
      supplier: Ref | null;
      plan: Plan | null;
      plans: Plan[];
    }
  | { kind: 'inspection_plan_saved'; plan: Plan }
  | { kind: 'inspection_list'; page: Page<LotSummary>; query: Record<string, unknown> }
  | { kind: 'inspection'; lot: LotDetail }
  | { kind: 'ncr_list'; page: Page<NcrSummary>; query: Record<string, unknown> }
  | { kind: 'ncr'; ncr: NcrDetail }
  | { kind: 'ppap_list'; page: Page<PpapSummary>; query: Record<string, unknown> }
  | { kind: 'ppap'; ppap: PpapDetail }
  | { kind: 'quality_file_link'; url: string; fileName: string };

const LOT_TONE: Record<LotStatus, Tone> = { pending: 'warn', accepted: 'ok', rejected: 'bad' };
const NCR_TONE: Record<NcrStatus, Tone> = {
  open: 'warn',
  issued: 'info',
  closed: 'ok',
  cancelled: 'neutral',
};
const SEV_TONE: Record<NcrSummary['severity'], Tone> = { critical: 'bad', major: 'warn', minor: 'neutral' };
const PPAP_TONE: Record<PpapStatus, Tone> = {
  draft: 'neutral',
  requested: 'info',
  submitted: 'warn',
  interim: 'info',
  approved: 'ok',
  cancelled: 'neutral',
};
const EL_TONE: Record<ElementStatus, Tone> = {
  pending: 'neutral',
  submitted: 'warn',
  accepted: 'ok',
  rejected: 'bad',
};
const dispositions = (): Array<[Disposition, string, string]> => [
  ['return', t`반품`, t`로트 전량을 협력사에 돌려보냅니다. 전량이 발주의 불합격 수량이 됩니다.`],
  ['sort', t`선별`, t`전수 선별해 불량만 반품합니다. 선별에서 나온 불량 수량을 입력하세요.`],
  ['rework', t`수리·재작업`, t`수리 후 사용합니다. 입고 수량은 그대로 둡니다.`],
  ['use_as_is', t`특채`, t`이번에 한해 그대로 사용합니다. 입고 수량은 그대로 둡니다.`],
  ['scrap', t`폐기`, t`로트 전량을 폐기합니다. 전량이 발주의 불합격 수량이 됩니다.`],
];

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const plusDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const spec = (c: Characteristic) =>
  c.kind !== 'measure'
    ? t`계수`
    : `${c.lsl ?? ''}${c.lsl != null || c.usl != null ? ' ~ ' : ''}${c.usl ?? ''}${c.unit ? ` ${c.unit}` : ''}`;
const aqlText = (a: number | null) => (a === null ? '-' : Number.isInteger(a) ? a.toFixed(1) : String(a));
const samplingLabel = (s: Sampling) =>
  s.mode === 'full'
    ? t`전수 ${fmtQty(s.sampleSize)}개`
    : `${s.mode === 'aql' ? `AQL ${aqlText(s.aql)} · ${s.codeLetter} · ` : t`고정 · `}n=${s.sampleSize} · Ac ${s.accept} / Re ${s.reject}`;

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
  /** Opens a signed download link without leaving the current view. */
  async function open(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      const link = await view.call<{ url: string }>(tool, args);
      await view.openLink(link.url);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, go, open };
}

function QualityApp() {
  const view = useSrmView<ViewData>('quality');
  const { data, error } = view;
  const [notice, setNotice] = useState<string | null>(null);
  if (!data) return <div className="app">{error ? <Notice tone="error">{error}</Notice> : <Loading />}</div>;
  return (
    <NoticeContext.Provider value={setNotice}>
      <main className="app">
        {error && <Notice tone="error">{error}</Notice>}
        {notice && !error && <Notice tone="success">{notice}</Notice>}
        {data.kind === 'inspection_list' && <LotListView data={data} view={view} />}
        {data.kind === 'inspection' && (
          <LotView key={`${data.lot.id}:${data.lot.status}`} d={data.lot} view={view} />
        )}
        {data.kind === 'ncr_list' && <NcrListView data={data} view={view} />}
        {data.kind === 'ncr' && (
          <NcrView
            key={`${data.ncr.id}:${data.ncr.status}:${data.ncr.disposition}:${data.ncr.attachments.length}`}
            d={data.ncr}
            view={view}
          />
        )}
        {data.kind === 'ppap_list' && <PpapListView data={data} view={view} />}
        {data.kind === 'ppap' && (
          <PpapView
            key={`${data.ppap.id}:${data.ppap.status}:${data.ppap.round}`}
            d={data.ppap}
            view={view}
          />
        )}
        {data.kind === 'inspection_plan_list' && <PlanListView data={data} view={view} />}
        {data.kind === 'inspection_plan' && <PlanView data={data} view={view} />}
        {data.kind === 'inspection_plan_saved' && (
          <PlanView
            data={{
              kind: 'inspection_plan',
              item: data.plan.item,
              supplier: null,
              plan: data.plan,
              plans: [],
            }}
            view={view}
          />
        )}
        {data.kind === 'quality_file_link' && (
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
    ['inspection_list', t`수입검사`, { statuses: ['pending'] }],
    ['ncr_list', t`부적합`, { open: true }],
    ['ppap_list', 'PPAP', { open: true }],
    ['inspection_plan_list', t`검사 기준`, {}],
  ];
  return (
    <Tabs
      value={active}
      activationMode="manual"
      onValueChange={(tool) => {
        const item = items.find(([k]) => k === tool);
        if (item) void go(tool, item[2]);
      }}
    >
      <TabsList aria-label={t`품질 화면`}>
        {items.map(([tool, label]) => (
          <TabsTrigger key={tool} value={tool} disabled={busy}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

// ================================================================ inspection lots

const options = <K extends string>(values: readonly K[], labels: Record<K, string>) =>
  values.map((value) => ({ value, label: labels[value] }));
const arrayOf = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []);
/** Statuses picked in a list's query; `open: true` stands for the open statuses. */
const statusesIn = (query: Record<string, unknown>, open: readonly string[]) =>
  Array.isArray(query.statuses) ? (query.statuses as string[]) : query.open ? [...open] : [];
/** The query with new statuses (replacing the `open` shortcut), back to page 1. */
const withStatuses = (query: Record<string, unknown>, statuses: string[]) => {
  const { open: _open, statuses: _s, page: _p, ...rest } = query;
  return { ...rest, ...(statuses.length ? { statuses } : {}) };
};

const LOT_FILTER_KEYS = ['statuses', 'q', 'supplier', 'item', 'poId', 'from', 'to'] as const;
const lotBase = (query: Record<string, unknown>) =>
  Object.fromEntries(
    LOT_FILTER_KEYS.filter((k) => query[k] !== undefined && query[k] !== '').map((k) => [k, query[k]]),
  );

function LotListView({ data, view }: { data: Extract<ViewData, { kind: 'inspection_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const base = lotBase(query);
  rememberList('inspection_list', { ...base, page: page.page });
  const [q, setQ] = useState(typeof query.q === 'string' ? query.q : '');
  const [from, setFrom] = useState(typeof query.from === 'string' ? query.from : '');
  const [to, setTo] = useState(typeof query.to === 'string' ? query.to : '');
  const list = (args: Record<string, unknown>) => void go('inspection_list', lotBase({ ...args, page: 1 }));
  // Narrowing the model applied (supplier, item, PO) that the bar has no field for: shown so it can be removed.
  const first = page.items[0];
  const scoped: Array<[string, string]> = [];
  if (base.supplier) scoped.push(['supplier', t`협력사 ${first?.supplier.name ?? String(base.supplier)}`]);
  if (base.item)
    scoped.push(['item', t`품목 ${first ? `${first.item.code} ${first.item.name}` : String(base.item)}`]);
  if (base.poId) scoped.push(['poId', t`발주 ${first?.po.code ?? ''}`]);
  const filtered = Object.keys(base).some((k) => k !== 'statuses');
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`수입검사`}</h1>
          <p className="subtitle">
            {filtered ? t`조건에 맞는 로트 ${page.total}건` : t`전체 협력사 로트 ${page.total}건`} ·{' '}
            {t`행을 누르면 로트별 세부 현황을 봅니다.`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="inspection_list" />
      </div>
      <form
        className="filterbar flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          list({ ...base, q: q.trim(), from, to });
        }}
      >
        <MultiSelect
          label={t`상태`}
          options={options(INSPECTION_LOT_STATUSES, INSPECTION_LOT_STATUS_LABELS)}
          selected={arrayOf(base.statuses)}
          disabled={busy}
          onChange={(statuses) => list({ ...base, statuses: statuses.length ? statuses : undefined })}
        />
        <Input
          className="h-8 w-auto search"
          value={q}
          maxLength={100}
          placeholder={t`로트번호·LOT·협력사·품목 검색`}
          aria-label={t`검색`}
          onChange={(e) => setQ(e.target.value)}
        />
        <Input
          className="h-8 w-auto"
          type="date"
          aria-label={t`입고일 시작`}
          value={from}
          max={to || undefined}
          onChange={(e) => setFrom(e.target.value)}
        />
        <span className="muted">~</span>
        <Input
          className="h-8 w-auto"
          type="date"
          aria-label={t`입고일 끝`}
          value={to}
          min={from || undefined}
          onChange={(e) => setTo(e.target.value)}
        />
        <Button variant="outline" size="sm" type="submit" disabled={busy}>
          {t`검색`}
        </Button>
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setQ('');
              setFrom('');
              setTo('');
              list({ statuses: base.statuses });
            }}
          >
            {t`조건 지우기`}
          </Button>
        )}
      </form>
      {scoped.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {scoped.map(([key, label]) => (
            <Button
              key={key}
              variant="secondary"
              size="xs"
              aria-label={t`${label} 조건 빼기`}
              disabled={busy}
              onClick={() => list({ ...base, [key]: undefined })}
            >
              {label}
              <X />
            </Button>
          ))}
        </div>
      )}
      {page.items.length === 0 ? (
        <Empty>{t`해당하는 검사 로트가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`로트`}</TableHead>
              <TableHead>{t`협력사 · 품목`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead className="num">{t`수량`}</TableHead>
              <TableHead>{t`샘플링`}</TableHead>
              <TableHead>{t`입고`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((l) => (
              <TableRow
                key={l.id}
                className="clickable"
                onClick={() => void go('inspection_get', { lotId: l.id })}
              >
                <TableCell className="mono nowrap">{l.code}</TableCell>
                <TableCell>
                  {l.supplier.name}
                  <div className="muted text-xs">
                    {l.item.code} {l.item.name}
                    {l.lotNo ? ` · LOT ${l.lotNo}` : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={LOT_TONE[l.status]}>{l.statusLabel}</Badge>
                  {l.ncr && <div className="muted mono nowrap">{l.ncr.code}</div>}
                </TableCell>
                <TableCell className="num nowrap">
                  {fmtQty(l.lotQty)} <span className="muted">{l.item.uom}</span>
                </TableCell>
                <TableCell className="nowrap">
                  n={l.sampling.sampleSize} <span className="muted">Ac {l.sampling.accept}</span>
                  {l.defects !== null && (
                    <div className={l.defects ? 'warn-text' : 'muted'}>{t`불량 ${l.defects}`}</div>
                  )}
                </TableCell>
                <TableCell
                  className={l.waitingDays && l.waitingDays >= 2 ? 'warn-text nowrap' : 'muted nowrap'}
                >
                  {l.receivedOn}
                  {l.waitingDays ? t` (${l.waitingDays}일)` : ''}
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
        onPage={(p) => void go('inspection_list', { ...base, page: p })}
      />
    </>
  );
}

function LotView({ d, view }: { d: LotDetail; view: View }) {
  const { busy, go } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const chars: Characteristic[] = d.characteristics.length
    ? d.characteristics
    : [{ key: 'GENERAL', name: t`일반 검사 (외관·수량·라벨)`, kind: 'attribute' }];
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.code}</h1>
            <Badge tone={LOT_TONE[d.status]}>{d.statusLabel}</Badge>
          </div>
          <p className="subtitle">
            {d.supplier.name} · {d.item.code} {d.item.name} · {d.po.code}-{d.po.lineNo} ({d.receiptCode})
          </p>
        </div>
        <div className="row">
          {d.ncr && (
            <Button size="sm" disabled={busy} onClick={() => void go('ncr_get', { ncrId: d.ncr!.id })}>
              {t`부적합 ${d.ncr.code}`}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void openInOwnView(view, t`발주 ${d.po.code} 보여줘`)}
          >
            {t`발주 보기`}
          </Button>
          <BackToList go={go} busy={busy} tool="inspection_list" args={{ statuses: ['pending'] }} />
        </div>
      </div>
      <div className="grid">
        <Field label={t`로트 수량`}>
          {fmtQty(d.lotQty)} {d.item.uom}
        </Field>
        <Field label="LOT">{d.lotNo}</Field>
        <Field label={t`입고일`}>{d.receivedOn}</Field>
        <Field label={t`샘플링`}>{samplingLabel(d.sampling)}</Field>
        <Field label={t`검사 기준`}>
          {d.plan
            ? t`${d.plan.supplierSpecific ? t`협력사 전용` : t`공통`} · 개정 ${d.plan.revision ?? '-'}`
            : null}
        </Field>
        {d.inspectedAt && (
          <Field label={t`판정`}>
            {when(d.inspectedAt)} · {d.inspectedBy ?? '-'}
          </Field>
        )}
        {d.note && <Field label={t`메모`}>{d.note}</Field>}
      </div>
      {d.can.record ? (
        <RecordForm
          d={d}
          chars={chars}
          busy={busy}
          onSubmit={async (args, label) => {
            const next = await go('inspection_record', args);
            if (next && next.kind === 'inspection') {
              const msg =
                next.lot.status === 'accepted'
                  ? t`${label}: 합격 판정했습니다.`
                  : t`${label}: 불합격 판정했습니다. 부적합 보고서 ${next.lot.ncr?.code ?? ''}가 열렸습니다.`;
              setNotice(msg);
              await view.informModel(`${d.code} ${d.supplier.name} ${d.item.name}: ${msg}`);
            }
          }}
        />
      ) : (
        <ResultTable chars={chars} results={d.results} />
      )}
    </>
  );
}

function ResultTable({ chars, results }: { chars: Characteristic[]; results: Result[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t`검사 항목`}</TableHead>
          <TableHead>{t`규격`}</TableHead>
          <TableHead className="num">{t`검사`}</TableHead>
          <TableHead className="num">{t`불량`}</TableHead>
          <TableHead>{t`측정값`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {chars.map((c) => {
          const r = results.find((x) => x.key === c.key);
          return (
            <TableRow key={c.key}>
              <TableCell>
                {c.name} {c.critical && <Badge tone="bad">{t`치명`}</Badge>}
                {r?.note && <div className="muted">{r.note}</div>}
              </TableCell>
              <TableCell className="nowrap">{spec(c)}</TableCell>
              <TableCell className="num">{r ? r.inspected : '-'}</TableCell>
              <TableCell className={`num ${r?.defects ? 'warn-text' : ''}`}>{r ? r.defects : '-'}</TableCell>
              <TableCell className="muted text-xs">{r?.values.length ? r.values.join(', ') : '-'}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

interface RecordDraft {
  inspected: string;
  defects: string;
  values: string;
  note: string;
}

function RecordForm({
  d,
  chars,
  busy,
  onSubmit,
}: {
  d: LotDetail;
  chars: Characteristic[];
  busy: boolean;
  onSubmit: (args: Record<string, unknown>, label: string) => void | Promise<void>;
}) {
  const [drafts, setDrafts] = useState<Record<string, RecordDraft>>(() =>
    Object.fromEntries(
      chars.map((c) => [
        c.key,
        { inspected: String(d.sampling.sampleSize), defects: '0', values: '', note: '' },
      ]),
    ),
  );
  const [note, setNote] = useState('');
  const set = (key: string, patch: Partial<RecordDraft>) =>
    setDrafts((prev) => ({ ...prev, [key]: { ...prev[key]!, ...patch } }));
  const problems: string[] = [];
  let total = 0;
  let critical: string | null = null;
  const results = chars.map((c) => {
    const v = drafts[c.key]!;
    const values = v.values
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (values.some(Number.isNaN)) problems.push(t`${c.name}: 측정값은 숫자만 입력하세요.`);
    const inspected = Number(v.inspected);
    const given = Number(v.defects || 0);
    if (!(inspected > 0)) problems.push(t`${c.name}: 검사 수량을 입력하세요.`);
    if (values.length > inspected) problems.push(t`${c.name}: 측정값이 검사 수량보다 많습니다.`);
    const out = values.filter((x) => (c.lsl != null && x < c.lsl) || (c.usl != null && x > c.usl)).length;
    const defects = Math.max(given, out);
    if (defects > inspected) problems.push(t`${c.name}: 불량 수가 검사 수량보다 많습니다.`);
    total += defects;
    if (c.critical && defects > 0 && !critical) critical = c.name;
    return {
      key: c.key,
      inspected,
      defects: given,
      ...(values.length ? { values } : {}),
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
      out,
    };
  });
  const reject = critical !== null || total >= d.sampling.reject;
  return (
    <form
      className={CONFIRM}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(
          {
            lotId: d.id,
            results: results.map(({ out: _out, ...r }) => r),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
          t`${d.code} 불량 ${total}/${d.sampling.sampleSize}`,
        );
      }}
    >
      <strong>{t`검사 결과 입력`}</strong>
      <span className="muted">
        {t`${samplingLabel(d.sampling)}. 규격을 벗어난 측정값은 불량으로 셉니다. 치명 항목에 불량이 하나라도 있으면 불합격입니다.`}
      </span>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`검사 항목`}</TableHead>
            <TableHead>{t`규격`}</TableHead>
            <TableHead className="num">{t`검사 수량`}</TableHead>
            <TableHead className="num">{t`불량`}</TableHead>
            <TableHead>{t`측정값 (쉼표로 구분)`}</TableHead>
            <TableHead>{t`메모`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {chars.map((c, i) => {
            const v = drafts[c.key]!;
            const r = results[i]!;
            return (
              <TableRow key={c.key}>
                <TableCell className="min-w-24">
                  {c.name} {c.critical && <Badge tone="bad">{t`치명`}</Badge>}
                </TableCell>
                <TableCell className="nowrap">{spec(c)}</TableCell>
                <TableCell className="num">
                  <Input
                    className="h-8 w-16"
                    inputMode="numeric"
                    aria-label={t`${c.name} 검사 수량`}
                    value={v.inspected}
                    onChange={(e) => set(c.key, { inspected: e.target.value })}
                  />
                </TableCell>
                <TableCell className="num">
                  <Input
                    className="h-8 w-14"
                    inputMode="numeric"
                    aria-label={t`${c.name} 불량`}
                    value={v.defects}
                    onChange={(e) => set(c.key, { defects: e.target.value })}
                  />
                  {r.out > 0 && <div className="warn-text nowrap">{t`규격 밖 ${r.out}`}</div>}
                </TableCell>
                <TableCell>
                  {c.kind === 'measure' ? (
                    <Input
                      className="h-8 w-full min-w-40"
                      aria-label={t`${c.name} 측정값`}
                      placeholder="20.01, 19.98"
                      value={v.values}
                      onChange={(e) => set(c.key, { values: e.target.value })}
                    />
                  ) : (
                    <span className="muted">-</span>
                  )}
                </TableCell>
                <TableCell>
                  <Input
                    className="h-8 w-28"
                    aria-label={t`${c.name} 메모`}
                    value={v.note}
                    onChange={(e) => set(c.key, { note: e.target.value })}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t`검사 메모 (선택)`} />
      {problems.map((p) => (
        <span key={p} className="warn-text">
          {p}
        </span>
      ))}
      <Notice tone={reject ? 'error' : 'success'}>
        {t`예상 판정:`} <strong>{reject ? t`불합격` : t`합격`}</strong> {t`— 불량 ${total}개`}
        {critical
          ? t`, 치명 항목 "${critical}" 불량`
          : ` (Ac ${d.sampling.accept} / Re ${d.sampling.reject})`}
        {reject ? t`. 부적합 보고서가 자동으로 열리고 발주 담당자에게 알립니다.` : ''}
      </Notice>
      <div className="row">
        <Button
          variant={reject ? 'destructive' : 'default'}
          size="sm"
          type="submit"
          disabled={busy || problems.length > 0}
        >
          {reject ? t`불합격 판정` : t`합격 판정`}
        </Button>
      </div>
    </form>
  );
}

// ================================================================ NCR

function NcrListView({ data, view }: { data: Extract<ViewData, { kind: 'ncr_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  rememberList('ncr_list', { ...data.query, page: data.page.page });
  const { page, query } = data;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`부적합 보고서`}</h1>
          <p className="subtitle">
            {t`수입검사 불합격은 자동으로 열립니다. 공정 불량·고객 클레임은 “○○ 협력사 부적합 보고서 써줘”로 만듭니다.`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="ncr_list" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={options(NCR_STATUSES, NCR_STATUS_LABELS)}
          selected={statusesIn(query, ['open', 'issued'])}
          disabled={busy}
          onChange={(v) => void go('ncr_list', withStatuses(query, v))}
        />
        <MultiSelect
          label={t`출처`}
          options={options(NCR_SOURCES, NCR_SOURCE_LABELS)}
          selected={arrayOf(query.source)}
          disabled={busy}
          onChange={(v) => {
            const { source: _s, page: _p, ...rest } = query;
            void go('ncr_list', { ...rest, ...(v.length ? { source: v } : {}) });
          }}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`해당하는 부적합 보고서가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`내용`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`처분`}</TableHead>
              <TableHead>{t`협력사`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((r) => (
              <TableRow key={r.id} className="clickable" onClick={() => void go('ncr_get', { ncrId: r.id })}>
                <TableCell className="mono nowrap">{r.code}</TableCell>
                <TableCell>
                  {r.title}
                  <div className="muted text-xs">
                    {r.sourceLabel} · {r.defectTypeLabel} · <span>{r.severityLabel}</span>
                    {r.defectQty != null ? t` · 불량 ${fmtQty(r.defectQty)}` : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={NCR_TONE[r.status]}>{r.statusLabel}</Badge>
                  {r.ack && (
                    <div>
                      <Badge tone={r.ack.disputed ? 'bad' : 'ok'}>
                        {r.ack.disputed ? t`이의` : tx('status')`확인`}
                      </Badge>
                    </div>
                  )}
                </TableCell>
                <TableCell className={r.disposition ? '' : 'muted'}>
                  {r.dispositionLabel ?? t`미정`}
                </TableCell>
                <TableCell>
                  {r.supplier.name}
                  {r.car && <div className="muted mono nowrap">8D {r.car.code}</div>}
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
        onPage={(p) => void go('ncr_list', { ...query, page: p })}
      />
    </>
  );
}

type NcrMode = 'none' | 'dispose' | 'issue' | 'close' | 'cancel';

function NcrView({ d, view }: { d: NcrDetail; view: View }) {
  const { busy, go, open } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const [mode, setMode] = useState<NcrMode>('none');
  async function act(tool: string, args: Record<string, unknown>, done: string) {
    const next = await go(tool, args);
    if (next) {
      setNotice(done);
      setMode('none');
      await view.informModel(`${d.code} ${d.supplier.name}: ${done}`);
    }
  }
  async function attach(file: File) {
    const contentBase64 = await toBase64(file);
    await act(
      'ncr_attachment_add',
      { ncrId: d.id, fileName: file.name, contentBase64 },
      t`${file.name}을(를) 첨부했습니다.`,
    );
  }
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.code}</h1>
            <Badge tone={NCR_TONE[d.status]}>{d.statusLabel}</Badge>
            <Badge tone={SEV_TONE[d.severity]}>{d.severityLabel}</Badge>
          </div>
          <p className="subtitle">
            {d.title} · {d.supplier.name} · {d.sourceLabel} · {t`담당 ${d.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {d.can.dispose && (
            <Button size="sm" disabled={busy} onClick={() => setMode('dispose')}>
              {t`처분`}
            </Button>
          )}
          {d.can.issue && (
            <Button size="sm" disabled={busy} onClick={() => setMode('issue')}>
              {t`협력사 통보`}
            </Button>
          )}
          {d.can.close && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setMode('close')}>
              {tx('verb')`종결`}
            </Button>
          )}
          {d.can.cancel && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('verb')`취소`}
            </Button>
          )}
          <BackToList go={go} busy={busy} tool="ncr_list" args={{ open: true }} />
        </div>
      </div>
      {d.ack?.disputed && (
        <Notice tone="error">{t`협력사 이의 (${when(d.ack.at)} ${d.ack.by ?? ''}): ${d.ack.comment}`}</Notice>
      )}
      {d.status === 'open' && d.source === 'incoming' && !d.disposition && (
        <Notice tone="info">{t`처분이 정해질 때까지 발주 ${d.po?.code ?? ''}는 완료되지 않습니다.`}</Notice>
      )}

      {mode === 'dispose' && (
        <DisposeForm
          d={d}
          busy={busy}
          onCancel={() => setMode('none')}
          onSubmit={(args, done) => act('ncr_dispose', args, done)}
        />
      )}
      {mode === 'issue' && (
        <IssueForm
          d={d}
          busy={busy}
          onCancel={() => setMode('none')}
          onSubmit={(args, done) => act('ncr_issue', args, done)}
        />
      )}
      {mode === 'close' && (
        <CommentConfirm
          title={t`부적합 보고서를 종결합니다.`}
          label={tx('verb')`종결`}
          busy={busy}
          onCancel={() => setMode('none')}
          onConfirm={(comment) => act('ncr_close', { ncrId: d.id, comment }, t`종결했습니다.`)}
        />
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`부적합 보고서를 취소합니다.`}
          actionLabel={tx('verb')`취소`}
          danger
          busy={busy}
          onConfirm={(reason) => act('ncr_cancel', { ncrId: d.id, reason }, t`취소했습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}

      <div className="grid">
        <Field label={t`품목`}>{d.item ? `${d.item.code} ${d.item.name}` : null}</Field>
        <Field label={t`구분`}>
          {d.defectTypeLabel} · {d.sourceLabel}
        </Field>
        <Field label="LOT">{d.lotNo}</Field>
        <Field label={t`대상 / 불량`}>
          {d.affectedQty != null ? fmtQty(d.affectedQty) : '-'} /{' '}
          {d.defectQty != null ? fmtQty(d.defectQty) : '-'}
        </Field>
        {d.po && (
          <Field label={t`발주`}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void openInOwnView(view, t`발주 ${d.po!.code} 보여줘`)}
            >
              {d.po.code}
            </Button>
          </Field>
        )}
        {d.lot && (
          <Field label={t`검사 로트`}>
            <Button variant="ghost" size="sm" onClick={() => void go('inspection_get', { lotId: d.lot!.id })}>
              {d.lot.code}
            </Button>
          </Field>
        )}
        <Field label={t`통보`}>{d.issuedAt ? when(d.issuedAt) : null}</Field>
        <Field label={t`협력사 확인`}>
          {d.ack
            ? `${when(d.ack.at)}${d.ack.disputed ? t` (이의)` : ''}`
            : d.status === 'issued'
              ? tx('status')`대기`
              : null}
        </Field>
        {d.car && (
          <Field label={t`8D 시정조치`}>
            {d.car.code} · {d.car.statusLabel}
          </Field>
        )}
        {d.claimAmount != null && (
          <Field label={t`비용 청구`}>
            {fmtQty(d.claimAmount)} {d.claimCurrency}
          </Field>
        )}
      </div>
      <Section title={t`내용`}>
        <div className="whitespace-pre-wrap">{d.description}</div>
      </Section>
      {d.lot && (
        <Section title={t`검사 결과 · ${samplingLabel(d.lot.sampling)} · 불량 ${d.lot.defects ?? '-'}`}>
          <ResultTable
            chars={
              d.lot.characteristics.length
                ? d.lot.characteristics
                : [{ key: 'GENERAL', name: t`일반 검사`, kind: 'attribute' }]
            }
            results={d.lot.results}
          />
        </Section>
      )}
      {d.disposition && (
        <Section title={t`처분`}>
          <p>
            <strong>{d.dispositionLabel}</strong>
            {d.rejectedQty ? t` · 불합격 처리 ${fmtQty(d.rejectedQty)}` : ''} · {when(d.dispositionedAt)}{' '}
            {d.dispositionedBy ?? ''}
          </p>
          {d.dispositionNote && <p className="muted">{d.dispositionNote}</p>}
        </Section>
      )}
      {d.ack && !d.ack.disputed && d.ack.comment && (
        <Section title={t`협력사 의견`}>
          <p>{d.ack.comment}</p>
        </Section>
      )}
      <Section title={t`첨부 (${d.attachments.length})`}>
        <ul className="list">
          {d.attachments.map((a) => (
            <li key={a.id}>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void open('ncr_attachment_open', { ncrId: d.id, fileId: a.fileId })}
              >
                <Paperclip />
                {a.name}
              </Button>
              <span className="muted">{when(a.createdAt)}</span>
            </li>
          ))}
        </ul>
        {d.can.attach && (
          <Button variant="outline" size="sm" className="w-fit cursor-pointer" asChild>
            <label>
              {t`사진·자료 첨부`}
              <input
                type="file"
                hidden
                accept=".pdf,.png,.jpg,.jpeg,.xlsx"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void attach(f);
                }}
              />
            </label>
          </Button>
        )}
      </Section>
      {(d.closeComment || d.cancelReason) && (
        <Section title={d.status === 'closed' ? tx('status')`종결` : tx('status')`취소`}>
          <p>
            {d.closeComment ?? d.cancelReason} {d.closedAt ? `· ${when(d.closedAt)}` : ''}
          </p>
        </Section>
      )}
    </>
  );
}

function DisposeForm({
  d,
  busy,
  onSubmit,
  onCancel,
}: {
  d: NcrDetail;
  busy: boolean;
  onSubmit: (args: Record<string, unknown>, done: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [disposition, setDisposition] = useState<Disposition>('return');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const lotQty = d.lot?.lotQty ?? null;
  const n = Number(qty);
  const problems: string[] = [];
  if (disposition === 'sort' && d.lot) {
    if (qty === '' || Number.isNaN(n) || n < 0) problems.push(t`선별에서 나온 불량 수량을 입력하세요.`);
    else if (lotQty !== null && n > lotQty) problems.push(t`로트 수량 ${fmtQty(lotQty)}보다 많습니다.`);
  }
  if (note.trim().length < 2) problems.push(t`처분 내용을 적어 주세요.`);
  const options = dispositions();
  const label = options.find(([k]) => k === disposition)![1];
  return (
    <form
      className={CONFIRM}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(
          {
            ncrId: d.id,
            disposition,
            ...(disposition === 'sort' && qty !== '' ? { rejectedQty: n } : {}),
            note: note.trim(),
          },
          t`${label}(으)로 처분했습니다.`,
        );
      }}
    >
      <strong>{t`처분`}</strong>
      <span className="muted">{t`처분은 한 번만 정할 수 있습니다.`}</span>
      <Tabs value={disposition} onValueChange={(k) => setDisposition(k as Disposition)}>
        <TabsList aria-label={t`처분`}>
          {options.map(([k, l]) => (
            <TabsTrigger key={k} value={k}>
              {l}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <span className="muted">{options.find(([k]) => k === disposition)![2]}</span>
      {disposition === 'sort' && d.lot && (
        <Label className="font-normal">
          {t`선별 불량 수량`}
          <Input
            className="h-8 w-24"
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
          <span className="muted">/ {lotQty !== null ? fmtQty(lotQty) : '-'}</span>
        </Label>
      )}
      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={t`처분 내용 (예: 전수 선별 후 양품만 사용)`}
      />
      {problems.length > 0 && note.trim().length >= 2 && (
        <span className="warn-text">{problems.join(' ')}</span>
      )}
      <div className="row">
        <Button size="sm" type="submit" disabled={busy || problems.length > 0}>
          {t`${label}(으)로 처분`}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {tx('verb')`취소`}
        </Button>
      </div>
    </form>
  );
}

function IssueForm({
  d,
  busy,
  onSubmit,
  onCancel,
}: {
  d: NcrDetail;
  busy: boolean;
  onSubmit: (args: Record<string, unknown>, done: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [request8d, setRequest8d] = useState(d.severity !== 'minor');
  const [due, setDue] = useState(plusDays(7));
  const [message, setMessage] = useState('');
  return (
    <form
      className={CONFIRM}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(
          {
            ncrId: d.id,
            request8d,
            ...(request8d ? { responseDueDate: due } : {}),
            ...(message.trim() ? { message: message.trim() } : {}),
          },
          request8d ? t`협력사에 통보하고 8D 시정조치를 요청했습니다.` : t`협력사에 통보했습니다.`,
        );
      }}
    >
      <strong>{t`${d.supplier.name}에 부적합을 통보합니다.`}</strong>
      <span className="muted">{t`포털 사용자에게 메일이 가고, 첨부 파일도 협력사가 볼 수 있습니다.`}</span>
      <Label className="font-normal">
        <Checkbox checked={request8d} onCheckedChange={(c) => setRequest8d(c === true)} />
        {t`8D 시정조치 요구 함께 발행`}
      </Label>
      {request8d && (
        <Label className="font-normal">
          {t`회신 기한`}
          <Input
            className="h-8 w-auto"
            type="date"
            min={today()}
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </Label>
      )}
      <Textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder={t`협력사에 전할 말 (선택)`}
      />
      <div className="row">
        <Button size="sm" type="submit" disabled={busy}>
          {tx('verb')`통보`}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {tx('verb')`취소`}
        </Button>
      </div>
    </form>
  );
}

function CommentConfirm({
  title,
  label,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  label: string;
  busy: boolean;
  onConfirm: (comment: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [comment, setComment] = useState('');
  return (
    <form
      className={CONFIRM}
      onSubmit={(e) => {
        e.preventDefault();
        void onConfirm(comment.trim());
      }}
    >
      <strong>{title}</strong>
      <Textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={t`종결 의견 (2자 이상)`}
      />
      <div className="row">
        <Button size="sm" type="submit" disabled={busy || comment.trim().length < 2}>
          {label}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {tx('verb')`취소`}
        </Button>
      </div>
    </form>
  );
}

// ================================================================ PPAP

function PpapListView({ data, view }: { data: Extract<ViewData, { kind: 'ppap_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  rememberList('ppap_list', { ...data.query, page: data.page.page });
  const { page, query } = data;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`초도품 승인 (PPAP)`}</h1>
          <p className="subtitle">
            {t`“○○ 협력사에 품목 △△ PPAP 3수준으로 요청 준비해줘”처럼 대화로 초안을 만듭니다.`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="ppap_list" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={options(PPAP_STATUSES, PPAP_STATUS_LABELS)}
          selected={statusesIn(query, ['draft', 'requested', 'submitted', 'interim'])}
          disabled={busy}
          onChange={(v) => void go('ppap_list', withStatuses(query, v))}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`해당하는 PPAP가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`협력사 · 품목`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`요소`}</TableHead>
              <TableHead>{t`기한`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((p) => (
              <TableRow
                key={p.id}
                className="clickable"
                onClick={() => void go('ppap_get', { ppapId: p.id })}
              >
                <TableCell className="mono nowrap">{p.code}</TableCell>
                <TableCell>
                  {p.supplier.name}
                  <div className="muted text-xs">
                    {p.item.code} {p.item.name} · {p.levelLabel} · {p.reasonLabel}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={PPAP_TONE[p.status]}>{p.statusLabel}</Badge>
                  {p.round > 1 && <span className="muted"> {t`${p.round}차`}</span>}
                </TableCell>
                <TableCell className="nowrap">
                  {p.progress.accepted}/{p.progress.total}
                  <span className="muted"> {tx('status')`승인`}</span>
                </TableCell>
                <TableCell className={p.overdueDays ? 'warn-text nowrap' : 'muted nowrap'}>
                  {p.status === 'interim' ? `~${p.interimUntil}` : (p.dueDate ?? '-')}
                  {p.overdueDays ? t` (${p.overdueDays}일 초과)` : ''}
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
        onPage={(p) => void go('ppap_list', { ...query, page: p })}
      />
    </>
  );
}

type PpapMode = 'none' | 'request' | 'review' | 'cancel';

function PpapView({ d, view }: { d: PpapDetail; view: View }) {
  const { busy, go, open } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const [mode, setMode] = useState<PpapMode>(d.can.review ? 'review' : 'none');
  const [due, setDue] = useState(d.dueDate ?? plusDays(21));
  async function act(
    tool: string,
    args: Record<string, unknown>,
    done: string | ((p: PpapDetail) => string),
  ) {
    const next = await go(tool, args);
    if (next) {
      const msg = typeof done === 'string' ? done : next.kind === 'ppap' ? done(next.ppap) : t`처리했습니다.`;
      setNotice(msg);
      setMode('none');
      await view.informModel(`${d.code} ${d.supplier.name} ${d.item.name}: ${msg}`);
    }
  }
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.code}</h1>
            <Badge tone={PPAP_TONE[d.status]}>{d.statusLabel}</Badge>
            {d.round > 0 && <Badge tone="neutral">{t`${d.round}차`}</Badge>}
          </div>
          <p className="subtitle">
            {d.supplier.name} · {d.item.code} {d.item.name} · {d.levelLabel} · {d.reasonLabel}
          </p>
        </div>
        <div className="row">
          {d.can.request && (
            <Button size="sm" disabled={busy} onClick={() => setMode('request')}>
              {t`협력사에 요청`}
            </Button>
          )}
          {d.can.review && mode !== 'review' && (
            <Button size="sm" disabled={busy} onClick={() => setMode('review')}>
              {tx('verb')`판정`}
            </Button>
          )}
          {d.can.cancel && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('verb')`취소`}
            </Button>
          )}
          <BackToList go={go} busy={busy} tool="ppap_list" args={{ open: true }} />
        </div>
      </div>
      {mode === 'request' && (
        <form
          className={CONFIRM}
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              'ppap_request',
              { ppapId: d.id, dueDate: due },
              t`${d.supplier.name}에 PPAP를 요청했습니다 (기한 ${due}).`,
            );
          }}
        >
          <strong>{t`${d.supplier.name}에 PPAP 제출을 요청합니다.`}</strong>
          <span className="muted">{t`요청 후에는 수준과 제출 요소를 바꿀 수 없습니다.`}</span>
          <Label className="font-normal">
            {t`제출 기한`}
            <Input
              className="h-8 w-auto"
              type="date"
              min={today()}
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </Label>
          <div className="row">
            <Button size="sm" type="submit" disabled={busy}>
              {tx('verb')`요청`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {tx('verb')`취소`}
            </Button>
          </div>
        </form>
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`PPAP를 취소합니다.`}
          actionLabel={t`PPAP 취소`}
          danger
          busy={busy}
          onConfirm={(reason) => act('ppap_cancel', { ppapId: d.id, reason }, t`취소했습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}
      <div className="grid">
        <Field label={t`도면 개정`}>{d.drawingRevision}</Field>
        <Field label={t`제출 기한`}>
          {d.dueDate}
          {d.overdueDays ? t` (${d.overdueDays}일 초과)` : ''}
        </Field>
        {d.interimUntil && <Field label={t`임시 승인 만료`}>{d.interimUntil}</Field>}
        <Field label={t`요청`}>{d.requestedAt ? when(d.requestedAt) : null}</Field>
        <Field label={t`최근 제출`}>{d.submittedAt ? when(d.submittedAt) : null}</Field>
        <Field label="AVL">
          {d.avl ? `${d.avl.statusLabel}${d.avl.validTo ? ` (~${d.avl.validTo})` : ''}` : t`미등록`}
        </Field>
        <Field label={t`담당`}>{d.owner}</Field>
      </div>
      {d.requestNote && (
        <Section title={t`요구사항`}>
          <div className="whitespace-pre-wrap">{d.requestNote}</div>
        </Section>
      )}
      {d.submitNote && d.status === 'submitted' && (
        <Notice tone="info">{t`협력사 메모: ${d.submitNote}`}</Notice>
      )}
      {mode === 'review' && d.can.review ? (
        <ReviewForm
          d={d}
          busy={busy}
          onOpen={(fileId) => void open('ppap_file_open', { ppapId: d.id, fileId })}
          onCancel={() => setMode('none')}
          onSubmit={(args, label) =>
            act('ppap_review', args, (p) => `${label}${p.notice ? ` ${p.notice}` : ''}`)
          }
        />
      ) : (
        <ElementTable
          d={d}
          busy={busy}
          onOpen={(fileId) => void open('ppap_file_open', { ppapId: d.id, fileId })}
        />
      )}
      {d.reviews.length > 0 && (
        <Section title={t`검토 이력`}>
          <ul className="list">
            {d.reviews.map((r) => (
              <li key={`${r.round}:${r.createdAt}`}>
                <Badge tone={r.decision === 'approved' ? 'ok' : r.decision === 'interim' ? 'info' : 'bad'}>
                  {t`${r.round}차 ${r.decisionLabel}`}
                </Badge>
                <span className="muted">
                  {when(r.createdAt)} {r.decidedBy ?? ''}
                </span>
                {r.comment && <span>{r.comment}</span>}
                {r.interimUntil && <span className="muted">~{r.interimUntil}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

function FileLinks({
  el,
  round,
  busy,
  onOpen,
}: {
  el: PpapElement;
  round?: number;
  busy: boolean;
  onOpen: (fileId: string) => void;
}) {
  if (!el.files.length)
    return el.physical && el.note ? <span className="muted">{t`실물: ${el.note}`}</span> : null;
  return (
    <>
      {el.files.map((f) => (
        <Button
          variant="ghost"
          size="sm"
          key={f.id}
          className={round && f.round !== round ? 'opacity-60' : undefined}
          disabled={busy}
          onClick={() => onOpen(f.fileId)}
        >
          <Paperclip />
          {f.name}
          {f.round > 1 ? t` (${f.round}차)` : ''}
        </Button>
      ))}
      {el.note && <div className="muted">{el.note}</div>}
    </>
  );
}

function ElementTable({
  d,
  busy,
  onOpen,
}: {
  d: PpapDetail;
  busy: boolean;
  onOpen: (fileId: string) => void;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>#</TableHead>
          <TableHead>{t`제출 요소`}</TableHead>
          <TableHead>{t`상태`}</TableHead>
          <TableHead>{t`자료`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {d.elements.map((e) => (
          <TableRow key={e.element}>
            <TableCell>{e.element}</TableCell>
            <TableCell>
              {e.name}
              {e.physical && <span className="muted"> {t`(실물)`}</span>}
              {e.comment && <div className="warn-text">{e.comment}</div>}
            </TableCell>
            <TableCell>
              <Badge tone={EL_TONE[e.status]}>{e.statusLabel}</Badge>
            </TableCell>
            <TableCell>
              <FileLinks el={e} busy={busy} onOpen={onOpen} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ReviewForm({
  d,
  busy,
  onOpen,
  onSubmit,
  onCancel,
}: {
  d: PpapDetail;
  busy: boolean;
  onOpen: (fileId: string) => void;
  onSubmit: (args: Record<string, unknown>, label: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const judged = d.elements.filter((e) => e.status === 'submitted');
  const [verdicts, setVerdicts] = useState<
    Record<number, { status: 'accepted' | 'rejected'; comment: string }>
  >(() => Object.fromEntries(judged.map((e) => [e.element, { status: 'accepted', comment: '' }])));
  const [interim, setInterim] = useState(false);
  const [interimUntil, setInterimUntil] = useState(plusDays(60));
  const [comment, setComment] = useState('');
  const [due, setDue] = useState(plusDays(14));
  const rejected = Object.entries(verdicts).filter(([, v]) => v.status === 'rejected');
  const decision: 'approved' | 'interim' | 'rejected' = rejected.length
    ? interim
      ? 'interim'
      : 'rejected'
    : 'approved';
  const problems: string[] = [];
  for (const [el, v] of rejected)
    if (!v.comment.trim()) problems.push(t`요소 ${el}: 보완 사유를 적어 주세요.`);
  if (decision !== 'approved' && comment.trim().length < 2) problems.push(t`판정 의견을 적어 주세요.`);
  const set = (el: number, patch: Partial<{ status: 'accepted' | 'rejected'; comment: string }>) =>
    setVerdicts((prev) => ({ ...prev, [el]: { ...prev[el]!, ...patch } }));
  const label = {
    approved: t`승인했습니다.`,
    interim: t`임시 승인했습니다.`,
    rejected: t`보완을 요청했습니다.`,
  }[decision];
  return (
    <form
      className={CONFIRM}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(
          {
            ppapId: d.id,
            decision,
            elements: Object.entries(verdicts).map(([el, v]) => ({
              element: Number(el),
              status: v.status,
              ...(v.comment.trim() ? { comment: v.comment.trim() } : {}),
            })),
            ...(comment.trim() ? { comment: comment.trim() } : {}),
            ...(decision === 'interim' ? { interimUntil } : {}),
            ...(decision === 'rejected' ? { dueDate: due } : {}),
          },
          label,
        );
      }}
    >
      <strong>{t`${d.round}차 제출 판정`}</strong>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>{t`제출 요소`}</TableHead>
            <TableHead>{t`자료`}</TableHead>
            <TableHead>{t`판정`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {d.elements.map((e) => {
            const v = verdicts[e.element];
            return (
              <TableRow key={e.element}>
                <TableCell>{e.element}</TableCell>
                <TableCell>
                  {e.name}
                  {e.physical && <span className="muted"> {t`(실물)`}</span>}
                </TableCell>
                <TableCell>
                  <FileLinks el={e} round={d.round} busy={busy} onOpen={onOpen} />
                </TableCell>
                <TableCell>
                  {v ? (
                    <div className="row">
                      <NativeSelect
                        className="w-auto [&>select]:h-8"
                        aria-label={t`${e.element} 판정`}
                        value={v.status}
                        onChange={(ev) =>
                          set(e.element, { status: ev.target.value as 'accepted' | 'rejected' })
                        }
                      >
                        <option value="accepted">{t`적합`}</option>
                        <option value="rejected">{t`보완 필요`}</option>
                      </NativeSelect>
                      {v.status === 'rejected' && (
                        <Input
                          className="h-8"
                          aria-label={t`${e.element} 보완 사유`}
                          placeholder={t`보완 사유`}
                          value={v.comment}
                          onChange={(ev) => set(e.element, { comment: ev.target.value })}
                        />
                      )}
                    </div>
                  ) : (
                    <Badge tone={EL_TONE[e.status]}>{e.statusLabel}</Badge>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {rejected.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={interim ? 'interim' : 'reject'} onValueChange={(v) => setInterim(v === 'interim')}>
            <TabsList aria-label={t`판정 방식`}>
              <TabsTrigger value="reject">{t`반려 (보완 후 재제출)`}</TabsTrigger>
              <TabsTrigger value="interim">{t`임시 승인 (조건부 납품)`}</TabsTrigger>
            </TabsList>
          </Tabs>
          {interim ? (
            <Label className="font-normal">
              {t`만료일`}
              <Input
                className="h-8 w-auto"
                type="date"
                min={plusDays(1)}
                value={interimUntil}
                onChange={(e) => setInterimUntil(e.target.value)}
              />
            </Label>
          ) : (
            <Label className="font-normal">
              {t`재제출 기한`}
              <Input
                className="h-8 w-auto"
                type="date"
                min={today()}
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </Label>
          )}
        </div>
      )}
      <Textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={decision === 'approved' ? t`의견 (선택)` : t`판정 의견 (협력사에 전달됩니다)`}
      />
      <span className="muted">
        {decision === 'approved'
          ? t`모든 요소가 적합하면 승인되고, 품목 AVL에 승인 협력사로 등록됩니다.`
          : decision === 'interim'
            ? t`만료일까지 AVL 조건부로 납품할 수 있고, 협력사는 보완 요소를 다시 제출합니다.`
            : t`보완 필요 요소만 다음 차수에 다시 제출받습니다.`}
      </span>
      {problems.length > 0 && <span className="warn-text">{problems.join(' ')}</span>}
      <div className="row">
        <Button
          variant={decision === 'rejected' ? 'destructive' : 'default'}
          size="sm"
          type="submit"
          disabled={busy || problems.length > 0}
        >
          {
            { approved: tx('verb')`승인`, interim: tx('verb')`임시 승인`, rejected: tx('verb')`반려` }[
              decision
            ]
          }
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {t`닫기`}
        </Button>
      </div>
    </form>
  );
}

// ================================================================ plans

function PlanListView({
  data,
  view,
}: {
  data: Extract<ViewData, { kind: 'inspection_plan_list' }>;
  view: View;
}) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  rememberList('inspection_plan_list', { ...query, page: page.page });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`수입검사 기준`}</h1>
          <p className="subtitle">
            {t`“품목 △△ 수입검사 AQL 1.0, 외경 20±0.1 치명 항목으로 등록해줘”처럼 대화로 만들고 고칩니다.`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="inspection_plan_list" />
      </div>
      {page.items.length === 0 ? (
        <Empty>{t`등록된 검사 기준이 없습니다. 기준이 없는 품목은 입고 즉시 합격 처리됩니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`품목`}</TableHead>
              <TableHead>{t`적용`}</TableHead>
              <TableHead>{t`방식`}</TableHead>
              <TableHead>{t`검사 항목`}</TableHead>
              <TableHead>{t`개정`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((p) => (
              <TableRow
                key={p.id}
                className="clickable"
                onClick={() =>
                  void go('inspection_plan_get', {
                    item: p.item.id,
                    ...(p.supplier ? { supplier: p.supplier.id } : {}),
                  })
                }
              >
                <TableCell>
                  <span className="mono">{p.item.code}</span> {p.item.name}
                </TableCell>
                <TableCell>
                  {p.supplier ? p.supplier.name : <span className="muted">{t`공통`}</span>}
                </TableCell>
                <TableCell className="nowrap">
                  {p.mode === 'aql'
                    ? `AQL ${p.aql}`
                    : p.mode === 'fixed'
                      ? `n=${p.sampleSize} Ac ${p.acceptNo}`
                      : p.modeLabel}
                  {!p.active && <Badge tone="neutral">{t`미사용`}</Badge>}
                </TableCell>
                <TableCell>
                  {p.characteristics.length}
                  {p.characteristics.some((c) => c.critical) && (
                    <span className="muted"> {t`(치명 포함)`}</span>
                  )}
                </TableCell>
                <TableCell className="muted nowrap">r{p.revision}</TableCell>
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
        onPage={(p) => void go('inspection_plan_list', { ...query, page: p })}
      />
    </>
  );
}

function PlanView({ data, view }: { data: Extract<ViewData, { kind: 'inspection_plan' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { plan, item, plans } = data;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">
            {item.code} {item.name}
          </h1>
          <p className="subtitle">
            {t`수입검사 기준`}
            {data.supplier ? t` · ${data.supplier.name}에 적용` : ''}
          </p>
        </div>
        <div className="row">
          <Nav go={go} busy={busy} active="" />
          <BackToList go={go} busy={busy} tool="inspection_plan_list" />
        </div>
      </div>
      {!plan ? (
        <Empty>{t`이 품목에는 검사 기준이 없어 입고 즉시 합격 처리됩니다.`}</Empty>
      ) : (
        <>
          <div className="grid">
            <Field label={t`적용`}>{plan.supplier ? t`${plan.supplier.name} 전용` : t`공통`}</Field>
            <Field label={t`방식`}>
              {plan.modeLabel}
              {plan.mode === 'aql' ? ` · AQL ${aqlText(plan.aql)}` : ''}
              {plan.mode === 'fixed' ? ` · n=${plan.sampleSize}, Ac ${plan.acceptNo}` : ''}
            </Field>
            <Field label={t`상태`}>{plan.active ? tx('status')`사용` : t`사용 안 함`}</Field>
            <Field label={t`개정`}>
              r{plan.revision} · {when(plan.updatedAt)} {plan.updatedBy ?? ''}
            </Field>
            {plan.note && <Field label={t`메모`}>{plan.note}</Field>}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`키`}</TableHead>
                <TableHead>{t`검사 항목`}</TableHead>
                <TableHead>{t`규격`}</TableHead>
                <TableHead>{t`방법`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {plan.characteristics.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="muted">
                    {t`검사 항목이 없으면 일반 검사(외관·수량·라벨) 한 항목으로 판정합니다.`}
                  </TableCell>
                </TableRow>
              ) : (
                plan.characteristics.map((c) => (
                  <TableRow key={c.key}>
                    <TableCell className="mono">{c.key}</TableCell>
                    <TableCell>
                      {c.name} {c.critical && <Badge tone="bad">{t`치명`}</Badge>}
                    </TableCell>
                    <TableCell className="nowrap">
                      {spec(c)}
                      {c.nominal != null && <span className="muted"> {t`(기준 ${c.nominal})`}</span>}
                    </TableCell>
                    <TableCell className="muted">{c.method ?? '-'}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </>
      )}
      {plans.length > 1 && (
        <Section title={t`이 품목의 기준`}>
          <ul className="list">
            {plans.map((p) => (
              <li key={p.id}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || p.id === plan?.id}
                  onClick={() =>
                    void go('inspection_plan_get', {
                      item: item.id,
                      ...(p.supplier ? { supplier: p.supplier.id } : {}),
                    })
                  }
                >
                  {p.supplier ? p.supplier.name : t`공통`}
                </Button>
                <span className="muted">
                  {p.modeLabel}
                  {p.aql ? ` AQL ${aqlText(p.aql)}` : ''} · r{p.revision}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error(t`파일을 읽지 못했습니다.`));
    reader.readAsDataURL(file);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QualityApp />
  </StrictMode>,
);
