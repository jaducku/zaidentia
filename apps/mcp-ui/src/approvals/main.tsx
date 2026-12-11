import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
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
    decidedAt: string | null;
    comment: string | null;
  }>;
  snapshot: Record<string, unknown>;
  canDecide: boolean;
  canWithdraw: boolean;
}

type Box = 'inbox' | 'requested' | 'all';
type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'approval_list'; page: Page<Approval>; query: { box: Box } & Record<string, unknown> }
  | { kind: 'approval'; approval: Approval };

const TONE: Record<Status, Tone> = { pending: 'info', approved: 'ok', rejected: 'bad', withdrawn: 'neutral' };
const STEP_LABEL: Record<StepStatus, string> = {
  waiting: '대기',
  pending: '결재중',
  approved: '승인',
  rejected: '반려',
  cancelled: '취소',
};
const STEP_TONE: Record<StepStatus, Tone> = {
  waiting: 'neutral',
  pending: 'info',
  approved: 'ok',
  rejected: 'bad',
  cancelled: 'neutral',
};
const BOXES: Array<[Box, string]> = [
  ['inbox', '결재할 문서'],
  ['requested', '내가 올린 문서'],
  ['all', '전체'],
];

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : '요청을 처리하지 못했습니다.';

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
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">결재함</h1>
          <p className="subtitle">문서를 눌러 내용과 결재선을 확인하고 승인·반려합니다.</p>
        </div>
      </div>
      <div className="chips">
        {BOXES.map(([box, label]) => (
          <button
            key={box}
            type="button"
            className="chip"
            aria-pressed={query.box === box}
            disabled={busy}
            onClick={() => void go('approval_list', { box })}
          >
            {label}
          </button>
        ))}
      </div>
      {page.items.length === 0 ? (
        <div className="empty">
          {query.box === 'inbox' ? '결재할 문서가 없습니다.' : '결재 문서가 없습니다.'}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>문서</th>
                <th>제목</th>
                <th className="num">금액</th>
                <th>상태</th>
                <th>요청</th>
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
                      {a.canDecide && <Badge tone="warn">내 차례</Badge>}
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
          초대 {s.invitedSuppliers ?? '-'}곳 · 견적 {s.quotedSuppliers ?? '-'}곳 · {s.rounds?.join(', ')}차
          개찰
        </span>
        {(s.notLowestLines ?? 0) > 0 && <Badge tone="warn">최저가 아닌 낙찰 {s.notLowestLines}건</Badge>}
        {(s.unawardedLines?.length ?? 0) > 0 && (
          <Badge tone="neutral">미낙찰 라인 {s.unawardedLines!.join(', ')}</Badge>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>라인</th>
              <th>품목</th>
              <th>협력사</th>
              <th className="num">수량</th>
              <th className="num">단가</th>
              <th className="num">금액</th>
              <th className="num">순위</th>
              <th className="num">최저 / 목표 / 현재 단가</th>
              <th className="num">적정 원가</th>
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
                  {l.rank === 1 ? <Badge tone="ok">최저</Badge> : l.rank ? `#${l.rank}` : '-'}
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
    v === null ? '-' : v.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  const lines = (title: string, rows: EvaluationLine[]) =>
    rows.length > 0 && (
      <div className="section">
        <h3>
          {title} {rows.length}곳
        </h3>
        <ul className="list">
          {rows.map((l) => (
            <li key={l.supplier}>
              <strong>{l.supplier}</strong>
              <span className="muted">{score(l.total)}점</span>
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
        <Field label="평가">
          {s.cycleCode} {s.name}
        </Field>
        <Field label="기간">{s.period}</Field>
        <Field label="평가표">{s.template}</Field>
        <Field label="대상">
          협력사 {s.supplierCount}곳 · 평균 {score(s.average)}점
        </Field>
      </div>
      <div className="row" style={{ margin: '8px 0' }}>
        {s.gradeCounts.map((g) => (
          <Badge key={g.grade} tone={g.count ? 'info' : 'neutral'}>
            {g.grade} {g.label} {g.count}곳
          </Badge>
        ))}
      </div>
      {s.adjustments > 0 && (
        <div className="notice info">검토 단계에서 점수를 조정한 항목이 {s.adjustments}건 있습니다.</div>
      )}
      {lines(s.bottom.length ? '상위' : '순위', s.top)}
      {lines('하위', s.bottom)}
      {lines('등급 하락', s.downgraded)}
      {s.carTargets.length > 0 ? (
        lines('확정 시 시정조치(CAR) 초안 대상', s.carTargets)
      ) : (
        <div className="notice success">시정조치 대상 등급을 받은 협력사가 없습니다.</div>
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
        <Field label="협력사">{s.supplier}</Field>
        <Field label="유형">
          {s.kind} · {s.relation}
          {s.previousCode ? ` (${s.previousCode})` : ''}
        </Field>
        <Field label="기간">
          {s.period}
          {s.autoRenew ? ` · ${s.renewalMonths}개월 자동 갱신 (통지 ${s.noticeDays}일 전)` : ''}
        </Field>
        <Field label="계약 금액">{s.amount !== null ? `${money(s.amount)} ${s.currency}` : '없음'}</Field>
        <Field label="지급 조건">{s.paymentTerms}</Field>
        <Field label="납품 조건">{s.deliveryTerms}</Field>
        <Field label="본문">
          {s.contractCode} v{s.versionNo} · 조항 {s.clauseCount}개 · {s.template ?? '직접 구성'}
        </Field>
        <Field label="본문 해시">
          <span className="mono" title={s.sha256}>
            {s.sha256.slice(0, 16)}…
          </span>
        </Field>
      </div>
      {s.changesSinceSent && (
        <div className="notice info">
          협력사 의견 {s.supplierComments}건을 받아 v{s.changesSinceSent.fromVersion}에서 고쳤습니다: 추가{' '}
          {s.changesSinceSent.added} · 삭제 {s.changesSinceSent.removed} · 변경 {s.changesSinceSent.changed}
          {s.changesSinceSent.header.length ? ` · 조건 ${s.changesSinceSent.header.join(', ')}` : ''}
        </div>
      )}
      {s.deviations.length === 0 ? (
        <div className="notice success">모든 조항이 표준 조항 그대로입니다.</div>
      ) : (
        <div className="section">
          <h3>표준과 다른 조항 {s.deviations.length}개</h3>
          <ul className="list">
            {s.deviations.map((d) => (
              <li key={d.no}>
                <strong>
                  제{d.no}조 {d.title}
                </strong>
                <Badge tone="warn">{d.custom ? '직접 작성' : '수정됨'}</Badge>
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
          {s.paymentTerms ? ` · 결제 ${s.paymentTerms}` : ''}
          {s.deliveryTerms ? ` · 인도 ${s.deliveryTerms}` : ''}
        </span>
        {s.aboveMaster > 0 && <Badge tone="warn">단가 마스터 초과 {s.aboveMaster}건</Badge>}
        {s.withoutMaster > 0 && <Badge tone="neutral">마스터 단가 없음 {s.withoutMaster}건</Badge>}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>라인</th>
              <th>품목</th>
              <th className="num">수량</th>
              <th className="num">단가</th>
              <th className="num">금액</th>
              <th>납기</th>
              <th className="num">마스터 / 낙찰 단가</th>
              <th className="num">차이</th>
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
          낙찰 {s.winner} {money(s.total)} {s.currency} · 시작가 {money(s.ceilingTotal)} · 기준{' '}
          {money(s.baselineTotal)}
          {s.savingVsBaselinePct !== null ? ` (절감 ${s.savingVsBaselinePct}%)` : ''} · 연장 {s.extensions}회
        </span>
        {s.winnerRank !== 1 && <Badge tone="warn">1위가 아닌 낙찰</Badge>}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="num">순위</th>
              <th>협력사</th>
              <th className="num">최종 합계</th>
              <th className="num">입찰 횟수</th>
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
              <th>라인</th>
              <th>품목</th>
              <th className="num">수량</th>
              <th className="num">단가</th>
              <th className="num">금액</th>
              <th className="num">목표 단가</th>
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
      decision === 'approve' ? '승인했습니다.' : '반려했습니다.',
      `사용자가 결재 ${a.code}(${a.title})를 ${decision === 'approve' ? '승인' : '반려'}했습니다.${comment.trim() ? ` 의견: ${comment.trim()}` : ''}`,
    );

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
            {a.code} · {a.subjectLabel} · 요청 {a.requestedBy ?? '-'} · {when(a.createdAt)}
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
                승인
              </button>
              <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('reject')}>
                반려
              </button>
            </>
          )}
          {a.canWithdraw && (
            <button type="button" className="btn" disabled={busy} onClick={() => setMode('withdraw')}>
              회수
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void act('approval_list', { box: 'inbox' }, '', '')}
          >
            결재함
          </button>
        </div>
      </div>

      {(mode === 'approve' || mode === 'reject') && (
        <form
          className="confirm"
          onSubmit={(e) => {
            e.preventDefault();
            void decide(mode);
          }}
        >
          <strong>
            {a.steps.find((s) => s.stepNo === a.currentStep)?.label} 단계{' '}
            {mode === 'approve' ? '승인' : '반려'}
          </strong>
          <span className="muted">
            {mode === 'approve'
              ? a.currentStep < a.steps.length
                ? '승인하면 다음 결재자에게 넘어갑니다.'
                : '최종 승인입니다. 승인하면 낙찰이 확정되고 협력사에게 결과가 통보됩니다.'
              : '반려하면 요청자에게 돌아가고 남은 결재 단계는 취소됩니다.'}
          </span>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={mode === 'reject' ? '반려 사유 (필수)' : '의견 (선택)'}
            required={mode === 'reject'}
          />
          <div className="row">
            <button
              type="submit"
              className={`btn ${mode === 'approve' ? 'primary' : 'danger'}`}
              disabled={busy || (mode === 'reject' && !comment.trim())}
            >
              {mode === 'approve' ? '승인 확정' : '반려 확정'}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              닫기
            </button>
          </div>
        </form>
      )}
      {mode === 'withdraw' && (
        <div className="confirm">
          <strong>결재를 회수합니다.</strong>
          <span className="muted">회수하면 진행중인 결재가 취소되고 RFx는 개찰 완료 상태로 돌아갑니다.</span>
          <div className="row">
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() =>
                act(
                  'approval_withdraw',
                  { requestId: a.id },
                  '회수했습니다.',
                  `사용자가 결재 ${a.code}를 회수했습니다.`,
                )
              }
            >
              회수 확정
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              닫기
            </button>
          </div>
        </div>
      )}

      <div className="grid">
        <Field label="금액">
          {a.amount !== null ? `${money(a.amount)} ${a.currency ?? ''}` : '없음 (가장 엄격한 결재선 적용)'}
        </Field>
        <Field label="상신 사유">{a.reason}</Field>
        {a.decidedAt && <Field label="완료">{when(a.decidedAt)}</Field>}
      </div>

      <div className="section">
        <h3>결재선</h3>
        <div className="steps">
          {a.steps.map((s) => (
            <div key={s.stepNo} className={`step${s.status === 'pending' ? ' current' : ''}`}>
              <div className="row" style={{ gap: 6 }}>
                <strong>
                  {s.stepNo}. {s.label}
                </strong>
                <Badge tone={STEP_TONE[s.status]}>{STEP_LABEL[s.status]}</Badge>
              </div>
              {s.decidedBy && (
                <div className="muted" style={{ fontSize: 12 }}>
                  {s.decidedBy} · {when(s.decidedAt)}
                </div>
              )}
              {s.comment && <div style={{ fontSize: 12 }}>“{s.comment}”</div>}
            </div>
          ))}
        </div>
      </div>

      <div className="section">
        <h3>결재 내용 (상신 시점 기준)</h3>
        <Snapshot a={a} />
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ApprovalsApp />
  </StrictMode>,
);
