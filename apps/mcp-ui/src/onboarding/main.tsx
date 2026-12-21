import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUSES,
  type ApplicationStatus,
  DOC_STATUS_LABELS,
  DOC_STATUSES,
  type DocStatus,
  INVITATION_STATUS_LABELS,
  INVITATION_STATUSES,
  type InvitationStatus,
} from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Field, formatDate, Loading, Pager, ReasonConfirm } from '../shared/ui.js';
import '../shared/styles.css';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';

interface SupplierRef {
  id: string;
  code: string;
  name: string;
  bizRegNo: string;
  status: string;
  statusLabel: string;
}
interface Doc {
  id: string;
  supplier: { id: string; code: string; name: string };
  docType: string;
  docTypeLabel: string;
  title: string | null;
  certNo: string | null;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  daysToExpiry: number | null;
  expiry: 'none' | 'ok' | 'expiring' | 'expired';
  status: DocStatus;
  statusLabel: string;
  reviewNote: string | null;
  file: { id: string; name: string; size: number; contentType: string };
  uploadedAt: string;
}
interface AppSummary {
  id: string;
  code: string;
  status: ApplicationStatus;
  statusLabel: string;
  supplier: SupplierRef;
  submittedAt: string | null;
  submitCount: number;
  updatedAt: string;
}
interface AppDetail extends AppSummary {
  company: {
    name: string;
    bizRegNo: string;
    ceoName: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
  };
  contacts: Array<{
    name: string;
    email: string | null;
    phone: string | null;
    title: string | null;
    isPrimary: boolean;
  }>;
  categories: Array<{ id: string; code: string; name: string }>;
  bank: { bankName: string | null; accountHolder: string | null; accountNoMasked: string | null };
  introduction: string | null;
  documents: Doc[];
  checklist: Array<{ key: string; label: string; ok: boolean }>;
  decisionReason: string | null;
  history: Array<{ at: string; status: string; statusLabel: string; by: string; reason?: string }>;
  invitation: { code: string; invitedBy: string | null } | null;
}
interface Invitation {
  id: string;
  code: string;
  companyName: string;
  bizRegNo: string | null;
  contactName: string;
  email: string;
  status: InvitationStatus;
  statusLabel: string;
  expiresAt: string;
  registeredAt: string | null;
  supplier: { id: string; code: string; name: string } | null;
  createdAt: string;
}
type PageOf<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
};

type ViewData =
  | ({ kind: 'onboarding_queue'; query: Record<string, unknown> } & PageOf<AppSummary>)
  | { kind: 'onboarding_detail'; application: AppDetail; canReview: boolean; canApprove: boolean }
  | {
      kind: 'onboarding_invitation';
      invitation: Invitation;
      link: string | null;
      mailEnabled: boolean;
      /** Set when opened from the invitation list (the list knows whether the user may edit). */
      canEdit?: boolean;
    }
  | ({
      kind: 'onboarding_invitations';
      query: Record<string, unknown>;
      canEdit: boolean;
    } & PageOf<Invitation>)
  | ({ kind: 'document_list'; query: Record<string, unknown>; canReview: boolean } & PageOf<Doc>)
  | { kind: 'document'; document: Doc /** Set when opened from the document list. */; canReview?: boolean }
  | { kind: 'document_link'; documentId: string; url: string; fileName: string };

const APP_TONE: Record<ApplicationStatus, Tone> = {
  draft: 'neutral',
  submitted: 'info',
  returned: 'warn',
  approved: 'ok',
  rejected: 'bad',
};
const DOC_TONE: Record<DocStatus, Tone> = {
  submitted: 'info',
  verified: 'ok',
  rejected: 'bad',
  superseded: 'neutral',
};
const INV_TONE: Record<InvitationStatus, Tone> = {
  sent: 'info',
  registered: 'ok',
  revoked: 'neutral',
  expired: 'warn',
};

function ExpiryBadge({ d }: { d: Pick<Doc, 'expiresOn' | 'daysToExpiry' | 'expiry'> }) {
  if (!d.expiresOn) return <span className="muted">-</span>;
  const tone: Tone = d.expiry === 'expired' ? 'bad' : d.expiry === 'expiring' ? 'warn' : 'neutral';
  const label =
    d.expiry === 'expired' ? t`만료` : d.daysToExpiry === 0 ? t`오늘 만료` : `D-${d.daysToExpiry}`;
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <span className="mono">{d.expiresOn}</span>
      {d.expiry !== 'ok' && <Badge tone={tone}>{label}</Badge>}
    </span>
  );
}

