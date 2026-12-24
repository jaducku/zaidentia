import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { RFX_STATUS_LABELS, RFX_STATUSES } from '@zaidentia/shared/labels';
import { Fragment, StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import {
  Badge,
  Empty,
  Field,
  fmtQty,
  Loading,
  Notice,
  Pager,
  ReasonConfirm,
  Section,
  Tag,
} from '../shared/ui.js';
import '../shared/styles.css';
import './compare.css';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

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
  if (!data)
    return error ? (
      <main className="app">
        <Notice tone="error">{error}</Notice>
      </main>
    ) : (
      <Loading />
    );
  return (
    <main className="app">
      {error && <Notice tone="error">{error}</Notice>}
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
        <Empty>{t`RFx가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`제목`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{tx('field')`마감`}</TableHead>
              <TableHead className="num">{t`응답`}</TableHead>
              <TableHead>{t`담당`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((r) => (
              <TableRow key={r.id} className="clickable" onClick={() => void go('rfx_get', { rfxId: r.id })}>
                <TableCell className="mono">{r.code}</TableCell>
                <TableCell>
                  <strong>{r.title}</strong>
                  <div className="muted text-xs">
                    {r.typeLabel} · {t`${r.lineCount}개 라인`}
                    {r.currentRound > 1 ? t` · ${r.currentRound}차` : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={STATUS_TONE[r.status]}>{r.statusLabel}</Badge>
                </TableCell>
                <TableCell className="muted">{when(r.dueAt)}</TableCell>
                <TableCell className="num">
                  {r.respondedCount}/{r.supplierCount}
                </TableCell>
                <TableCell className="muted">{r.owner ?? '-'}</TableCell>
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
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.title}</h1>
            <Badge tone={STATUS_TONE[d.status]}>{d.statusLabel}</Badge>
            {d.sealed && <Tag>{t`밀봉`}</Tag>}
            {d.costBreakdown !== 'none' && <Tag>{t`원가 내역 ${d.costBreakdownLabel}`}</Tag>}
          </div>
          <p className="subtitle mono">
            {d.code} · {d.typeLabel}
            {d.currentRound > 1 ? t` · ${d.currentRound}차` : ''} · {t`담당 ${d.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {d.status === 'draft' && d.can.write && (
            <Button size="sm" disabled={busy} onClick={() => setMode('publish')}>
              {tx('action')`발송`}
            </Button>
          )}
          {d.canOpen && (
            <Button size="sm" disabled={busy} onClick={() => setMode('open')}>
              {t`개찰`}
            </Button>
          )}
          {(d.status === 'opened' ||
            d.status === 'awarding' ||
            d.status === 'awarded' ||
            (!d.sealed && d.status !== 'draft')) && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act('rfx_compare', { rfxId: d.id }, '', t`사용자가 ${d.code} 견적 비교표를 열었습니다.`)
              }
            >
              {t`견적 비교`}
            </Button>
          )}
          {(d.status === 'published' || d.status === 'closed') && d.can.write && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setMode('extend')}>
              {t`마감 변경`}
            </Button>
          )}
          {canCancel && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('action')`취소`}
            </Button>
          )}
          <BackToList go={go} busy={busy} tool="rfx_list" />
        </div>
      </div>

      {mode === 'publish' && (
        <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
          <strong>{t`협력사 ${d.suppliers.length}곳에 발송합니다. 마감 ${when(d.dueAt)}`}</strong>
          <span className="muted">
            {t`발송하면 협력사에게 메일이 나가고 포털에서 요청을 볼 수 있습니다. 발송 후에는 라인을 바꿀 수 없습니다.`}
          </span>
          <div className="row">
            <Button
              size="sm"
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
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {t`닫기`}
            </Button>
          </div>
        </div>
      )}
      {mode === 'open' && (
        <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
          <strong>{t`${d.currentRound}차 견적을 개찰합니다.`}</strong>
          <span className="muted">
            {t`개찰하면 제출된 견적 금액이 담당자에게 공개되며 되돌릴 수 없습니다. 개찰 기록은 감사 로그에 남습니다.`}
            {pending.length === 0 && d.status === 'published'
              ? t` 모든 협력사가 응답해 마감 전 개찰합니다.`
              : ''}
          </span>
          <div className="row">
            <Button
              size="sm"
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
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {t`닫기`}
            </Button>
          </div>
        </div>
      )}
      {mode === 'extend' && (
        <form
          className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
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
          <Input
            className="h-8"
            type="datetime-local"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            required
          />
          <Textarea
            value={extendReason}
            onChange={(e) => setExtendReason(e.target.value)}
            placeholder={t`사유 (2자 이상)`}
            required
            minLength={2}
          />
          <div className="row">
            <Button size="sm" type="submit" disabled={busy || extendReason.trim().length < 2}>
              {tx('action')`변경`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {t`닫기`}
            </Button>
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
      {d.description && <p className="m-0 whitespace-pre-wrap">{d.description}</p>}
      {d.approval && (
        <Notice tone="info">
          {t`낙찰 결재 ${d.approval.code}: ${d.approval.statusLabel}`}
          {d.approval.status === 'pending' && t` — 결재함(approval_list)에서 진행 상황을 볼 수 있습니다.`}
        </Notice>
      )}
      {d.sealedNow && d.status !== 'draft' && (
        <Notice tone="info">{t`밀봉 견적: 개찰 전에는 제출 여부만 보이고 금액은 보이지 않습니다.`}</Notice>
      )}

      <Section title={t`라인`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`라인`}</TableHead>
              <TableHead>{t`품목`}</TableHead>
              <TableHead className="num">{t`수량`}</TableHead>
              <TableHead>{t`납기`}</TableHead>
              <TableHead className="num">{t`목표 단가(내부)`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="mono">{l.lineNo}</TableCell>
                <TableCell>
                  <strong>{l.item.name}</strong>
                  <div className="mono">{[l.item.code, l.item.spec, l.note].filter(Boolean).join(' · ')}</div>
                </TableCell>
                <TableCell className="num">
                  {fmtQty(l.qty)} {l.uom}
                </TableCell>
                <TableCell className="muted">{l.needBy ?? '-'}</TableCell>
                <TableCell className="num">{money(l.targetPrice)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      <Section title={t`협력사`}>
        {d.suppliers.length === 0 ? (
          <div className="muted">{t`초대한 협력사가 없습니다. 대화로 “AVL 협력사 초대해줘”라고 요청하세요.`}</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`협력사`}</TableHead>
                <TableHead>{t`응답`}</TableHead>
                <TableHead>{t`견적`}</TableHead>
                <TableHead className="num">{t`합계`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.suppliers.map((s) => (
                <TableRow key={s.supplier.id}>
                  <TableCell>
                    <strong>{s.supplier.name}</strong>
                    <div className="mono">
                      {s.supplier.code}
                      {s.source === 'avl' ? ' · AVL' : ''}
                      {!s.inCurrentRound && d.currentRound > 1 ? t` · ${s.activeRound}차까지 참여` : ''}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge tone={SUP_TONE[s.status]}>{s.statusLabel}</Badge>
                    {s.declineReason && <div className="muted text-xs">{s.declineReason}</div>}
                  </TableCell>
                  <TableCell className="muted">
                    {s.quote
                      ? t`${s.quote.round}차 · ${when(s.quote.submittedAt)}${s.quote.revision > 1 ? t` (수정 ${s.quote.revision - 1}회)` : ''}`
                      : '-'}
                  </TableCell>
                  <TableCell className="num">
                    {s.quote ? (s.quote.totalAmount === null ? t`밀봉` : money(s.quote.totalAmount)) : '-'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <QnA d={d} view={view} onChanged={(msg) => setNotice(msg)} />

      {d.awards.length > 0 && (
        <Section
          title={
            <>
              {t`낙찰`}
              {d.status === 'awarding' ? t` (결재 대기)` : ''}
            </>
          }
        >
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
        </Section>
      )}
      {d.rounds.length > 1 && (
        <Section title={t`차수`}>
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
        </Section>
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
      className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
      onSubmit={(e) => {
        e.preventDefault();
        void send(questionId);
      }}
    >
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={questionId ? t`답변` : t`모든 초대 협력사에게 보낼 공지`}
        required
      />
      {questionId && (
        <Label className="font-normal">
          <Checkbox checked={isPublic} onCheckedChange={(c) => setPublic(c === true)} />
          {t`모든 초대 협력사에게 공개 (질문한 회사는 밝혀지지 않음)`}
        </Label>
      )}
      <div className="row">
        <Button size="sm" type="submit" disabled={busy || !body.trim()}>
          {t`보내기`}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setReplyTo(null)}>
          {t`닫기`}
        </Button>
      </div>
    </form>
  );
  return (
    <Section
      title={
        <>
          {t`질의응답`}
          {d.unansweredQuestions > 0 ? t` · 미답변 ${d.unansweredQuestions}건` : ''}
        </>
      }
      actions={
        d.can.write &&
        replyTo === null && (
          <Button variant="outline" size="sm" onClick={() => setReplyTo('')}>
            {t`공지 보내기`}
          </Button>
        )
      }
    >
      {replyTo === '' && form(null)}
      {questions.length === 0 ? (
        <div className="muted">{t`질의응답이 없습니다.`}</div>
      ) : (
        <ul className="list">
          {questions.map((q) => (
            <li key={q.id} className="block">
              <div className="muted text-xs">
                {q.authorType === 'buyer' ? t`공지 · ${q.authorName ?? ''}` : q.supplier?.name} ·{' '}
                {when(q.createdAt)}
                {!q.answered && <Badge tone="warn">{t`미답변`}</Badge>}
              </div>
              <div className="whitespace-pre-wrap">{q.body}</div>
              {replies(q.id).map((r) => (
                <div key={r.id} className="reply">
                  <div className="muted text-xs">
                    {r.isPublic ? t`답변 (공개)` : t`답변 (질문 협력사에게만)`} · {r.authorName} ·{' '}
                    {when(r.createdAt)}
                  </div>
                  <div className="whitespace-pre-wrap">{r.body}</div>
                </div>
              ))}
              {q.authorType === 'supplier' && !q.answered && d.can.write && replyTo !== q.id && (
                <Button variant="ghost" size="sm" onClick={() => setReplyTo(q.id)}>
                  {t`답변하기`}
                </Button>
              )}
              {replyTo === q.id && form(q.id)}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

type Pick = Record<string, Record<string, string>>; // lineId → supplierId → qty text

function CompareView({ c, view }: { c: Comparison; view: View }) {
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<Pick>({});
  const [reason, setReason] = useState('');
  const [round, setRound] = useState<{ ids: Set<string>; due: string; message: string } | null>(null);
  const [full, setFull] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const canAct = c.rfx.status === 'opened';
  const canPick = canAct && c.rfx.rfxType !== 'rfi';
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
  /** `total` is the approval amount (unit price × qty); `totalCost` is on the same basis as the ranking. */
  let total = 0;
  let totalCost = 0;
  for (const a of awards) {
    const cell = c.lines.find((l) => l.lineId === a.lineId)?.cells.find((x) => x.supplierId === a.supplierId);
    if (!cell || cell.unitPrice === null || !(a.qty > 0)) continue;
    total += cell.unitPrice * a.qty;
    totalCost += cell.unitPrice * Math.max(a.qty, cell.moq ?? 0) + (cell.toolingCost ?? 0);
  }
  const pickedLines = new Set(awards.filter((a) => a.qty > 0).map((a) => a.lineId)).size;
  // Totals compare only between suppliers that quoted every line.
  const lowestTotal = c.recommendation.singleSupplier?.tco ?? null;
  const perLineWinners = new Set(c.recommendation.perLine.map((r) => r.supplierId));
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
    <div className="quote-compare">
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{t`견적 비교 · ${c.rfx.title}`}</h1>
            <Badge tone={STATUS_TONE[c.rfx.status]}>{c.rfx.statusLabel}</Badge>
          </div>
          <p className="subtitle">
            {c.rfx.code} · {t`${c.openedRounds.join(', ')}차 개찰분`} · {c.rfx.currency}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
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
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={full ? 'full' : 'core'} onValueChange={(v) => setFull(v === 'full')}>
          <TabsList>
            <TabsTrigger value="core">{t`핵심`}</TabsTrigger>
            <TabsTrigger value="full">{t`전체 조건`}</TabsTrigger>
          </TabsList>
        </Tabs>
        {canPick && (
          <div className="flex flex-wrap items-center gap-2">
            {/* One supplier lowest on every line: both buttons would pick the same. */}
            {(perLineWinners.size > 1 || !c.recommendation.singleSupplier) && (
              <Button variant="outline" size="sm" onClick={applyPerLine}>
                {t`라인별 최저 적용`} · {money(c.recommendation.perLineTotal)}
              </Button>
            )}
            {c.recommendation.singleSupplier && (
              <Button
                variant="outline"
                size="sm"
                className="h-auto min-h-8 max-w-full shrink py-1 whitespace-normal"
                onClick={() => applySingle(c.recommendation.singleSupplier!.supplierId)}
              >
                {t`${c.recommendation.singleSupplier.name} 일괄 적용`}
              </Button>
            )}
          </div>
        )}
      </div>

      <CompareTable
        c={c}
        full={full}
        lowestTotal={lowestTotal}
        pick={canPick ? pick : null}
        busy={busy}
        onToggle={toggle}
        onQty={setQty}
        onCost={async (lineId) => {
          try {
            view.setData(await view.call<ViewData>('rfx_compare', { rfxId: c.rfx.id, lineId }));
            view.setError(null);
          } catch (err) {
            view.setError(errText(err));
          }
        }}
      />
      <p className="muted m-0 text-xs">
        {t`총비용(TCO) = 단가×max(수량, MOQ)+일회성 비용. 최저 표시는 총비용 기준입니다.`}
        {perLineWinners.size > 1 && ` ${t`라인별 최저 조합 ${money(c.recommendation.perLineTotal)}`}`}
      </p>

      {canPick && awards.length > 0 && (
        <div className="award-bar">
          <div>
            <span>{t`${pickedLines}/${c.lines.length}라인 선택`}</span>
            <strong>{t`총비용 ${money(totalCost)} ${c.rfx.currency}`}</strong>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPick({})}>
              {tx('action')`선택 해제`}
            </Button>
            <Button size="sm" onClick={() => reasonRef.current?.focus()}>
              {t`낙찰 사유 쓰기`}
            </Button>
          </div>
        </div>
      )}

      {canPick && (
        <Section title={t`낙찰 상신`}>
          {awards.length === 0 ? (
            <div className="muted">
              {t`비교표에서 라인별 낙찰 협력사를 선택하세요. 한 라인에 여러 곳을 고르면 수량을 나눠 입력합니다.`}
            </div>
          ) : (
            <form
              className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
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
              <strong>{t`결재 금액 ${money(total)} ${c.rfx.currency}`}</strong>
              {overLines.length > 0 && (
                <Notice tone="error">
                  {t`낙찰 수량이 요청 수량을 넘는 라인: ${overLines.map((l) => l.lineNo).join(', ')}`}
                </Notice>
              )}
              <Textarea
                ref={reasonRef}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t`낙찰 사유 (결재 문서에 기록, 2자 이상)`}
                required
                minLength={2}
              />
              <div className="row">
                <Button
                  size="sm"
                  type="submit"
                  disabled={busy || reason.trim().length < 2 || overLines.length > 0}
                >
                  {t`결재 올리기`}
                </Button>
              </div>
            </form>
          )}
        </Section>
      )}

      {canAct && (
        <Section title={t`재견적 (다음 차수)`}>
          {round === null ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setRound({
                  ids: new Set(c.suppliers.map((s) => s.supplierId)),
                  due: localInput(new Date(Date.now() + 2 * 86400_000)),
                  message: '',
                })
              }
            >
              {t`재견적 요청 작성`}
            </Button>
          ) : (
            <form
              className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
              onSubmit={(e) => {
                e.preventDefault();
                void newRound();
              }}
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {c.suppliers.map((s) => (
                  <Label key={s.supplierId} className="font-normal">
                    <Checkbox
                      checked={round.ids.has(s.supplierId)}
                      onCheckedChange={(checked) => {
                        const ids = new Set(round.ids);
                        if (checked === true) ids.add(s.supplierId);
                        else ids.delete(s.supplierId);
                        setRound({ ...round, ids });
                      }}
                    />
                    {s.name}
                  </Label>
                ))}
              </div>
              <Input
                className="h-8"
                type="datetime-local"
                value={round.due}
                onChange={(e) => setRound({ ...round, due: e.target.value })}
                required
              />
              <Textarea
                value={round.message}
                onChange={(e) => setRound({ ...round, message: e.target.value })}
                placeholder={t`협력사에게 보낼 요청 사항 (예: 목표 단가 수준으로 재검토 부탁드립니다)`}
                required
                minLength={2}
              />
              <div className="row">
                <Button
                  size="sm"
                  type="submit"
                  disabled={busy || round.ids.size === 0 || round.message.trim().length < 2}
                >
                  {t`재견적 요청`}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setRound(null)}>
                  {t`닫기`}
                </Button>
              </div>
            </form>
          )}
        </Section>
      )}
      {!canAct && c.rfx.status !== 'awarded' && (
        <Notice tone="info">
          {c.rfx.status === 'awarding'
            ? t`낙찰 결재가 진행중입니다.`
            : t`개찰 완료 상태에서 낙찰·재견적을 할 수 있습니다.`}
        </Notice>
      )}
    </div>
  );
}

/**
 * Quotes side by side: one column per supplier, one group of rows per line, one condition per row, so
 * every figure lines up across suppliers. The largest figure is the total cost, which is what ranks them.
 */
function CompareTable({
  c,
  full,
  lowestTotal,
  pick,
  busy,
  onToggle,
  onQty,
  onCost,
}: {
  c: Comparison;
  full: boolean;
  lowestTotal: number | null;
  /** null when nothing can be awarded (RFI, or not in the opened state). */
  pick: Pick | null;
  busy: boolean;
  onToggle: (lineId: string, supplierId: string, qty: number) => void;
  onQty: (lineId: string, supplierId: string, v: string) => void;
  onCost: (lineId: string) => void;
}) {
  const span = c.suppliers.length + 1;
  const terms: Array<[string, (s: Comparison['suppliers'][number]) => string | null]> = [
    [t`차수`, (s) => t`${s.round}차`],
    [t`평균 리드타임`, (s) => (s.avgLeadTimeDays !== null ? t`${s.avgLeadTimeDays}일` : null)],
    [t`결제 조건`, (s) => s.paymentTerms],
    [t`견적 유효기한`, (s) => s.validUntil],
    [t`비고`, (s) => s.note],
  ];
  return (
    <Table className="matrix quotes" style={{ minWidth: 104 + c.suppliers.length * 152 }}>
      <colgroup>
        <col className="w-[104px]" />
        {c.suppliers.map((s) => (
          <col key={s.supplierId} />
        ))}
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead className="align-bottom">{t`총비용 합계`}</TableHead>
          {c.suppliers.map((s) => {
            const complete = s.linesBid === c.lines.length;
            const gap = complete && lowestTotal !== null ? s.tco - lowestTotal : null;
            return (
              <TableHead key={s.supplierId} className="num">
                <div className="supplier" title={s.name}>
                  {s.name}
                </div>
                <div className="total">{money(s.tco)}</div>
                {gap === null ? (
                  <div className="over">{t`${s.linesBid}/${c.lines.length}라인만 견적`}</div>
                ) : gap <= 0 ? (
                  <div className="lowest">{t`최저`}</div>
                ) : (
                  <div>
                    +{money(gap)}
                    {lowestTotal ? ` (+${((gap / lowestTotal) * 100).toFixed(1)}%)` : ''}
                  </div>
                )}
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {c.lines.map((l) => {
          const cells = c.suppliers.map((s) => l.cells.find((x) => x.supplierId === s.supplierId));
          const bids = cells.filter((x): x is Cell => !!x && x.unitPrice !== null);
          // Same number of decimals across the line, so the prices line up digit by digit.
          const decimals = bids.some((x) => !Number.isInteger(x.unitPrice)) ? 2 : 0;
          const price = (n: number) =>
            n.toLocaleString(intlLocale(), { minimumFractionDigits: decimals, maximumFractionDigits: 2 });
          const row = (label: string, value: (x: Cell) => React.ReactNode, className?: string) => (
            <TableRow className={className}>
              <TableHead scope="row">{label}</TableHead>
              {c.suppliers.map((s, i) => {
                const x = cells[i];
                return (
                  <TableCell key={s.supplierId} className={`num${x?.rank === 1 ? ' best' : ''}`}>
                    {x && x.unitPrice !== null ? (value(x) ?? <span className="muted">-</span>) : null}
                  </TableCell>
                );
              })}
            </TableRow>
          );
          return (
            <Fragment key={l.lineId}>
              <TableRow className="line">
                <TableCell colSpan={span}>
                  <div>
                    <strong>
                      {l.lineNo} · {l.item.name}
                    </strong>
                    <span>{l.item.code}</span>
                    <span>
                      {fmtQty(l.qty)} {l.uom}
                    </span>
                    {l.targetPrice !== null && <span>{t`목표 ${money(l.targetPrice)}`}</span>}
                    {l.currentPrice && (
                      <span title={l.currentPrice.supplierName}>
                        {t`현재 단가 ${money(l.currentPrice.unitPrice)}`}
                      </span>
                    )}
                    {l.shouldCost !== null && <span>{t`적정 원가 ${money(l.shouldCost)}`}</span>}
                    {(l.shouldCost !== null || bids.some((x) => x.hasCostBreakdown)) && (
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto p-0 underline"
                        disabled={busy}
                        onClick={() => onCost(l.lineId)}
                      >
                        {t`원가 분석`}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
              <TableRow className="cost">
                <TableHead scope="row">{t`총비용`}</TableHead>
                {c.suppliers.map((s, i) => {
                  const x = cells[i];
                  if (!x || x.unitPrice === null)
                    return (
                      <TableCell key={s.supplierId} className="num muted">
                        {x?.noBid ? t`미응찰` : '-'}
                      </TableCell>
                    );
                  return (
                    <TableCell key={s.supplierId} className={`num amount${x.rank === 1 ? ' best' : ''}`}>
                      {x.rank === 1 && <span className="lowest">{t`최저`}</span>} {money(x.tco)}
                    </TableCell>
                  );
                })}
              </TableRow>
              {row(
                t`단가`,
                (x) => (
                  <>
                    {price(x.unitPrice!)}
                    {x.vsTargetPct !== null && (
                      <span
                        className={`vs-target ${diffTone(x.vsTargetPct)}`}
                      >{t`목표 ${pct(x.vsTargetPct)}`}</span>
                    )}
                  </>
                ),
                'price',
              )}
              {bids.some((x) => x.prevRoundPrice !== null) &&
                row(t`직전 차수 단가`, (x) => (x.prevRoundPrice !== null ? price(x.prevRoundPrice) : null))}
              {row(t`리드타임`, (x) => (x.leadTimeDays !== null ? t`${x.leadTimeDays}일` : null))}
              {bids.some((x) => x.toolingCost) &&
                row(t`일회성 비용`, (x) => (x.toolingCost ? money(x.toolingCost) : null))}
              {/* An MOQ above the requested quantity raises the total cost, so it always shows. */}
              {(full || bids.some((x) => (x.moq ?? 0) > l.qty)) &&
                row('MOQ', (x) =>
                  x.moq ? <span className={x.moq > l.qty ? 'over' : ''}>{fmtQty(x.moq)}</span> : null,
                )}
              {full &&
                l.shouldCost !== null &&
                row(t`적정 원가 대비`, (x) => (x.vsShouldCostPct !== null ? pct(x.vsShouldCostPct) : null))}
              {full && row(t`원가 내역`, (x) => (x.hasCostBreakdown ? t`제출` : null))}
              {bids.some((x) => x.remark) && row(t`비고`, (x) => x.remark, 'note')}
              {pick && (
                <TableRow className="pick">
                  <TableHead scope="row">{t`낙찰 선택`}</TableHead>
                  {c.suppliers.map((s, i) => {
                    const x = cells[i];
                    const chosen = pick[l.lineId]?.[s.supplierId];
                    return (
                      <TableCell key={s.supplierId} className={`num${x?.rank === 1 ? ' best' : ''}`}>
                        {x && x.unitPrice !== null && (
                          <div className="grid gap-1.5">
                            <Button
                              variant={chosen !== undefined ? 'default' : 'outline'}
                              size="sm"
                              aria-pressed={chosen !== undefined}
                              onClick={() => onToggle(l.lineId, s.supplierId, l.qty)}
                            >
                              {chosen !== undefined ? t`선택됨` : tx('action')`선택`}
                            </Button>
                            {chosen !== undefined && (
                              <Input
                                className="h-8 text-right"
                                aria-label={t`${s.name} 낙찰 수량`}
                                value={chosen}
                                onChange={(e) => onQty(l.lineId, s.supplierId, e.target.value)}
                              />
                            )}
                          </div>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              )}
            </Fragment>
          );
        })}
        {full && (
          <>
            <TableRow className="line">
              <TableCell colSpan={span}>
                <div>
                  <strong>{t`견적 조건`}</strong>
                </div>
              </TableCell>
            </TableRow>
            {terms.map(
              ([label, value]) =>
                c.suppliers.some((s) => value(s)) && (
                  <TableRow key={label} className="note">
                    <TableHead scope="row">{label}</TableHead>
                    {c.suppliers.map((s) => (
                      <TableCell key={s.supplierId} className="num">
                        {value(s) ?? <span className="muted">-</span>}
                      </TableCell>
                    ))}
                  </TableRow>
                ),
            )}
          </>
        )}
      </TableBody>
    </Table>
  );
}

/** Below target is good; only a clear overshoot is flagged, so the red stays meaningful. */
const diffTone = (v: number) => (v < 0 ? 'under' : v > 5 ? 'over' : 'muted');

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
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void back()}>
          {t`견적 비교`}
        </Button>
      </div>
      <p className="muted">
        {t`목표 ${money(c.line.targetPrice)}`} · {t`현재 단가 ${money(c.line.currentPrice?.unitPrice)}`}
        {c.line.currentPrice ? ` (${c.line.currentPrice.supplierName})` : ''}
        {t`. 괄호 안은 적정 원가 대비 차이이며, 10% 넘게 높은 항목을 표시합니다.`}
      </p>
      {used.length === 0 ? (
        <Empty>{t`원가 내역을 제출한 협력사가 없고 적정 원가도 등록되지 않았습니다.`}</Empty>
      ) : (
        <Table className="matrix">
          <TableHeader>
            <TableRow>
              <TableHead>{t`원가 항목`}</TableHead>
              <TableHead className="num">{t`적정 원가`}</TableHead>
              {c.suppliers.map((s) => (
                <TableHead key={s.supplierId} className="num">
                  {s.name}
                  {s.rank !== null && <span className="rank">#{s.rank}</span>}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {used.map(([k, label]) => (
              <TableRow key={k}>
                <TableCell>{tr(label)}</TableCell>
                <TableCell className="num">{sc ? money(sc.totals[k] ?? 0) : '-'}</TableCell>
                {c.suppliers.map((s) => {
                  const d = s.categoryDiffPct[k];
                  return (
                    <TableCell
                      key={s.supplierId}
                      className={`num${d !== null && d !== undefined && d > 10 ? ' over' : ''}`}
                    >
                      {s.breakdown ? money(s.breakdown.totals[k] ?? 0) : '-'}
                      {d !== null && d !== undefined && <div className="muted text-xs">{pct(d)}</div>}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            <TableRow>
              <TableCell>
                <strong>{t`단가`}</strong>
              </TableCell>
              <TableCell className="num">
                <strong>{sc ? money(sc.total) : '-'}</strong>
              </TableCell>
              {c.suppliers.map((s) => (
                <TableCell key={s.supplierId} className="num">
                  <strong>{money(s.unitPrice)}</strong>
                  {s.vsShouldCostPct !== null && (
                    <div className="muted text-xs">{pct(s.vsShouldCostPct)}</div>
                  )}
                  {!s.breakdown && <div className="muted text-xs">{t`내역 미제출`}</div>}
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Table>
      )}
      {sc?.basis && (
        <Section title={t`적정 원가 산정 근거`}>
          <p className="m-0 whitespace-pre-wrap">{sc.basis}</p>
        </Section>
      )}
      {[
        ...(sc ? [{ key: 'should', name: t`적정 원가`, block: sc as CostBlock }] : []),
        ...c.suppliers
          .filter((s) => s.breakdown)
          .map((s) => ({ key: s.supplierId, name: s.name, block: s.breakdown! })),
      ].map((b) => (
        <details key={b.key} className="bg-card text-card-foreground rounded-xl border px-4 py-3 shadow-xs">
          <summary className="cursor-pointer text-sm font-semibold">
            {t`${b.name} 상세 내역 (${b.block.lines.length}행)`}
          </summary>
          <div className="mt-3">
            <CostLines lines={b.block.lines} />
          </div>
        </details>
      ))}
    </>
  );
}

function CostLines({ lines }: { lines: CostLine[] }) {
  const label = new Map(COST_CATEGORIES);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t`항목`}</TableHead>
          <TableHead>{t`내용`}</TableHead>
          <TableHead className="num">{t`수량`}</TableHead>
          <TableHead className="num">{t`단가`}</TableHead>
          <TableHead className="num">{t`금액`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static rows
          <TableRow key={i}>
            <TableCell>{tr(label.get(l.category))}</TableCell>
            <TableCell>
              {l.name}
              {l.spec && <span className="muted"> · {l.spec}</span>}
            </TableCell>
            <TableCell className="num">
              {l.qty !== null && l.qty !== undefined ? `${fmtQty(l.qty)} ${l.unit ?? ''}` : ''}
            </TableCell>
            <TableCell className="num">{money(l.unitCost)}</TableCell>
            <TableCell className="num">{money(l.amount)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RfxApp />
  </StrictMode>,
);
