import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { APPROVAL_STATUS_LABELS, APPROVAL_STATUSES } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, openInOwnView, rememberList } from '../shared/nav.js';
import { Badge, Empty, Field, fmtQty, Loading, Notice, Pager, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type Status = 'pending' | 'approved' | 'rejected' | 'withdrawn';
type StepStatus = 'waiting' | 'pending' | 'approved' | 'rejected' | 'cancelled';

interface Approval {
  id: string;
  code: string;
  subjectType: string;
  subjectLabel: string;
  subjectId: string;
  title: string;
  amount: number | null;
  currency: string | null;
  status: Status;
  statusLabel: string;
  currentStep: number;
  requestedBy: string | null;
  reason: string | null;
  createdAt: string;
  decidedAt: string | null;
  steps: Array<{
    stepNo: number;
    roleCode: string;
    label: string;
    status: StepStatus;
    decidedBy: string | null;
    onBehalfOf: string | null;
    decidedAt: string | null;
    comment: string | null;
  }>;
  snapshot: Record<string, unknown>;
  canDecide: boolean;
  actingFor: string | null;
  canWithdraw: boolean;
}

interface Person {
  id: string;
  name: string;
  email: string;
  department: string | null;
}
type DelegationStatus = 'scheduled' | 'active' | 'ended' | 'revoked';
interface Delegation {
  id: string;
  delegator: Person;
  delegate: Person;
  startsOn: string;
  endsOn: string;
  days: number;
  subjectTypes: string[] | null;
  scopeLabel: string;
  reason: string;
  status: DelegationStatus;
  statusLabel: string;
  createdBy: string | null;
  revokedBy: string | null;
  decided: number;
  canRevoke: boolean;
}
interface MyDelegations {
  today: string;
  maxDays: number;
  canDelegate: boolean;
  given: Delegation[];
  received: Delegation[];
  subjectOptions: Array<{ value: string; label: string }>;
}
interface DelegationDraft {
  delegate?: string;
  startsOn?: string;
  endsOn?: string;
  reason?: string;
  matches: Person[];
}

type Box = 'inbox' | 'requested' | 'all';
type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'approval_list'; page: Page<Approval>; query: { box: Box } & Record<string, unknown> }
  | { kind: 'approval'; approval: Approval }
  | { kind: 'delegations'; mine: MyDelegations; draft: DelegationDraft | null };

const TONE: Record<Status, Tone> = { pending: 'info', approved: 'ok', rejected: 'bad', withdrawn: 'neutral' };
const stepLabel = (status: StepStatus): string => {
  switch (status) {
    case 'waiting':
      return tx('status')`대기`;
    case 'pending':
      return tx('status')`결재중`;
    case 'approved':
      return tx('status')`승인`;
    case 'rejected':
      return tx('status')`반려`;
    case 'cancelled':
      return tx('status')`취소`;
  }
};
const STEP_TONE: Record<StepStatus, Tone> = {
  waiting: 'neutral',
  pending: 'info',
  approved: 'ok',
  rejected: 'bad',
  cancelled: 'neutral',
};
/** The two boxes of approval_list; picking both (or neither) is box "all". */
const BOXES: Array<[Exclude<Box, 'all'>, string]> = [
  ['inbox', msg('결재할 문서')],
  ['requested', msg('내가 올린 문서')],
];

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;

function ApprovalsApp() {
  const view = useSrmView<ViewData>('approvals');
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
      {data.kind === 'approval_list' ? (
        <ListView data={data} view={view} />
      ) : data.kind === 'delegations' ? (
        <DelegationsView data={data} view={view} />
      ) : (
        <DocView a={data.approval} view={view} />
      )}
    </main>
  );
}

type View = ReturnType<typeof useSrmView<ViewData>>;