function kb(n: number) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;
}

function View() {
  const {
    isConnected,
    connectError,
    data,
    setData,
    error,
    setError,
    call,
    callWithMeta,
    informModel,
    openLink,
  } = useSrmView<ViewData>('onboarding');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (connectError)
    return (
      <div className="app">
        <div className="notice error">{t`호스트 연결 실패: ${connectError.message}`}</div>
      </div>
    );
  if (!isConnected || !data)
    return <div className="app">{error ? <div className="notice error">{error}</div> : <Loading />}</div>;

  async function run<T extends ViewData>(
    tool: string,
    args: Record<string, unknown>,
    after?: (r: T) => string | null,
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const r = await call<T>(tool, args);
      setData(r);
      setError(null);
      const msg = after?.(r);
      if (msg) setNotice(msg);
      return r;
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function openDoc(doc: Doc) {
    try {
      const r = await call<{ url: string }>('supplier_document_open', { documentId: doc.id });
      await openLink(r.url);
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`파일을 열지 못했습니다.`);
    }
  }

  const shared = {
    busy,
    run,
    openDoc,
    call,
    callWithMeta,
    informModel,
    setError,
    setNotice,
    setBusy,
    setData,
  };

  return (
    <main className="app">
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {notice && <div className="notice success">{notice}</div>}
      {data.kind === 'onboarding_queue' && <Queue data={data} {...shared} />}
      {data.kind === 'onboarding_detail' && <Detail data={data} {...shared} />}
      {data.kind === 'onboarding_invitation' && <InvitationCard data={data} {...shared} />}
      {data.kind === 'onboarding_invitations' && <Invitations data={data} {...shared} />}
      {data.kind === 'document_list' && <Documents data={data} {...shared} />}
      {data.kind === 'document' && <DocumentView data={data} {...shared} />}
      {data.kind === 'document_link' && (
        <div className="section">
          <p>
            {data.fileName} <span className="muted">{t`(링크 5분간 유효)`}</span>
          </p>
          <button type="button" className="btn primary" onClick={() => void openLink(data.url)}>
            {t`파일 열기`}
          </button>
        </div>
      )}
    </main>
  );
}

type Shared = {
  busy: boolean;
  run: <T extends ViewData>(
    tool: string,
    args: Record<string, unknown>,
    after?: (r: T) => string | null,
  ) => Promise<T | null>;
  openDoc: (d: Doc) => Promise<void>;
  call: ReturnType<typeof useSrmView<ViewData>>['call'];
  callWithMeta: ReturnType<typeof useSrmView<ViewData>>['callWithMeta'];
  informModel: (text: string) => Promise<void>;
  setError: (e: string | null) => void;
  setNotice: (n: string | null) => void;
  setBusy: (b: boolean) => void;
  setData: (d: ViewData) => void;
};

