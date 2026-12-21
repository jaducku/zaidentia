import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { APPROVAL_STATUS_LABELS, APPROVAL_STATUSES } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, openInOwnView, rememberList } from '../shared/nav.js';
import { Badge, Field, fmtQty, Loading, Pager } from '../shared/ui.js';
import '../shared/styles.css';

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
  if (!data) return error ? <div className="app notice error">{error}</div> : <Loading />;
  return (
    <main className="app">
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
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
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void go('approval_delegation_list', {})}
        >
          {t`결재 위임`}
        </button>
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
        <div className="empty">
          {query.box === 'inbox' ? t`결재할 문서가 없습니다.` : t`결재 문서가 없습니다.`}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`문서`}</th>
                <th>{t`제목`}</th>
                <th className="num">{t`금액`}</th>
                <th>{t`상태`}</th>
                <th>{t`요청`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((a) => (
                <tr
                  key={a.id}
                  className="clickable"
                  onClick={() => void go('approval_get', { requestId: a.id })}
                >
                  <td className="mono">{a.code}</td>
                  <td>
                    <strong>{a.title}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {a.subjectLabel} · {a.steps.map((s) => s.label).join(' → ')}
                    </div>
                  </td>
                  <td className="num">
                    {money(a.amount)} {a.currency ?? ''}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <Badge tone={TONE[a.status]}>{a.statusLabel}</Badge>
                      {a.canDecide && (
                        <Badge tone="warn">{a.actingFor ? t`대결 · ${a.actingFor}` : t`내 차례`}</Badge>
                      )}
                    </div>
                  </td>
                  <td className="muted">
                    {a.requestedBy ?? '-'} · {when(a.createdAt)}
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
    return <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{JSON.stringify(a.snapshot, null, 2)}</pre>;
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
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`라인`}</th>
              <th>{t`품목`}</th>
              <th>{t`협력사`}</th>
              <th className="num">{t`수량`}</th>
              <th className="num">{t`단가`}</th>
              <th className="num">{t`금액`}</th>
              <th className="num">{t`순위`}</th>
              <th className="num">{t`최저 / 목표 / 현재 단가`}</th>
              <th className="num">{t`적정 원가`}</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={`${l.lineNo}-${l.supplier}`}>
                <td className="mono">{l.lineNo}</td>
                <td>{l.item}</td>
                <td>
                  <strong>{l.supplier}</strong>
                </td>
                <td className="num">
                  {fmtQty(l.qty)} {l.uom}
                </td>
                <td className="num">{money(l.unitPrice)}</td>
                <td className="num">{money(l.amount)}</td>
                <td className="num">
                  {l.rank === 1 ? <Badge tone="ok">{t`최저`}</Badge> : l.rank ? `#${l.rank}` : '-'}
                </td>
                <td className="num muted">
                  {money(l.lowestUnitPrice)} / {money(l.targetPrice)} /{' '}
                  {money(l.currentPrice ?? l.lastAwardPrice)}
                </td>
                <td className="num muted">{money(l.shouldCost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
      <div className="section">
        <h3>{t`${title} ${rows.length}곳`}</h3>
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
      </div>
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
      <div className="row" style={{ margin: '8px 0' }}>
        {s.gradeCounts.map((g) => (
          <Badge key={g.grade} tone={g.count ? 'info' : 'neutral'}>
            {t`${g.grade} ${g.label} ${g.count}곳`}
          </Badge>
        ))}
      </div>
      {s.adjustments > 0 && (
        <div className="notice info">{t`검토 단계에서 점수를 조정한 항목이 ${s.adjustments}건 있습니다.`}</div>
      )}
      {lines(s.bottom.length ? t`상위` : t`순위`, s.top)}
      {lines(t`하위`, s.bottom)}
      {lines(t`등급 하락`, s.downgraded)}
      {s.carTargets.length > 0 ? (
        lines(t`확정 시 시정조치(CAR) 초안 대상`, s.carTargets)
      ) : (
        <div className="notice success">{t`시정조치 대상 등급을 받은 협력사가 없습니다.`}</div>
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
        <div className="notice info">
          {t`협력사 의견 ${s.supplierComments}건을 받아 v${s.changesSinceSent.fromVersion}에서 고쳤습니다: 추가 ${s.changesSinceSent.added} · 삭제 ${s.changesSinceSent.removed} · 변경 ${s.changesSinceSent.changed}`}
          {s.changesSinceSent.header.length ? t` · 조건 ${s.changesSinceSent.header.join(', ')}` : ''}
        </div>
      )}
      {s.deviations.length === 0 ? (
        <div className="notice success">{t`모든 조항이 표준 조항 그대로입니다.`}</div>
      ) : (
        <div className="section">
          <h3>{t`표준과 다른 조항 ${s.deviations.length}개`}</h3>
          <ul className="list">
            {s.deviations.map((d) => (
              <li key={d.no}>
                <strong>{t`제${d.no}조 ${d.title}`}</strong>
                <Badge tone="warn">{d.custom ? t`직접 작성` : t`수정됨`}</Badge>
                <div className="clause-text" style={{ flexBasis: '100%' }}>
                  {d.text}
                </div>
              </li>
            ))}
          </ul>
        </div>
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
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`라인`}</th>
              <th>{t`품목`}</th>
              <th className="num">{t`수량`}</th>
              <th className="num">{t`단가`}</th>
              <th className="num">{t`금액`}</th>
              <th>{t`납기`}</th>
              <th className="num">{t`마스터 / 낙찰 단가`}</th>
              <th className="num">{t`차이`}</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={l.lineNo}>
                <td className="mono">{l.lineNo}</td>
                <td>{l.item}</td>
                <td className="num">
                  {fmtQty(l.qty)} {l.uom}
                </td>
                <td className="num">{money(l.unitPrice)}</td>
                <td className="num">{money(l.amount)}</td>
                <td>{l.needDate}</td>
                <td className="num muted">
                  {money(l.masterPrice)} / {money(l.awardPrice)}
                </td>
                <td className={`num${l.diffPct !== null && l.diffPct > 0 ? ' warn-text' : ''}`}>
                  {l.diffPct === null ? '-' : `${l.diffPct > 0 ? '+' : ''}${l.diffPct}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="num">{t`순위`}</th>
              <th>{t`협력사`}</th>
              <th className="num">{t`최종 합계`}</th>
              <th className="num">{t`입찰 횟수`}</th>
            </tr>
          </thead>
          <tbody>
            {s.ranking.map((r) => (
              <tr key={r.supplier}>
                <td className="num">{r.rank}</td>
                <td>{r.supplier === s.winner ? <strong>{r.supplier}</strong> : r.supplier}</td>
                <td className="num">{money(r.total)}</td>
                <td className="num">{r.bids}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`라인`}</th>
              <th>{t`품목`}</th>
              <th className="num">{t`수량`}</th>
              <th className="num">{t`단가`}</th>
              <th className="num">{t`금액`}</th>
              <th className="num">{t`목표 단가`}</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={l.lineNo}>
                <td className="mono">{l.lineNo}</td>
                <td>{l.item}</td>
                <td className="num">
                  {fmtQty(l.qty)} {l.uom}
                </td>
                <td className="num">{money(l.unitPrice)}</td>
                <td className="num">{money(l.amount)}</td>
                <td className="num muted">{money(l.targetPrice)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
      {notice && <div className="notice success">{notice}</div>}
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
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => setMode('approve')}
              >
                {tx('verb')`승인`}
              </button>
              <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('reject')}>
                {tx('verb')`반려`}
              </button>
            </>
          )}
          {a.canWithdraw && (
            <button type="button" className="btn" disabled={busy} onClick={() => setMode('withdraw')}>
              {tx('verb')`회수`}
            </button>
          )}
          {subject && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void openInOwnView(view, subject.request)}
            >
              {t`${subject.code} 보기`}
            </button>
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
        <div className="notice info">{t`${a.actingFor}님의 위임으로 대신 결재(대결)할 수 있는 문서입니다.`}</div>
      )}
      {(mode === 'approve' || mode === 'reject') && (
        <form
          className="confirm"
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
            <span className="notice info">
              {t`${a.actingFor}님 대신 결재합니다(대결). 결재선에 함께 기록되고 ${a.actingFor}님에게 알려집니다.`}
            </span>
          )}
          <span className="muted">
            {mode === 'approve'
              ? a.currentStep < a.steps.length
                ? t`승인하면 다음 결재자에게 넘어갑니다.`
                : t`최종 승인입니다. 승인하면 낙찰이 확정되고 협력사에게 결과가 통보됩니다.`
              : t`반려하면 요청자에게 돌아가고 남은 결재 단계는 취소됩니다.`}
          </span>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={mode === 'reject' ? t`반려 사유 (필수)` : t`의견 (선택)`}
            required={mode === 'reject'}
          />
          <div className="row">
            <button
              type="submit"
              className={`btn ${mode === 'approve' ? 'primary' : 'danger'}`}
              disabled={busy || (mode === 'reject' && !comment.trim())}
            >
              {mode === 'approve' ? t`승인 확정` : t`반려 확정`}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
          </div>
        </form>
      )}
      {mode === 'withdraw' && (
        <div className="confirm">
          <strong>{t`결재를 회수합니다.`}</strong>
          <span className="muted">{t`회수하면 진행중인 결재가 취소되고 RFx는 개찰 완료 상태로 돌아갑니다.`}</span>
          <div className="row">
            <button
              type="button"
              className="btn danger"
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
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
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

      <div className="section">
        <h3>{t`결재선`}</h3>
        <div className="steps">
          {a.steps.map((s) => (
            <div key={s.stepNo} className={`step${s.status === 'pending' ? ' current' : ''}`}>
              <div className="row" style={{ gap: 6 }}>
                <strong>
                  {s.stepNo}. {s.label}
                </strong>
                <Badge tone={STEP_TONE[s.status]}>{stepLabel(s.status)}</Badge>
              </div>
              {s.decidedBy && (
                <div className="muted" style={{ fontSize: 12 }}>
                  {s.decidedBy}
                  {s.onBehalfOf ? t` (${s.onBehalfOf} 대결)` : ''} · {when(s.decidedAt)}
                </div>
              )}
              {s.comment && <div style={{ fontSize: 12 }}>“{s.comment}”</div>}
            </div>
          ))}
        </div>
      </div>

      <div className="section">
        <h3>{t`결재 내용 (상신 시점 기준)`}</h3>
        <Snapshot a={a} />
      </div>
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
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{side === 'given' ? t`대결자` : t`위임자`}</th>
            <th>{t`기간`}</th>
            <th>{t`범위`}</th>
            <th>{t`상태`}</th>
            <th className="num">{t`대결`}</th>
            <th>{t`사유`}</th>
            <th aria-label={t`작업`} />
          </tr>
        </thead>
        <tbody>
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
              <tr key={d.id}>
                <td>
                  <strong>{other.name}</strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {other.department ?? other.email}
                  </div>
                </td>
                <td className="mono">
                  {period(d)} <span className="muted">{t`(${d.days}일)`}</span>
                </td>
                <td>{d.scopeLabel}</td>
                <td>
                  <Badge tone={DSTATUS_TONE[d.status]}>{d.statusLabel}</Badge>
                  {d.createdBy && d.createdBy !== d.delegator.name && (
                    <div className="muted" style={{ fontSize: 12 }}>
                      {t`등록 ${d.createdBy}`}
                    </div>
                  )}
                </td>
                <td className="num">{t`${d.decided}건`}</td>
                <td className="muted">{d.reason}</td>
                <td>
                  {d.canRevoke &&
                    (revoking === d.id ? (
                      <div className="row" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className="btn sm danger"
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
                        </button>
                        <button type="button" className="btn sm" onClick={() => setRevoking(null)}>
                          {t`닫기`}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={busy}
                        onClick={() => setRevoking(d.id)}
                      >
                        {revoke.verb}
                      </button>
                    ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      {notice && <div className="notice success">{notice}</div>}
      <div className="header">
        <div>
          <h1 className="title">{t`결재 위임`}</h1>
          <p className="subtitle">
            {t`휴가·출장 등으로 자리를 비울 때 결재를 다른 사람이 대신 처리(대결)하도록 맡깁니다. 위임 중에도 직접 결재할 수 있습니다.`}
          </p>
        </div>
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => void run('approval_list', { box: 'inbox' }, '', '')}
        >
          {t`결재함`}
        </button>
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
        <div className="notice info">{t`결재 권한이 있는 사용자만 위임을 등록할 수 있습니다.`}</div>
      )}

      {mine.canDelegate && (
        <div className="section">
          <h3>{t`내가 위임한 결재`}</h3>
          {mine.given.length ? (
            table(mine.given, 'given')
          ) : (
            <div className="empty">{t`위임한 결재가 없습니다.`}</div>
          )}
        </div>
      )}
      {(mine.received.length > 0 || !mine.canDelegate) && (
        <div className="section">
          <h3>{t`내가 대신 결재하는 위임`}</h3>
          {mine.received.length ? (
            table(mine.received, 'received')
          ) : (
            <div className="empty">{t`받은 위임이 없습니다.`}</div>
          )}
        </div>
      )}
      <p className="muted" style={{ fontSize: 12 }}>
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
      className="confirm"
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
        <input
          className="input"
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
        <button type="button" className="btn" disabled={searching} onClick={() => void search()}>
          {t`찾기`}
        </button>
        {delegate && (
          <span className="row" style={{ gap: 6 }}>
            <span>
              {t`대결자:`} <strong>{delegate.name}</strong>{' '}
              <span className="muted">{delegate.department ?? delegate.email}</span>
            </span>
            <button type="button" className="btn sm ghost" onClick={() => setDelegate(null)}>
              {t`바꾸기`}
            </button>
          </span>
        )}
      </div>
      {searched && !delegate && (
        <div className="chips">
          {people.length ? (
            people.map((p) => (
              <button key={p.id} type="button" className="chip" onClick={() => setDelegate(p)}>
                {p.name} <span className="muted">{p.department ?? p.email}</span>
              </button>
            ))
          ) : (
            <span className="muted">
              {t`찾는 사람이 없습니다. 결재 화면을 쓸 수 있는 사내 사용자만 대결자가 됩니다.`}
            </span>
          )}
        </div>
      )}
      <div className="row">
        <label className="row">
          {t`시작`}
          <input
            className="input"
            type="date"
            min={mine.today}
            value={startsOn}
            onChange={(e) => {
              setStartsOn(e.target.value);
              if (endsOn < e.target.value) setEndsOn(e.target.value);
            }}
          />
        </label>
        <label className="row">
          {tx('verb')`종료`}
          <input
            className="input"
            type="date"
            min={startsOn}
            max={maxEnd}
            value={endsOn}
            onChange={(e) => setEndsOn(e.target.value)}
          />
        </label>
        <span className="muted">{t`최대 ${mine.maxDays}일 · 한국 시간 기준, 종료일 포함`}</span>
      </div>
      <div className="chips">
        <button type="button" className="chip" aria-pressed={!types.length} onClick={() => setTypes([])}>
          {t`모든 결재`}
        </button>
        {mine.subjectOptions.map((o) => (
          <button
            key={o.value}
            type="button"
            className="chip"
            aria-pressed={types.includes(o.value)}
            onClick={() => toggle(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <input
        className="input"
        aria-label={t`위임 사유`}
        placeholder={t`사유 (예: 연차 휴가, 해외 출장)`}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={500}
      />
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy || !valid}>
          {t`위임 등록`}
        </button>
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