/** Switch between the approval box and the delegations. */
function BoxNav({
  active,
  busy,
  go,
}: {
  active: 'approval_list' | 'approval_delegation_list';
  busy: boolean;
  go: (tool: string, args: Record<string, unknown>) => unknown;
}) {
  return (
    <Tabs
      value={active}
      activationMode="manual"
      onValueChange={(tool) => void go(tool, tool === 'approval_list' ? { box: 'inbox' } : {})}
    >
      <TabsList aria-label={t`결재 화면`}>
        <TabsTrigger value="approval_list" disabled={busy}>
          {t`결재함`}
        </TabsTrigger>
        <TabsTrigger value="approval_delegation_list" disabled={busy}>
          {t`결재 위임`}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

function ListView({ data, view }: { data: Extract<ViewData, { kind: 'approval_list' }>; view: View }) {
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
  const { page, query } = data;
  rememberList('approval_list', { ...query, page: page.page });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`결재함`}</h1>
          <p className="subtitle">{t`문서를 눌러 내용과 결재선을 확인하고 승인·반려합니다.`}</p>
        </div>
        <BoxNav active="approval_list" busy={busy} go={go} />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`결재함`}
          options={BOXES.map(([value, label]) => ({ value, label: tr(label) }))}
          selected={query.box === 'all' ? [] : [query.box]}
          disabled={busy}
          onChange={(values) => {
            const { box: _b, page: _p, ...rest } = query;
            void go('approval_list', { ...rest, box: values.length === 1 ? values[0] : 'all', page: 1 });
          }}
        />
        <MultiSelect
          label={t`상태`}
          options={APPROVAL_STATUSES.map((v) => ({ value: v, label: APPROVAL_STATUS_LABELS[v] }))}
          selected={(query.status as string[] | undefined) ?? []}
          disabled={busy}
          onChange={(values) => {
            const { status: _s, page: _p, ...rest } = query;
            void go('approval_list', { ...rest, ...(values.length ? { status: values } : {}), page: 1 });
          }}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{query.box === 'inbox' ? t`결재할 문서가 없습니다.` : t`결재 문서가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`문서`}</TableHead>
              <TableHead>{t`제목`}</TableHead>
              <TableHead className="num">{t`금액`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`요청`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((a) => (
              <TableRow
                key={a.id}
                className="clickable"
                onClick={() => void go('approval_get', { requestId: a.id })}
              >
                <TableCell className="mono">{a.code}</TableCell>
                <TableCell>
                  <strong>{a.title}</strong>
                  <div className="muted text-xs">
                    {a.subjectLabel} · {a.steps.map((s) => s.label).join(' → ')}
                  </div>
                </TableCell>
                <TableCell className="num">
                  {money(a.amount)} {a.currency ?? ''}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge tone={TONE[a.status]}>{a.statusLabel}</Badge>
                    {a.canDecide && (
                      <Badge tone="warn">{a.actingFor ? t`대결 · ${a.actingFor}` : t`내 차례`}</Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="muted">
                  {a.requestedBy ?? '-'} · {when(a.createdAt)}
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
        onPage={(p) => void go('approval_list', { ...query, page: p })}
      />
    </>
  );
}

interface AwardLine {
  lineNo: number;
  item: string;
  supplier: string;
  qty: number;
  uom: string;
  unitPrice: number;
  amount: number;
  rank: number | null;
  lowestUnitPrice: number | null;
  targetPrice: number | null;
  /** Older snapshots (before the price master) carry lastAwardPrice instead. */
  currentPrice?: number | null;
  lastAwardPrice?: number | null;
  shouldCost?: number | null;
}

/** Renders the snapshot taken when the request was submitted (what the approver signs off). */
function Snapshot({ a }: { a: Approval }) {
  const s = a.snapshot as {
    lines?: AwardLine[];
    rounds?: number[];
    invitedSuppliers?: number;
    quotedSuppliers?: number;
    unawardedLines?: number[];
    notLowestLines?: number;
  };
  if (a.subjectType === 'auction_award') return <AuctionSnapshot a={a} />;
  if (a.subjectType === 'contract') return <ContractSnapshot a={a} />;
  if (a.subjectType === 'evaluation') return <EvaluationSnapshot a={a} />;
  if (a.subjectType === 'purchase_order') return <PurchaseOrderSnapshot a={a} />;
  if (a.subjectType !== 'rfx_award' || !s.lines) {
    return <pre className="m-0 text-xs whitespace-pre-wrap">{JSON.stringify(a.snapshot, null, 2)}</pre>;
  }
  return (
    <>
      <div className="row">
        <span className="muted">
          {t`초대 ${s.invitedSuppliers ?? '-'}곳 · 견적 ${s.quotedSuppliers ?? '-'}곳 · ${s.rounds?.join(', ')}차 개찰`}
        </span>
        {(s.notLowestLines ?? 0) > 0 && (
          <Badge tone="warn">{t`최저가 아닌 낙찰 ${s.notLowestLines}건`}</Badge>
        )}
        {(s.unawardedLines?.length ?? 0) > 0 && (
          <Badge tone="neutral">{t`미낙찰 라인 ${s.unawardedLines!.join(', ')}`}</Badge>
        )}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`라인`}</TableHead>
            <TableHead>{t`품목`}</TableHead>
            <TableHead>{t`협력사`}</TableHead>
            <TableHead className="num">{t`수량`}</TableHead>
            <TableHead className="num">{t`단가`}</TableHead>
            <TableHead className="num">{t`금액`}</TableHead>
            <TableHead className="num">{t`순위`}</TableHead>
            <TableHead className="num">{t`최저 / 목표 / 현재 단가`}</TableHead>
            <TableHead className="num">{t`적정 원가`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {s.lines.map((l) => (
            <TableRow key={`${l.lineNo}-${l.supplier}`}>
              <TableCell className="mono">{l.lineNo}</TableCell>
              <TableCell>{l.item}</TableCell>
              <TableCell>
                <strong>{l.supplier}</strong>
              </TableCell>
              <TableCell className="num">
                {fmtQty(l.qty)} {l.uom}
              </TableCell>
              <TableCell className="num">{money(l.unitPrice)}</TableCell>
              <TableCell className="num">{money(l.amount)}</TableCell>
              <TableCell className="num">
                {l.rank === 1 ? <Badge tone="ok">{t`최저`}</Badge> : l.rank ? `#${l.rank}` : '-'}
              </TableCell>
              <TableCell className="num muted">
                {money(l.lowestUnitPrice)} / {money(l.targetPrice)} /{' '}
                {money(l.currentPrice ?? l.lastAwardPrice)}
              </TableCell>
              <TableCell className="num muted">{money(l.shouldCost)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

interface EvaluationLine {
  supplier: string;
  total: number | null;
  grade: string | null;
  previousGrade: string | null;
}

/** Supplier evaluation results: grade distribution, extremes, downgrades and CAR targets. */
function EvaluationSnapshot({ a }: { a: Approval }) {
  const s = a.snapshot as {
    cycleCode: string;
    name: string;
    template: string;
    period: string;
    supplierCount: number;
    average: number | null;
    gradeCounts: Array<{ grade: string; label: string; count: number }>;
    top: EvaluationLine[];
    bottom: EvaluationLine[];
    downgraded: EvaluationLine[];
    carTargets: EvaluationLine[];
    adjustments: number;
  };
  const score = (v: number | null) =>
    v === null ? '-' : v.toLocaleString(intlLocale(), { maximumFractionDigits: 1 });
  const lines = (title: string, rows: EvaluationLine[]) =>
    rows.length > 0 && (
      <Section title={t`${title} ${rows.length}곳`}>
        <ul className="list">
          {rows.map((l) => (
            <li key={l.supplier}>
              <strong>{l.supplier}</strong>
              <span className="muted">{t`${score(l.total)}점`}</span>
              <Badge tone="neutral">
                {l.previousGrade && l.previousGrade !== l.grade ? `${l.previousGrade} → ` : ''}
                {l.grade ?? '-'}
              </Badge>
            </li>
          ))}
        </ul>
      </Section>
    );
  return (
    <>
      <div className="grid">
        <Field label={t`평가`}>
          {s.cycleCode} {s.name}
        </Field>
        <Field label={t`기간`}>{s.period}</Field>
        <Field label={t`평가표`}>{s.template}</Field>
        <Field label={t`대상`}>{t`협력사 ${s.supplierCount}곳 · 평균 ${score(s.average)}점`}</Field>
      </div>
      <div className="row my-2">
        {s.gradeCounts.map((g) => (
          <Badge key={g.grade} tone={g.count ? 'info' : 'neutral'}>
            {t`${g.grade} ${g.label} ${g.count}곳`}
          </Badge>
        ))}
      </div>
      {s.adjustments > 0 && (
        <Notice tone="info">{t`검토 단계에서 점수를 조정한 항목이 ${s.adjustments}건 있습니다.`}</Notice>
      )}
      {lines(s.bottom.length ? t`상위` : t`순위`, s.top)}
      {lines(t`하위`, s.bottom)}
      {lines(t`등급 하락`, s.downgraded)}
      {s.carTargets.length > 0 ? (
        lines(t`확정 시 시정조치(CAR) 초안 대상`, s.carTargets)
      ) : (
        <Notice tone="success">{t`시정조치 대상 등급을 받은 협력사가 없습니다.`}</Notice>
      )}
    </>
  );
}

/** Reverse-auction award: final ranking and the winner's unit prices. */
function ContractSnapshot({ a }: { a: Approval }) {
  const s = a.snapshot as {
    contractCode: string;
    kind: string;
    relation: string;
    previousCode: string | null;
    supplier: string;
    versionNo: number;
    sha256: string;
    period: string;
    autoRenew: boolean;
    renewalMonths: number | null;
    noticeDays: number;
    amount: number | null;
    currency: string;
    paymentTerms: string | null;
    deliveryTerms: string | null;
    template: string | null;
    clauseCount: number;
    deviations: Array<{ no: number; title: string; text: string; custom: boolean }>;
    changesSinceSent: {
      fromVersion: number;
      added: number;
      removed: number;
      changed: number;
      moved: number;
      header: string[];
    } | null;
    supplierComments: number;
  };
  return (
    <>
      <div className="grid">
        <Field label={t`협력사`}>{s.supplier}</Field>
        <Field label={t`유형`}>
          {s.kind} · {s.relation}
          {s.previousCode ? ` (${s.previousCode})` : ''}
        </Field>
        <Field label={t`기간`}>
          {s.period}
          {s.autoRenew ? t` · ${s.renewalMonths}개월 자동 갱신 (통지 ${s.noticeDays}일 전)` : ''}
        </Field>
        <Field label={t`계약 금액`}>{s.amount !== null ? `${money(s.amount)} ${s.currency}` : t`없음`}</Field>
        <Field label={t`지급 조건`}>{s.paymentTerms}</Field>
        <Field label={t`납품 조건`}>{s.deliveryTerms}</Field>
        <Field label={t`본문`}>
          {t`${s.contractCode} v${s.versionNo} · 조항 ${s.clauseCount}개 · ${s.template ?? t`직접 구성`}`}
        </Field>
        <Field label={t`본문 해시`}>
          <span className="mono" title={s.sha256}>
            {s.sha256.slice(0, 16)}…
          </span>
        </Field>
      </div>
      {s.changesSinceSent && (
        <Notice tone="info">
          {t`협력사 의견 ${s.supplierComments}건을 받아 v${s.changesSinceSent.fromVersion}에서 고쳤습니다: 추가 ${s.changesSinceSent.added} · 삭제 ${s.changesSinceSent.removed} · 변경 ${s.changesSinceSent.changed}`}
          {s.changesSinceSent.header.length ? t` · 조건 ${s.changesSinceSent.header.join(', ')}` : ''}
        </Notice>
      )}
      {s.deviations.length === 0 ? (
        <Notice tone="success">{t`모든 조항이 표준 조항 그대로입니다.`}</Notice>
      ) : (
        <Section title={t`표준과 다른 조항 ${s.deviations.length}개`}>
          <ul className="list">
            {s.deviations.map((d) => (
              <li key={d.no}>
                <strong>{t`제${d.no}조 ${d.title}`}</strong>
                <Badge tone="warn">{d.custom ? t`직접 작성` : t`수정됨`}</Badge>
                <div className="clause-text basis-full">{d.text}</div>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/** Purchase order: terms and each line against the price master and the award. */
function PurchaseOrderSnapshot({ a }: { a: Approval }) {
  const s = a.snapshot as {
    poCode: string;
    supplier: string;
    source: string;
    currency: string;
    total: number;
    paymentTerms: string | null;
    deliveryTerms: string | null;
    aboveMaster: number;
    withoutMaster: number;
    lines: Array<{
      lineNo: number;
      item: string;
      qty: number;
      uom: string;
      unitPrice: number;
      amount: number;
      needDate: string;
      masterPrice: number | null;
      diffPct: number | null;
      awardPrice: number | null;
    }>;
  };
  return (
    <>
      <div className="row">
        <span className="muted">
          {s.poCode} · {s.supplier} · {s.source} · {money(s.total)} {s.currency}
          {s.paymentTerms ? t` · 결제 ${s.paymentTerms}` : ''}
          {s.deliveryTerms ? t` · 인도 ${s.deliveryTerms}` : ''}
        </span>
        {s.aboveMaster > 0 && <Badge tone="warn">{t`단가 마스터 초과 ${s.aboveMaster}건`}</Badge>}
        {s.withoutMaster > 0 && <Badge tone="neutral">{t`마스터 단가 없음 ${s.withoutMaster}건`}</Badge>}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`라인`}</TableHead>
            <TableHead>{t`품목`}</TableHead>
            <TableHead className="num">{t`수량`}</TableHead>
            <TableHead className="num">{t`단가`}</TableHead>
            <TableHead className="num">{t`금액`}</TableHead>
            <TableHead>{t`납기`}</TableHead>
            <TableHead className="num">{t`마스터 / 낙찰 단가`}</TableHead>
            <TableHead className="num">{t`차이`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {s.lines.map((l) => (
            <TableRow key={l.lineNo}>
              <TableCell className="mono">{l.lineNo}</TableCell>
              <TableCell>{l.item}</TableCell>
              <TableCell className="num">
                {fmtQty(l.qty)} {l.uom}
              </TableCell>
              <TableCell className="num">{money(l.unitPrice)}</TableCell>
              <TableCell className="num">{money(l.amount)}</TableCell>
              <TableCell>{l.needDate}</TableCell>
              <TableCell className="num muted">
                {money(l.masterPrice)} / {money(l.awardPrice)}
              </TableCell>
              <TableCell className={`num${l.diffPct !== null && l.diffPct > 0 ? ' warn-text' : ''}`}>
                {l.diffPct === null ? '-' : `${l.diffPct > 0 ? '+' : ''}${l.diffPct}%`}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

function AuctionSnapshot({ a }: { a: Approval }) {
  const s = a.snapshot as {
    currency: string;
    winner: string;
    winnerRank: number | null;
    total: number;
    ceilingTotal: number | null;
    baselineTotal: number | null;
    savingVsBaselinePct: number | null;
    extensions: number;
    ranking: Array<{ rank: number; supplier: string; total: number; bids: number }>;
    lines: Array<{
      lineNo: number;
      item: string;
      qty: number;
      uom: string;
      unitPrice: number;
      amount: number;
      targetPrice: number | null;
    }>;
  };
  return (
    <>
      <div className="row">
        <span className="muted">
          {t`낙찰 ${s.winner} ${money(s.total)} ${s.currency} · 시작가 ${money(s.ceilingTotal)} · 기준 ${money(s.baselineTotal)}${s.savingVsBaselinePct !== null ? t` (절감 ${s.savingVsBaselinePct}%)` : ''} · 연장 ${s.extensions}회`}
        </span>
        {s.winnerRank !== 1 && <Badge tone="warn">{t`1위가 아닌 낙찰`}</Badge>}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="num">{t`순위`}</TableHead>
            <TableHead>{t`협력사`}</TableHead>
            <TableHead className="num">{t`최종 합계`}</TableHead>
            <TableHead className="num">{t`입찰 횟수`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {s.ranking.map((r) => (
            <TableRow key={r.supplier}>
              <TableCell className="num">{r.rank}</TableCell>
              <TableCell>{r.supplier === s.winner ? <strong>{r.supplier}</strong> : r.supplier}</TableCell>
              <TableCell className="num">{money(r.total)}</TableCell>
              <TableCell className="num">{r.bids}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`라인`}</TableHead>
            <TableHead>{t`품목`}</TableHead>
            <TableHead className="num">{t`수량`}</TableHead>
            <TableHead className="num">{t`단가`}</TableHead>
            <TableHead className="num">{t`금액`}</TableHead>
            <TableHead className="num">{t`목표 단가`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {s.lines.map((l) => (
            <TableRow key={l.lineNo}>
              <TableCell className="mono">{l.lineNo}</TableCell>
              <TableCell>{l.item}</TableCell>
              <TableCell className="num">
                {fmtQty(l.qty)} {l.uom}
              </TableCell>
              <TableCell className="num">{money(l.unitPrice)}</TableCell>
              <TableCell className="num">{money(l.amount)}</TableCell>
              <TableCell className="num muted">{money(l.targetPrice)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

/** The chat request that opens an approval's subject record in its own view, if its code is known. */
function subjectRequest(a: Approval): { code: string; request: string } | null {
  const s = a.snapshot as Record<string, unknown>;
  const pick = (key: string) => (typeof s[key] === 'string' ? (s[key] as string) : null);
  const code =
    a.subjectType === 'rfx_award'
      ? pick('rfxCode')
      : a.subjectType === 'auction_award'
        ? pick('auctionCode')
        : a.subjectType === 'contract'
          ? pick('contractCode')
          : a.subjectType === 'purchase_order'
            ? pick('poCode')
            : a.subjectType === 'evaluation'
              ? pick('cycleCode')
              : null;
  if (!code) return null;
  const request =
    a.subjectType === 'rfx_award'
      ? t`RFx ${code} 보여줘`
      : a.subjectType === 'auction_award'
        ? t`역경매 ${code} 보여줘`
        : a.subjectType === 'contract'
          ? t`계약 ${code} 보여줘`
          : a.subjectType === 'purchase_order'
            ? t`발주 ${code} 보여줘`
            : t`평가 ${code} 보여줘`;
  return { code, request };
}

function DocView({ a, view }: { a: Approval; view: View }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<'none' | 'approve' | 'reject' | 'withdraw'>('none');
  const [comment, setComment] = useState('');

  async function act(tool: string, args: Record<string, unknown>, done: string, tell: string) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
      setNotice(done);
      setMode('none');
      setComment('');
      if (tell) await view.informModel(tell);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const decide = (decision: 'approve' | 'reject') =>
    act(
      'approval_decide',
      { requestId: a.id, decision, ...(comment.trim() ? { comment: comment.trim() } : {}) },
      decision === 'approve' ? t`승인했습니다.` : t`반려했습니다.`,
      (decision === 'approve'
        ? t`사용자가 결재 ${a.code}(${a.title})를 승인했습니다.`
        : t`사용자가 결재 ${a.code}(${a.title})를 반려했습니다.`) +
        (comment.trim() ? t` 의견: ${comment.trim()}` : ''),
    );
  const subject = subjectRequest(a);

  return (
    <>
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{a.title}</h1>
            <Badge tone={TONE[a.status]}>{a.statusLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {t`${a.code} · ${a.subjectLabel} · 요청 ${a.requestedBy ?? '-'} · ${when(a.createdAt)}`}
          </p>
        </div>
        <div className="row">
          {a.canDecide && (
            <>
              <Button size="sm" disabled={busy} onClick={() => setMode('approve')}>
                {tx('verb')`승인`}
              </Button>
              <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('reject')}>
                {tx('verb')`반려`}
              </Button>
            </>
          )}
          {a.canWithdraw && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setMode('withdraw')}>
              {tx('verb')`회수`}
            </Button>
          )}
          {subject && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void openInOwnView(view, subject.request)}
            >
              {t`${subject.code} 보기`}
            </Button>
          )}
          <BackToList
            go={(tool, args) => act(tool, args, '', '')}
            busy={busy}
            tool="approval_list"
            args={{ box: 'inbox' }}
          />
        </div>
      </div>

      {a.actingFor && mode === 'none' && (
        <Notice tone="info">{t`${a.actingFor}님의 위임으로 대신 결재(대결)할 수 있는 문서입니다.`}</Notice>
      )}
      {(mode === 'approve' || mode === 'reject') && (
        <form
          className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
          onSubmit={(e) => {
            e.preventDefault();
            void decide(mode);
          }}
        >
          <strong>
            {mode === 'approve'
              ? t`${a.steps.find((s) => s.stepNo === a.currentStep)?.label} 단계 승인`
              : t`${a.steps.find((s) => s.stepNo === a.currentStep)?.label} 단계 반려`}
          </strong>
          {a.actingFor && (
            <Notice tone="info">
              {t`${a.actingFor}님 대신 결재합니다(대결). 결재선에 함께 기록되고 ${a.actingFor}님에게 알려집니다.`}
            </Notice>
          )}
          <span className="muted">
            {mode === 'approve'
              ? a.currentStep < a.steps.length
                ? t`승인하면 다음 결재자에게 넘어갑니다.`
                : t`최종 승인입니다. 승인하면 낙찰이 확정되고 협력사에게 결과가 통보됩니다.`
              : t`반려하면 요청자에게 돌아가고 남은 결재 단계는 취소됩니다.`}
          </span>
          <Textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={mode === 'reject' ? t`반려 사유 (필수)` : t`의견 (선택)`}
            required={mode === 'reject'}
          />
          <div className="row">
            <Button
              variant={mode === 'approve' ? 'default' : 'destructive'}
              size="sm"
              type="submit"
              disabled={busy || (mode === 'reject' && !comment.trim())}
            >
              {mode === 'approve' ? t`승인 확정` : t`반려 확정`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {t`닫기`}
            </Button>
          </div>
        </form>
      )}
      {mode === 'withdraw' && (
        <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
          <strong>{t`결재를 회수합니다.`}</strong>
          <span className="muted">{t`회수하면 진행중인 결재가 취소되고 RFx는 개찰 완료 상태로 돌아갑니다.`}</span>
          <div className="row">
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() =>
                act(
                  'approval_withdraw',
                  { requestId: a.id },
                  t`회수했습니다.`,
                  t`사용자가 결재 ${a.code}를 회수했습니다.`,
                )
              }
            >
              {t`회수 확정`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {t`닫기`}
            </Button>
          </div>
        </div>
      )}

      <div className="grid">
        <Field label={t`금액`}>
          {a.amount !== null ? `${money(a.amount)} ${a.currency ?? ''}` : t`없음 (가장 엄격한 결재선 적용)`}
        </Field>
        <Field label={t`상신 사유`}>{a.reason}</Field>
        {a.decidedAt && <Field label={t`완료`}>{when(a.decidedAt)}</Field>}
      </div>

      <Section title={t`결재선`}>
        <div className="steps">
          {a.steps.map((s) => (
            <div key={s.stepNo} className={`step${s.status === 'pending' ? ' current' : ''}`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <strong>
                  {s.stepNo}. {s.label}
                </strong>
                <Badge tone={STEP_TONE[s.status]}>{stepLabel(s.status)}</Badge>
              </div>
              {s.decidedBy && (
                <div className="muted text-xs">
                  {s.decidedBy}
                  {s.onBehalfOf ? t` (${s.onBehalfOf} 대결)` : ''} · {when(s.decidedAt)}
                </div>
              )}
              {s.comment && <div className="text-xs">“{s.comment}”</div>}
            </div>
          ))}
        </div>
      </Section>

      <Section title={t`결재 내용 (상신 시점 기준)`}>
        <Snapshot a={a} />
      </Section>
    </>
  );
}

const DSTATUS_TONE: Record<DelegationStatus, Tone> = {
  scheduled: 'info',
  active: 'ok',
  ended: 'neutral',
  revoked: 'neutral',
};
const period = (d: { startsOn: string; endsOn: string }) =>
  d.startsOn === d.endsOn ? d.startsOn : `${d.startsOn} ~ ${d.endsOn}`;
const plusDays = (day: string, n: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};

/** Delegations given and received, and the form to register one (대결). */
function DelegationsView({ data, view }: { data: Extract<ViewData, { kind: 'delegations' }>; view: View }) {
  const { mine, draft } = data;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  async function run(tool: string, args: Record<string, unknown>, done: string, tell: string) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
      setNotice(done || null);
      setRevoking(null);
      if (tell) await view.informModel(tell);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const table = (rows: Delegation[], side: 'given' | 'received') => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{side === 'given' ? t`대결자` : t`위임자`}</TableHead>
          <TableHead>{t`기간`}</TableHead>
          <TableHead>{t`범위`}</TableHead>
          <TableHead>{t`상태`}</TableHead>
          <TableHead className="num">{t`대결`}</TableHead>
          <TableHead>{t`사유`}</TableHead>
          <TableHead aria-label={t`작업`} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((d) => {
          const other = side === 'given' ? d.delegate : d.delegator;
          const pair = `${d.delegator.name} → ${d.delegate.name}, ${period(d)}`;
          const revoke =
            d.status === 'scheduled'
              ? {
                  verb: tx('verb')`취소`,
                  confirm: t`취소 확정`,
                  done: t`위임을 취소했습니다.`,
                  tell: t`사용자가 결재 위임(${pair})을 취소했습니다.`,
                }
              : side === 'given'
                ? {
                    verb: tx('verb')`종료`,
                    confirm: t`종료 확정`,
                    done: t`위임을 종료했습니다.`,
                    tell: t`사용자가 결재 위임(${pair})을 종료했습니다.`,
                  }
                : {
                    verb: tx('verb')`반납`,
                    confirm: t`반납 확정`,
                    done: t`위임을 반납했습니다.`,
                    tell: t`사용자가 결재 위임(${pair})을 반납했습니다.`,
                  };
          return (
            <TableRow key={d.id}>
              <TableCell>
                <strong>{other.name}</strong>
                <div className="muted text-xs">{other.department ?? other.email}</div>
              </TableCell>
              <TableCell className="mono">
                {period(d)} <span className="muted">{t`(${d.days}일)`}</span>
              </TableCell>
              <TableCell>{d.scopeLabel}</TableCell>
              <TableCell>
                <Badge tone={DSTATUS_TONE[d.status]}>{d.statusLabel}</Badge>
                {d.createdBy && d.createdBy !== d.delegator.name && (
                  <div className="muted text-xs">{t`등록 ${d.createdBy}`}</div>
                )}
              </TableCell>
              <TableCell className="num">{t`${d.decided}건`}</TableCell>
              <TableCell className="muted">{d.reason}</TableCell>
              <TableCell>
                {d.canRevoke &&
                  (revoking === d.id ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        variant="destructive"
                        size="xs"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            'approval_delegation_revoke',
                            { delegationId: d.id },
                            revoke.done,
                            revoke.tell,
                          )
                        }
                      >
                        {revoke.confirm}
                      </Button>
                      <Button variant="outline" size="xs" onClick={() => setRevoking(null)}>
                        {t`닫기`}
                      </Button>
                    </div>
                  ) : (
                    <Button variant="outline" size="xs" disabled={busy} onClick={() => setRevoking(d.id)}>
                      {revoke.verb}
                    </Button>
                  ))}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );

  return (
    <>
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="header">
        <div>
          <h1 className="title">{t`결재 위임`}</h1>
          <p className="subtitle">
            {t`휴가·출장 등으로 자리를 비울 때 결재를 다른 사람이 대신 처리(대결)하도록 맡깁니다. 위임 중에도 직접 결재할 수 있습니다.`}
          </p>
        </div>
        <BoxNav active="approval_delegation_list" busy={busy} go={(tool, args) => run(tool, args, '', '')} />
      </div>

      {mine.canDelegate ? (
        <DelegationForm
          key={draft ? JSON.stringify(draft) : 'new'}
          mine={mine}
          draft={draft}
          busy={busy}
          view={view}
          run={run}
        />
      ) : (
        <Notice tone="info">{t`결재 권한이 있는 사용자만 위임을 등록할 수 있습니다.`}</Notice>
      )}

      {mine.canDelegate && (
        <Section title={t`내가 위임한 결재`}>
          {mine.given.length ? table(mine.given, 'given') : <Empty>{t`위임한 결재가 없습니다.`}</Empty>}
        </Section>
      )}
      {(mine.received.length > 0 || !mine.canDelegate) && (
        <Section title={t`내가 대신 결재하는 위임`}>
          {mine.received.length ? (
            table(mine.received, 'received')
          ) : (
            <Empty>{t`받은 위임이 없습니다.`}</Empty>
          )}
        </Section>
      )}
      <p className="muted m-0 text-xs">
        {t`대결자는 위임자가 올린 결재를 대신 처리할 수 없고, 한 사람(위임자 포함)은 한 문서에서 한 단계만 결재합니다. 종료·취소된 위임은 ${30}일 동안 표시됩니다.`}
      </p>
    </>
  );
}

function DelegationForm({
  mine,
  draft,
  busy,
  view,
  run,
}: {
  mine: MyDelegations;
  draft: DelegationDraft | null;
  busy: boolean;
  view: View;
  run: (tool: string, args: Record<string, unknown>, done: string, tell: string) => Promise<void>;
}) {
  const [q, setQ] = useState(draft?.delegate ?? '');
  const [people, setPeople] = useState<Person[]>(draft?.matches ?? []);
  const [searched, setSearched] = useState(!!draft?.delegate);
  const [delegate, setDelegate] = useState<Person | null>(
    draft?.matches.length === 1 ? draft.matches[0]! : null,
  );
  const [startsOn, setStartsOn] = useState(draft?.startsOn ?? mine.today);
  const [endsOn, setEndsOn] = useState(draft?.endsOn ?? draft?.startsOn ?? mine.today);
  const [types, setTypes] = useState<string[]>([]);
  const [reason, setReason] = useState(draft?.reason ?? '');
  const [searching, setSearching] = useState(false);

  async function search() {
    setSearching(true);
    try {
      const res = await view.call<{ people: Person[] }>('approval_delegation_candidates', { q: q.trim() });
      setPeople(res.people);
      setSearched(true);
      view.setError(null);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setSearching(false);
    }
  }
  const toggle = (type: string) =>
    setTypes((cur) => (cur.includes(type) ? cur.filter((x) => x !== type) : [...cur, type]));
  const maxEnd = plusDays(startsOn, mine.maxDays - 1);
  const valid =
    !!delegate &&
    startsOn >= mine.today &&
    endsOn >= startsOn &&
    endsOn <= maxEnd &&
    reason.trim().length >= 2;
  const scope = types.length
    ? mine.subjectOptions
        .filter((o) => types.includes(o.value))
        .map((o) => o.label)
        .join(', ')
    : t`모든 결재`;

  return (
    <form
      className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || !delegate) return;
        void run(
          'approval_delegation_create',
          {
            delegateId: delegate.id,
            startsOn,
            endsOn,
            reason: reason.trim(),
            ...(types.length ? { subjectTypes: types } : {}),
          },
          t`${delegate.name}님에게 결재를 위임했습니다.`,
          t`사용자가 ${delegate.name}님에게 결재를 위임했습니다 (${period({ startsOn, endsOn })}, ${scope}, 사유: ${reason.trim()}).`,
        );
      }}
    >
      <strong>{t`새 위임`}</strong>
      {draft && <span className="muted">{t`대화 내용으로 채운 양식입니다. 확인하고 등록하세요.`}</span>}
      <div className="row">
        <Input
          className="h-8"
          aria-label={t`대결자 검색`}
          placeholder={t`대결자 이름·이메일·부서`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void search();
            }
          }}
        />
        <Button variant="outline" size="sm" disabled={searching} onClick={() => void search()}>
          {t`찾기`}
        </Button>
        {delegate && (
          <span className="flex flex-wrap items-center gap-1.5">
            <span>
              {t`대결자:`} <strong>{delegate.name}</strong>{' '}
              <span className="muted">{delegate.department ?? delegate.email}</span>
            </span>
            <Button variant="ghost" size="xs" onClick={() => setDelegate(null)}>
              {t`바꾸기`}
            </Button>
          </span>
        )}
      </div>
      {searched && !delegate && (
        <div className="flex flex-wrap items-center gap-2">
          {people.length ? (
            people.map((p) => (
              <Button key={p.id} variant="outline" size="sm" onClick={() => setDelegate(p)}>
                {p.name} <span className="text-muted-foreground font-normal">{p.department ?? p.email}</span>
              </Button>
            ))
          ) : (
            <span className="muted">
              {t`찾는 사람이 없습니다. 결재 화면을 쓸 수 있는 사내 사용자만 대결자가 됩니다.`}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Label className="font-normal">
          {t`시작`}
          <Input
            className="h-8"
            type="date"
            min={mine.today}
            value={startsOn}
            onChange={(e) => {
              setStartsOn(e.target.value);
              if (endsOn < e.target.value) setEndsOn(e.target.value);
            }}
          />
        </Label>
        <Label className="font-normal">
          {tx('verb')`종료`}
          <Input
            className="h-8"
            type="date"
            min={startsOn}
            max={maxEnd}
            value={endsOn}
            onChange={(e) => setEndsOn(e.target.value)}
          />
        </Label>
        <span className="muted">{t`최대 ${mine.maxDays}일 · 한국 시간 기준, 종료일 포함`}</span>
      </div>
      <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0" aria-label={t`범위`}>
        <Button
          variant={types.length ? 'outline' : 'secondary'}
          size="sm"
          aria-pressed={!types.length}
          onClick={() => setTypes([])}
        >
          {t`모든 결재`}
        </Button>
        {mine.subjectOptions.map((o) => (
          <Button
            key={o.value}
            variant={types.includes(o.value) ? 'secondary' : 'outline'}
            size="sm"
            aria-pressed={types.includes(o.value)}
            onClick={() => toggle(o.value)}
          >
            {o.label}
          </Button>
        ))}
      </fieldset>
      <Input
        className="h-8"
        aria-label={t`위임 사유`}
        placeholder={t`사유 (예: 연차 휴가, 해외 출장)`}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={500}
      />
      <div className="row">
        <Button size="sm" type="submit" disabled={busy || !valid}>
          {t`위임 등록`}
        </Button>
        <span className="muted">
          {delegate
            ? t`${delegate.name}님 · ${period({ startsOn, endsOn })} · ${scope}`
            : t`대결자를 고르세요.`}
        </span>
      </div>
    </form>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ApprovalsApp />
  </StrictMode>,
);