function Queue({ data, busy, run }: { data: Extract<ViewData, { kind: 'onboarding_queue' }> } & Shared) {
  // The server shows only submitted applications when no status is given.
  const selected = (data.query.status as ApplicationStatus[] | undefined) ?? ['submitted'];
  rememberList('onboarding_queue', data.query);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`협력사 등록 심사`}</h1>
          <p className="subtitle">{t`협력사가 포털에서 제출한 등록 신청서 · ${data.total}건`}</p>
        </div>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={APPLICATION_STATUSES.map((v) => ({ value: v, label: APPLICATION_STATUS_LABELS[v] }))}
          selected={selected}
          onChange={(v) =>
            void run('onboarding_queue', {
              ...data.query,
              // Nothing picked = every status (an empty filter would fall back to the default).
              status: v.length ? v : [...APPLICATION_STATUSES],
              page: 1,
            })
          }
          disabled={busy}
        />
      </FilterBar>
      {data.items.length === 0 ? (
        <div className="empty" style={{ marginTop: 10 }}>
          {t`해당 상태의 신청서가 없습니다. 신규 협력사는 대화로 “○○에 협력사 등록 초대 보내줘”라고 요청하세요.`}
        </div>
      ) : (
        <div className="table-wrap" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{t`신청번호`}</th>
                <th>{t`협력사`}</th>
                <th>{t`사업자번호`}</th>
                <th>{t`상태`}</th>
                <th>{t`제출일`}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr
                  key={a.id}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => void run('onboarding_get', { applicationId: a.id })}
                  onKeyDown={(e) => e.key === 'Enter' && void run('onboarding_get', { applicationId: a.id })}
                >
                  <td className="mono">{a.code}</td>
                  <td>
                    <strong>{a.supplier.name}</strong>
                    <div className="muted">{a.supplier.statusLabel}</div>
                  </td>
                  <td className="mono">{a.supplier.bizRegNo}</td>
                  <td>
                    <Badge tone={APP_TONE[a.status]}>{a.statusLabel}</Badge>
                    {a.submitCount > 1 && <span className="muted"> {t`${a.submitCount}차`}</span>}
                  </td>
                  <td>{formatDate(a.submittedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        page={data.page}
        shown={data.items.length}
        pageSize={data.pageSize}
        total={data.total}
        busy={busy}
        onPage={(page) => void run('onboarding_queue', { ...data.query, page })}
      />
    </>
  );
}

function Detail({
  data,
  busy,
  run,
  openDoc,
  call,
  callWithMeta,
  informModel,
  setError,
  setNotice,
  setBusy,
}: { data: Extract<ViewData, { kind: 'onboarding_detail' }> } & Shared) {
  const a = data.application;
  const [decision, setDecision] = useState<null | 'approve' | 'return' | 'reject'>(null);
  const [rejecting, setRejecting] = useState<Doc | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const reload = () => run('onboarding_get', { applicationId: a.id });
  const docsOk = a.checklist.every((c) => c.ok);

  async function reviewDoc(doc: Doc, d: 'verify' | 'reject', note?: string) {
    setBusy(true);
    try {
      await call('supplier_document_review', { documentId: doc.id, decision: d, ...(note ? { note } : {}) });
      setRejecting(null);
      await reload();
      setNotice(
        d === 'verify'
          ? t`${doc.docTypeLabel}: 확인 완료 처리했습니다.`
          : t`${doc.docTypeLabel}: 반려 처리했습니다.`,
      );
      await informModel(
        d === 'verify'
          ? t`사용자가 ${a.supplier.name}의 ${doc.docTypeLabel}을(를) 확인 완료 처리했습니다.`
          : t`사용자가 ${a.supplier.name}의 ${doc.docTypeLabel}을(를) 반려(사유: ${note}) 처리했습니다.`,
      );
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
    }
  }

  async function decide(d: 'approve' | 'return' | 'reject', reason: string) {
    const r = await run('onboarding_decide', { applicationId: a.id, decision: d, reason }, () =>
      d === 'approve'
        ? t`등록 신청을 승인했습니다.`
        : d === 'return'
          ? t`등록 신청을 보완 요청했습니다.`
          : t`등록 신청을 반려했습니다.`,
    );
    setDecision(null);
    if (r)
      await informModel(
        d === 'approve'
          ? t`사용자가 ${a.supplier.name}의 협력사 등록 신청(${a.code})을 승인했습니다. 사유: ${reason}`
          : d === 'return'
            ? t`사용자가 ${a.supplier.name}의 협력사 등록 신청(${a.code})을 보완 요청했습니다. 사유: ${reason}`
            : t`사용자가 ${a.supplier.name}의 협력사 등록 신청(${a.code})을 반려했습니다. 사유: ${reason}`,
      );
  }

  async function reveal() {
    try {
      const r = await callWithMeta<unknown, { accountNo?: string | null }>('onboarding_reveal_account', {
        applicationId: a.id,
      });
      setAccount(r.viewOnly.accountNo ?? t`(없음)`);
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    }
  }

  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{a.company.name}</h1>
            <Badge tone={APP_TONE[a.status]}>{a.statusLabel}</Badge>
            <span className="tag">{t`협력사 ${a.supplier.statusLabel}`}</span>
          </div>
          <p className="subtitle mono">
            {a.code} · {a.company.bizRegNo} · {a.supplier.code}
            {a.submitCount > 1 ? t` · ${a.submitCount}차 제출` : ''}
          </p>
        </div>
        <BackToList go={run} busy={busy} tool="onboarding_queue" className="btn" />
      </div>

      <div className="section">
        <h3>{t`심사 체크리스트`}</h3>
        <ul className="checklist">
          {a.checklist.map((c) => (
            <li key={c.key} className={c.ok ? 'ok' : 'todo'}>
              <span aria-hidden>{c.ok ? '✓' : '○'}</span> {c.label}
            </li>
          ))}
        </ul>
      </div>

      {a.status === 'submitted' && data.canReview && !decision && (
        <div className="row" style={{ marginBottom: 10 }}>
          {data.canApprove && (
            <button
              type="button"
              className="btn primary"
              disabled={busy || !docsOk}
              title={docsOk ? undefined : t`체크리스트를 모두 충족해야 승인할 수 있습니다`}
              onClick={() => setDecision('approve')}
            >
              {tx('action')`승인`}
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={() => setDecision('return')}>
            {tx('action')`보완 요청`}
          </button>
          {data.canApprove && (
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() => setDecision('reject')}
            >
              {tx('action')`반려`}
            </button>
          )}
          {!docsOk && <span className="muted">{t`필수 서류를 확인 완료해야 승인할 수 있습니다.`}</span>}
        </div>
      )}
      {decision && (
        <ReasonConfirm
          title={
            decision === 'approve'
              ? t`${a.company.name} 협력사 승인 — 거래 가능 상태가 됩니다`
              : decision === 'return'
                ? t`${a.company.name}에 보완 요청 — 협력사가 수정 후 다시 제출합니다`
                : t`${a.company.name} 등록 반려`
          }
          actionLabel={
            decision === 'approve' ? t`승인 확정` : decision === 'return' ? t`보완 요청 보내기` : t`반려 확정`
          }
          danger={decision === 'reject'}
          busy={busy}
          onConfirm={(reason) => decide(decision, reason)}
          onCancel={() => setDecision(null)}
        />
      )}
      {a.decisionReason && a.status !== 'submitted' && (
        <div className="notice">{t`최근 심사 의견: ${a.decisionReason}`}</div>
      )}

      <div className="section">
        <h3>{t`회사 정보`}</h3>
        <div className="grid">
          <Field label={t`대표자`}>{a.company.ceoName ?? '-'}</Field>
          <Field label={t`주소`}>{a.company.address ?? '-'}</Field>
          <Field label={t`전화`}>{a.company.phone ?? '-'}</Field>
          <Field label={t`이메일`}>{a.company.email ?? '-'}</Field>
          <Field label={t`웹사이트`}>{a.company.website ?? '-'}</Field>
          <Field label={t`공급 품목군`}>{a.categories.map((c) => c.name).join(', ') || '-'}</Field>
        </div>
        {a.introduction && <p style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{a.introduction}</p>}
      </div>

      <div className="section">
        <h3>{t`대금 지급 계좌`}</h3>
        <div className="grid">
          <Field label={t`은행`}>{a.bank.bankName ?? '-'}</Field>
          <Field label={t`예금주`}>{a.bank.accountHolder ?? '-'}</Field>
          <Field label={t`계좌번호`}>
            <span className="row" style={{ gap: 6 }}>
              <span className="mono">{account ?? a.bank.accountNoMasked ?? '-'}</span>
              {data.canApprove && a.bank.accountNoMasked && !account && (
                <button type="button" className="btn" onClick={() => void reveal()}>
                  {t`전체 보기`}
                </button>
              )}
            </span>
          </Field>
        </div>
      </div>

      <div className="section">
        <h3>{t`담당자`}</h3>
        {a.contacts.length === 0 ? (
          <p className="muted">{t`없음`}</p>
        ) : (
          <ul className="list">
            {a.contacts.map((c) => (
              <li key={`${c.name}${c.email}`}>
                <strong>{c.name}</strong> {c.title ?? ''}{' '}
                {c.isPrimary && <Badge tone="info">{t`대표`}</Badge>}
                <span className="muted">
                  {' '}
                  {c.email ?? ''} {c.phone ?? ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <h3>{t`제출 서류`}</h3>
      {rejecting && (
        <ReasonConfirm
          title={t`${rejecting.docTypeLabel} 반려 — 협력사에 사유가 메일로 안내됩니다`}
          actionLabel={tx('action')`반려`}
          danger
          busy={busy}
          onConfirm={(note) => reviewDoc(rejecting, 'reject', note)}
          onCancel={() => setRejecting(null)}
        />
      )}
      <DocTable
        docs={a.documents}
        canReview={data.canReview}
        busy={busy}
        onOpen={openDoc}
        onVerify={(d) => reviewDoc(d, 'verify')}
        onReject={setRejecting}
      />

      <div className="section" style={{ marginTop: 12 }}>
        <h3>{t`이력`}</h3>
        <ul className="list">
          {a.history.map((h) => (
            <li key={`${h.at}${h.status}`}>
              <span className="mono muted">{new Date(h.at).toLocaleString(intlLocale())}</span>{' '}
              <Badge tone={APP_TONE[h.status as ApplicationStatus] ?? 'neutral'}>{h.statusLabel}</Badge>{' '}
              {h.by}
              {h.reason ? <span className="muted"> — {h.reason}</span> : null}
            </li>
          ))}
        </ul>
        {a.invitation && (
          <p className="muted">
            {t`초대 ${a.invitation.code}`}
            {a.invitation.invitedBy ? ` · ${a.invitation.invitedBy}` : ''}
          </p>
        )}
      </div>
    </>
  );
}

function DocTable({
  docs,
  canReview,
  busy,
  showSupplier,
  onRow,
  onOpen,
  onVerify,
  onReject,
}: {
  docs: Doc[];
  canReview: boolean;
  busy: boolean;
  showSupplier?: boolean;
  /** Row click: opens the document's detail screen. */
  onRow?: (d: Doc) => void;
  onOpen: (d: Doc) => void;
  onVerify: (d: Doc) => void;
  onReject: (d: Doc) => void;
}) {
  if (docs.length === 0) return <div className="empty">{t`제출된 서류가 없습니다.`}</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {showSupplier && <th>{t`협력사`}</th>}
            <th>{t`서류`}</th>
            <th>{t`상태`}</th>
            <th>{t`만료일`}</th>
            <th>{t`파일`}</th>
            {canReview && <th />}
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr
              key={d.id}
              className={onRow ? 'clickable' : undefined}
              tabIndex={onRow ? 0 : undefined}
              onClick={onRow ? () => onRow(d) : undefined}
              onKeyDown={onRow ? (e) => e.key === 'Enter' && onRow(d) : undefined}
            >
              {showSupplier && (
                <td>
                  <strong>{d.supplier.name}</strong>
                  <div className="muted mono">{d.supplier.code}</div>
                </td>
              )}
              <td>
                <strong>{d.docTypeLabel}</strong>
                <div className="muted">
                  {[d.title, d.certNo, d.issuer].filter(Boolean).join(' · ') || formatDate(d.uploadedAt)}
                </div>
                {d.reviewNote && <div className="muted">{t`의견: ${d.reviewNote}`}</div>}
              </td>
              <td>
                <Badge tone={DOC_TONE[d.status]}>{d.statusLabel}</Badge>
              </td>
              <td>
                <ExpiryBadge d={d} />
              </td>
              <td onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <button type="button" className="btn" onClick={() => onOpen(d)}>
                  {t`열기`}
                </button>
                <div className="muted">{kb(d.file.size)}</div>
              </td>
              {canReview && (
                <td onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    {d.status !== 'verified' && (
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy}
                        onClick={() => onVerify(d)}
                      >
                        {tx('action')`확인`}
                      </button>
                    )}
                    {d.status !== 'rejected' && (
                      <button
                        type="button"
                        className="btn danger"
                        disabled={busy}
                        onClick={() => onReject(d)}
                      >
                        {tx('action')`반려`}
                      </button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InvitationCard({
  data,
  run,
  busy,
  informModel,
  setData,
}: { data: Extract<ViewData, { kind: 'onboarding_invitation' }> } & Shared) {
  const inv = data.invitation;
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  // Keep the list's edit permission on the result card so its actions stay available.
  async function act(tool: string, notice: string) {
    const r = await run<Extract<ViewData, { kind: 'onboarding_invitation' }>>(
      tool,
      { invitationId: inv.id },
      () => notice,
    );
    if (r && data.canEdit !== undefined) setData({ ...r, canEdit: data.canEdit });
    return r;
  }
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{inv.companyName}</h1>
            <Badge tone={INV_TONE[inv.status]}>{inv.statusLabel}</Badge>
          </div>
          <p className="subtitle">
            {inv.contactName} &lt;{inv.email}&gt; · {inv.code} · {t`만료 ${formatDate(inv.expiresAt)}`}
          </p>
        </div>
        <BackToList go={run} busy={busy} tool="onboarding_invitations" className="btn" />
      </div>
      <div className="section">
        <div className="grid">
          <Field label={t`회사`}>{inv.companyName}</Field>
          <Field label={t`사업자번호`}>
            <span className="mono">{inv.bizRegNo ?? '-'}</span>
          </Field>
          <Field label={t`담당자`}>{inv.contactName}</Field>
          <Field label={t`이메일`}>{inv.email}</Field>
          <Field label={t`초대일`}>{formatDate(inv.createdAt)}</Field>
          <Field label={tx('column')`만료`}>{formatDate(inv.expiresAt)}</Field>
          {inv.registeredAt && <Field label={t`등록일`}>{formatDate(inv.registeredAt)}</Field>}
          {inv.supplier && (
            <Field label={t`협력사`}>
              {inv.supplier.name} <span className="muted mono">{inv.supplier.code}</span>
            </Field>
          )}
        </div>
      </div>
      {revoking && (
        <div className="confirm">
          <strong>{t`${inv.companyName} 초대를 취소할까요? 링크가 더 이상 동작하지 않습니다.`}</strong>
          <div className="row">
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={async () => {
                const r = await act('onboarding_invitation_revoke', t`초대를 취소했습니다.`);
                setRevoking(false);
                if (r) await informModel(t`사용자가 ${inv.companyName} 협력사 초대를 취소했습니다.`);
              }}
            >
              {t`초대 취소`}
            </button>
            <button type="button" className="btn" onClick={() => setRevoking(false)}>
              {t`닫기`}
            </button>
          </div>
        </div>
      )}
      <div className="row" style={{ marginBottom: 10 }}>
        {data.canEdit && (inv.status === 'sent' || inv.status === 'expired') && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void act('onboarding_invitation_resend', t`초대를 다시 보냈습니다.`)}
          >
            {t`재발송`}
          </button>
        )}
        {data.canEdit && inv.status === 'sent' && !revoking && (
          <button type="button" className="btn danger" disabled={busy} onClick={() => setRevoking(true)}>
            {tx('action')`취소`}
          </button>
        )}
        {inv.status === 'registered' && inv.supplier && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void run('onboarding_get', { supplierId: inv.supplier!.id })}
          >
            {t`신청서`}
          </button>
        )}
      </div>
      {data.link && (
        <div className="section">
          <h3>{t`등록 링크`}</h3>
          <p className="muted">
            {data.mailEnabled
              ? t`담당자에게 초대 메일을 보냈습니다. 필요하면 아래 링크를 직접 전달할 수도 있습니다.`
              : t`메일 서버가 설정되지 않아 메일은 발송되지 않습니다. 아래 링크를 담당자에게 직접 전달하세요.`}
          </p>
          <div className="row">
            <input
              className="input mono"
              readOnly
              value={data.link}
              style={{ flex: 1 }}
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(data.link!);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {copied ? t`복사됨` : t`복사`}
            </button>
          </div>
          <p className="muted">{t`이 링크는 한 번만 사용할 수 있으며, 다시 보내면 이전 링크는 무효가 됩니다.`}</p>
        </div>
      )}
    </>
  );
}

function Invitations({
  data,
  run,
  busy,
  informModel,
  setData,
}: { data: Extract<ViewData, { kind: 'onboarding_invitations' }> } & Shared) {
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  rememberList('onboarding_invitations', data.query);
  const openRow = (i: Invitation) =>
    setData({
      kind: 'onboarding_invitation',
      invitation: i,
      link: null,
      mailEnabled: false,
      canEdit: data.canEdit,
    });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`협력사 등록 초대`}</h1>
          <p className="subtitle">{t`${data.total}건`}</p>
        </div>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={INVITATION_STATUSES.map((v) => ({ value: v, label: INVITATION_STATUS_LABELS[v] }))}
          selected={(data.query.status as string[] | undefined) ?? []}
          onChange={(v) =>
            void run('onboarding_invitations', { ...data.query, status: v.length ? v : undefined, page: 1 })
          }
          disabled={busy}
        />
      </FilterBar>
      {revoking && (
        <div className="confirm">
          <strong>{t`${revoking.companyName} 초대를 취소할까요? 링크가 더 이상 동작하지 않습니다.`}</strong>
          <div className="row">
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={async () => {
                const r = await run('onboarding_invitation_revoke', { invitationId: revoking.id });
                setRevoking(null);
                if (r) {
                  await run('onboarding_invitations', data.query, () => t`초대를 취소했습니다.`);
                  await informModel(t`사용자가 ${revoking.companyName} 협력사 초대를 취소했습니다.`);
                }
              }}
            >
              {t`초대 취소`}
            </button>
            <button type="button" className="btn" onClick={() => setRevoking(null)}>
              {t`닫기`}
            </button>
          </div>
        </div>
      )}
      {data.items.length === 0 ? (
        <div className="empty">{t`초대 내역이 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`회사`}</th>
                <th>{t`담당자`}</th>
                <th>{t`상태`}</th>
                <th>{tx('column')`만료`}</th>
                {data.canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr
                  key={i.id}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => openRow(i)}
                  onKeyDown={(e) => e.key === 'Enter' && openRow(i)}
                >
                  <td>
                    <strong>{i.companyName}</strong>
                    <div className="muted mono">
                      {i.code}
                      {i.supplier ? ` · ${i.supplier.code}` : ''}
                    </div>
                  </td>
                  <td>
                    {i.contactName}
                    <div className="muted">{i.email}</div>
                  </td>
                  <td>
                    <Badge tone={INV_TONE[i.status]}>{INVITATION_STATUS_LABELS[i.status]}</Badge>
                  </td>
                  <td>{i.status === 'registered' ? formatDate(i.registeredAt) : formatDate(i.expiresAt)}</td>
                  {data.canEdit && (
                    <td onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                        {(i.status === 'sent' || i.status === 'expired') && (
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={() => void run('onboarding_invitation_resend', { invitationId: i.id })}
                          >
                            {t`재발송`}
                          </button>
                        )}
                        {i.status === 'sent' && (
                          <button
                            type="button"
                            className="btn danger"
                            disabled={busy}
                            onClick={() => setRevoking(i)}
                          >
                            {tx('action')`취소`}
                          </button>
                        )}
                        {i.status === 'registered' && i.supplier && (
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={() => void run('onboarding_get', { supplierId: i.supplier!.id })}
                          >
                            {t`신청서`}
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        page={data.page}
        shown={data.items.length}
        pageSize={data.pageSize}
        total={data.total}
        busy={busy}
        onPage={(page) => void run('onboarding_invitations', { ...data.query, page })}
      />
    </>
  );
}

const EXPIRY_WINDOWS = [30, 60, 90];

function Documents({
  data,
  run,
  busy,
  openDoc,
  call,
  informModel,
  setError,
  setNotice,
  setBusy,
  setData,
}: { data: Extract<ViewData, { kind: 'document_list' }> } & Shared) {
  const [rejecting, setRejecting] = useState<Doc | null>(null);
  const q = data.query;
  rememberList('supplier_documents', q);
  const title =
    q.expiringWithinDays !== undefined
      ? t`${q.expiringWithinDays}일 이내 만료 서류`
      : (q.status as string[] | undefined)?.join() === 'submitted'
        ? t`확인 대기 서류`
        : t`협력사 서류`;

  async function review(doc: Doc, d: 'verify' | 'reject', note?: string) {
    setBusy(true);
    try {
      await call('supplier_document_review', { documentId: doc.id, decision: d, ...(note ? { note } : {}) });
      setRejecting(null);
      await run('supplier_documents', q);
      setNotice(
        d === 'verify'
          ? t`${doc.supplier.name} ${doc.docTypeLabel}: 확인 완료`
          : t`${doc.supplier.name} ${doc.docTypeLabel}: 반려`,
      );
      await informModel(
        d === 'verify'
          ? t`사용자가 ${doc.supplier.name}의 ${doc.docTypeLabel}을(를) 확인 완료 처리했습니다.`
          : t`사용자가 ${doc.supplier.name}의 ${doc.docTypeLabel}을(를) 반려(사유: ${note}) 처리했습니다.`,
      );
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{title}</h1>
          <p className="subtitle">
            {(q.status as string[] | undefined)?.includes('superseded')
              ? t`${data.total}건`
              : t`${data.total}건 · 이전 버전 서류는 제외`}
          </p>
        </div>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={DOC_STATUSES.map((v) => ({ value: v, label: DOC_STATUS_LABELS[v] }))}
          selected={(q.status as string[] | undefined) ?? DOC_STATUSES.filter((v) => v !== 'superseded')}
          onChange={(v) =>
            void run('supplier_documents', {
              ...q,
              // Nothing picked = every status (an empty filter would hide earlier versions).
              status: v.length ? v : [...DOC_STATUSES],
              page: 1,
            })
          }
          disabled={busy}
        />
        <MultiSelect
          label={t`만료 예정`}
          options={[
            ...new Set([
              ...EXPIRY_WINDOWS,
              ...(typeof q.expiringWithinDays === 'number' ? [q.expiringWithinDays] : []),
            ]),
          ]
            .sort((x, y) => x - y)
            .map((n) => ({ value: String(n), label: t`${n}일 이내` }))}
          selected={q.expiringWithinDays !== undefined ? [String(q.expiringWithinDays)] : []}
          onChange={(v) =>
            void run('supplier_documents', {
              ...q,
              // Several windows picked = the widest one.
              expiringWithinDays: v.length ? Math.max(...v.map(Number)) : undefined,
              page: 1,
            })
          }
          disabled={busy}
        />
      </FilterBar>
      <div style={{ marginTop: 10 }}>
        {rejecting && (
          <ReasonConfirm
            title={t`${rejecting.supplier.name} ${rejecting.docTypeLabel} 반려 — 협력사에 사유가 메일로 안내됩니다`}
            actionLabel={tx('action')`반려`}
            danger
            busy={busy}
            onConfirm={(note) => review(rejecting, 'reject', note)}
            onCancel={() => setRejecting(null)}
          />
        )}
        <DocTable
          docs={data.items}
          canReview={data.canReview}
          busy={busy}
          showSupplier
          onRow={(d) => setData({ kind: 'document', document: d, canReview: data.canReview })}
          onOpen={openDoc}
          onVerify={(d) => review(d, 'verify')}
          onReject={setRejecting}
        />
      </div>
      <Pager
        page={data.page}
        shown={data.items.length}
        pageSize={data.pageSize}
        total={data.total}
        busy={busy}
        onPage={(page) => void run('supplier_documents', { ...q, page })}
      />
    </>
  );
}

function DocumentView({
  data,
  run,
  busy,
  openDoc,
  call,
  informModel,
  setError,
  setNotice,
  setBusy,
  setData,
}: { data: Extract<ViewData, { kind: 'document' }> } & Shared) {
  const d = data.document;
  const [rejecting, setRejecting] = useState(false);

  async function review(decision: 'verify' | 'reject', note?: string) {
    setBusy(true);
    try {
      const r = await call<Extract<ViewData, { kind: 'document' }>>('supplier_document_review', {
        documentId: d.id,
        decision,
        ...(note ? { note } : {}),
      });
      setRejecting(false);
      setData({ ...r, canReview: data.canReview });
      setNotice(
        decision === 'verify'
          ? t`${d.supplier.name} ${d.docTypeLabel}: 확인 완료`
          : t`${d.supplier.name} ${d.docTypeLabel}: 반려`,
      );
      await informModel(
        decision === 'verify'
          ? t`사용자가 ${d.supplier.name}의 ${d.docTypeLabel}을(를) 확인 완료 처리했습니다.`
          : t`사용자가 ${d.supplier.name}의 ${d.docTypeLabel}을(를) 반려(사유: ${note}) 처리했습니다.`,
      );
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.docTypeLabel}</h1>
            <Badge tone={DOC_TONE[d.status]}>{d.statusLabel}</Badge>
          </div>
          <p className="subtitle">
            {d.supplier.name} <span className="mono">{d.supplier.code}</span>
          </p>
        </div>
        <BackToList go={run} busy={busy} tool="supplier_documents" className="btn" />
      </div>
      <div className="section">
        <div className="grid">
          <Field label={t`제목`}>{d.title ?? '-'}</Field>
          <Field label={t`인증번호`}>
            <span className="mono">{d.certNo ?? '-'}</span>
          </Field>
          <Field label={t`발급기관`}>{d.issuer ?? '-'}</Field>
          <Field label={t`발급일`}>{d.issuedOn ?? '-'}</Field>
          <Field label={t`만료일`}>
            <ExpiryBadge d={d} />
          </Field>
          <Field label={t`업로드`}>{formatDate(d.uploadedAt)}</Field>
          <Field label={t`파일`}>
            {d.file.name} <span className="muted">{kb(d.file.size)}</span>
          </Field>
        </div>
        {d.reviewNote && <p className="muted">{t`의견: ${d.reviewNote}`}</p>}
      </div>
      {rejecting && (
        <ReasonConfirm
          title={t`${d.supplier.name} ${d.docTypeLabel} 반려 — 협력사에 사유가 메일로 안내됩니다`}
          actionLabel={tx('action')`반려`}
          danger
          busy={busy}
          onConfirm={(note) => review('reject', note)}
          onCancel={() => setRejecting(false)}
        />
      )}
      <div className="row">
        <button type="button" className="btn" onClick={() => void openDoc(d)}>
          {t`파일 열기`}
        </button>
        {data.canReview && d.status !== 'verified' && (
          <button type="button" className="btn primary" disabled={busy} onClick={() => void review('verify')}>
            {tx('action')`확인`}
          </button>
        )}
        {data.canReview && d.status !== 'rejected' && !rejecting && (
          <button type="button" className="btn danger" disabled={busy} onClick={() => setRejecting(true)}>
            {tx('action')`반려`}
          </button>
        )}
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <View />
  </StrictMode>,
);
