import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { CONTRACT_RELATION_LABELS } from '@zaidentia/shared/labels';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { type FormEvent, useEffect, useState } from 'react';

const api = createApi('portal');

type Status =
  | 'draft'
  | 'approving'
  | 'signing'
  | 'changes_requested'
  | 'active'
  | 'expired'
  | 'terminated'
  | 'superseded'
  | 'cancelled';

interface Row {
  id: string;
  code: string;
  title: string;
  kindLabel: string;
  status: Status;
  statusLabel: string;
  startDate: string;
  endDate: string | null;
  autoRenew: boolean;
  actionNeeded: boolean;
  sentAt: string;
  signedAt: string | null;
}

interface Contract {
  id: string;
  code: string;
  title: string;
  kindLabel: string;
  status: Status;
  statusLabel: string;
  relationLabel: string;
  buyerName: string;
  versionNo: number;
  versionNote: string | null;
  sha256: string;
  header: {
    supplierName: string;
    supplierBizRegNo: string;
    supplierCeo: string | null;
    startDate: string;
    endDate: string | null;
    autoRenew: boolean;
    renewalMonths: number | null;
    noticeDays: number;
    amount: number | null;
    currency: string;
    paymentTerms: string | null;
    deliveryTerms: string | null;
  };
  noticeDeadline: string | null;
  clauses: Array<{ key: string; no: number; title: string; text: string }>;
  signatures: Array<{
    party: 'buyer' | 'supplier';
    partyLabel: string;
    signerName: string;
    signerTitle: string | null;
    signedAt: string;
  }>;
  comments: Array<{
    id: string;
    party: 'buyer' | 'supplier';
    author: string | null;
    versionNo: number;
    clauseTitle: string | null;
    body: string;
    createdAt: string;
  }>;
  sentVersions: Array<{ versionNo: number; sentAt: string }>;
  terminationDate: string | null;
  terminationReason: string | null;
  canSign: boolean;
  canRequestChanges: boolean;
}

const TONE: Record<Status, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  draft: 'info',
  approving: 'info',
  signing: 'warn',
  changes_requested: 'info',
  active: 'ok',
  expired: 'neutral',
  terminated: 'neutral',
  superseded: 'neutral',
  cancelled: 'neutral',
};
const num = (n: number) => n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const koDate = (iso: string) => {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(intlLocale(), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
};
const bizNo = (v: string) => v.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3');
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`);

/** Contracts the buyer sent for signature: review, sign or ask for changes. */
export function ContractsPage({
  openId,
  onOpen,
}: {
  openId: string | null;
  onOpen: (id: string | null) => void;
}) {
  return openId ? <ContractView id={openId} onBack={() => onOpen(null)} /> : <ContractList onOpen={onOpen} />;
}

function ContractList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: Row[] }>('/contracts'));
  const rows = list.data?.items ?? [];
  const waiting = rows.filter((r) => r.actionNeeded).length;
  return (
    <>
      <PageHead
        title={tx('nav')`계약`}
        description={t`발주사가 서명을 요청한 계약서와 체결된 계약입니다. 본문을 검토한 뒤 서명하거나 수정을 요청할 수 있습니다.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {waiting > 0 && <div className="notice">{t`서명을 기다리는 계약이 ${waiting}건 있습니다.`}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`번호`}</th>
              <th>{t`계약`}</th>
              <th>{t`상태`}</th>
              <th>{t`기간`}</th>
              <th>{t`체결일`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono small">{r.code}</td>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(r.id)}>
                    {r.title}
                  </button>
                  <div className="small muted">{r.kindLabel}</div>
                </td>
                <td>
                  <Badge tone={TONE[r.status]}>{r.statusLabel}</Badge>
                </td>
                <td className="small">
                  {r.startDate} ~ {r.endDate ?? t`기간 없음`}
                  {r.autoRenew ? t` · 자동 갱신` : ''}
                </td>
                <td className="small">{r.signedAt ? fmtDateTime(r.signedAt) : '-'}</td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  {t`받은 계약서가 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ContractView({ id, onBack }: { id: string; onBack: () => void }) {
  const first = useLoad(() => api.get<Contract>(`/contracts/${id}`), [id]);
  const [c, setC] = useState<Contract | null>(null);
  useEffect(() => {
    if (first.data) setC(first.data);
  }, [first.data]);
  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!c) return <div className="muted">{t`불러오는 중…`}</div>;
  return <ContractBody c={c} onChange={setC} onBack={onBack} />;
}

function ContractBody({
  c,
  onChange,
  onBack,
}: {
  c: Contract;
  onChange: (c: Contract) => void;
  onBack: () => void;
}) {
  const [mode, setMode] = useState<'none' | 'sign' | 'changes'>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const h = c.header;

  async function run(fn: () => Promise<Contract>, done: string) {
    setBusy(true);
    setError(null);
    try {
      onChange(await fn());
      setNotice(done);
      setMode('none');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="row no-print" style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 계약 목록`}
        </button>
        <span className="spacer" />
        <button type="button" className="btn sm" onClick={() => window.print()}>
          {t`인쇄 / PDF 저장`}
        </button>
      </div>
      <div className="no-print">
        <PageHead
          title={c.title}
          description={`${c.code} · ${c.kindLabel}${c.relationLabel !== CONTRACT_RELATION_LABELS.new ? ` (${c.relationLabel})` : ''} · ${c.statusLabel}`}
        />
      </div>
      {error && <div className="notice error no-print">{error}</div>}
      {notice && <div className="notice success no-print">{notice}</div>}
      {c.status === 'signing' && (
        <div className="notice no-print">
          {t`${c.buyerName}에서 서명을 요청했습니다. 본문을 끝까지 검토한 뒤 아래에서 서명하거나 수정을 요청해 주세요.`}
          {c.versionNote ? t` 이번 본문의 변경 내용: ${c.versionNote}` : ''}
        </div>
      )}
      {c.status === 'changes_requested' && (
        <div className="notice no-print">
          {t`수정을 요청했습니다. ${c.buyerName}에서 본문을 고쳐 다시 보내면 메일로 알려 드립니다.`}
        </div>
      )}
      {(c.status === 'draft' || c.status === 'approving') && (
        <div className="notice no-print">
          {t`${c.buyerName}에서 본문을 고치는 중입니다. 아래는 마지막으로 받은 본문입니다.`}
        </div>
      )}
      {c.status === 'terminated' && (
        <div className="notice no-print">
          {c.terminationDate
            ? t`${koDate(c.terminationDate)}자로 해지된 계약입니다. 사유: ${c.terminationReason}`
            : t`해지된 계약입니다. 사유: ${c.terminationReason}`}
        </div>
      )}
      {c.noticeDeadline && c.status === 'active' && (
        <div className="notice no-print">
          {t`자동 갱신 계약입니다. 갱신을 원하지 않으면 ${koDate(c.noticeDeadline)}까지 발주사에 서면으로 알려 주세요.`}
        </div>
      )}

      <article className="card card-pad contract-doc">
        <h1 className="contract-title">{c.title}</h1>
        <p className="contract-parties">
          {t`${c.buyerName}(이하 “갑”)과 ${h.supplierName}(이하 “을”)은 다음과 같이 계약을 체결한다.`}
        </p>
        <dl className="kv">
          <dt>{t`계약 기간`}</dt>
          <dd>
            {koDate(h.startDate)} ~ {h.endDate ? koDate(h.endDate) : t`해지 시까지`}
            {h.autoRenew && h.renewalMonths
              ? t` (만료 ${h.noticeDays}일 전까지 통지가 없으면 ${h.renewalMonths}개월씩 자동 연장)`
              : ''}
          </dd>
          {h.amount !== null && (
            <>
              <dt>{t`계약 금액`}</dt>
              <dd>
                {num(h.amount)} {h.currency}
              </dd>
            </>
          )}
          {h.paymentTerms && (
            <>
              <dt>{t`지급 조건`}</dt>
              <dd>{h.paymentTerms}</dd>
            </>
          )}
          {h.deliveryTerms && (
            <>
              <dt>{t`납품 조건`}</dt>
              <dd>{h.deliveryTerms}</dd>
            </>
          )}
        </dl>
        {c.clauses.map((cl) => (
          <section key={cl.key} className="contract-clause">
            <h3>{t`제${cl.no}조 (${cl.title})`}</h3>
            <p>{cl.text}</p>
          </section>
        ))}
        <div className="contract-sign grid-2">
          {(['buyer', 'supplier'] as const).map((party) => {
            const s = c.signatures.find((x) => x.party === party);
            return (
              <div key={party}>
                <div className="small muted">{party === 'buyer' ? t`갑` : t`을`}</div>
                <strong>{party === 'buyer' ? c.buyerName : h.supplierName}</strong>
                {party === 'supplier' && (
                  <div className="small">
                    {t`사업자등록번호 ${bizNo(h.supplierBizRegNo)}`}
                    {h.supplierCeo ? t` · 대표 ${h.supplierCeo}` : ''}
                  </div>
                )}
                <div className="small">
                  {s ? (
                    t`서명 ${s.signerName}${s.signerTitle ? ` (${s.signerTitle})` : ''} · ${fmtDateTime(s.signedAt)}`
                  ) : (
                    <span className="muted">{t`서명 전`}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="small muted mono contract-hash">{t`본문 v${c.versionNo} · SHA-256 ${c.sha256}`}</p>
      </article>

      {c.canSign && mode === 'none' && (
        <div className="row no-print" style={{ marginTop: 16 }}>
          <button type="button" className="btn primary" onClick={() => setMode('sign')}>
            {t`서명하기`}
          </button>
          <button type="button" className="btn" onClick={() => setMode('changes')}>
            {tx('action')`수정 요청`}
          </button>
        </div>
      )}
      {mode === 'sign' && (
        <SignForm
          c={c}
          busy={busy}
          onCancel={() => setMode('none')}
          onSign={(signerName, signerTitle) =>
            run(
              () =>
                api.post<Contract>(`/contracts/${c.id}/sign`, {
                  versionNo: c.versionNo,
                  sha256: c.sha256,
                  signerName,
                  signerTitle: signerTitle || undefined,
                  agree: true,
                }),
              t`서명했습니다. 계약이 체결되었습니다.`,
            )
          }
        />
      )}
      {mode === 'changes' && (
        <ChangesForm
          c={c}
          busy={busy}
          onCancel={() => setMode('none')}
          onSend={(comments) =>
            run(
              () => api.post<Contract>(`/contracts/${c.id}/changes`, { versionNo: c.versionNo, comments }),
              t`수정 요청을 보냈습니다.`,
            )
          }
        />
      )}

      {c.comments.length > 0 && (
        <div className="card card-pad no-print" style={{ marginTop: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`의견`}</h2>
          {c.comments.map((m) => (
            <div key={m.id} className="qa">
              <div className="small muted">
                {m.party === 'supplier' ? t`우리 회사` : c.buyerName} · {m.author ?? '-'} · v{m.versionNo} ·{' '}
                {fmtDateTime(m.createdAt)}
                {m.clauseTitle ? ` · ${m.clauseTitle}` : ''}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function SignForm({
  c,
  busy,
  onSign,
  onCancel,
}: {
  c: Contract;
  busy: boolean;
  onSign: (name: string, title: string) => void;
  onCancel: () => void;
}) {
  const [agree, setAgree] = useState(false);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    onSign(name.trim(), title.trim());
  }
  return (
    <form className="card card-pad no-print" style={{ marginTop: 16, maxWidth: 640 }} onSubmit={submit}>
      <h2 style={{ marginTop: 0 }}>{t`전자 서명`}</h2>
      <p className="small">
        {t`서명하면 위 본문(v${c.versionNo})으로 계약이 체결됩니다. 서명자 이름, 시각, 접속 정보와 본문 해시가 기록되며 본문은 이후 바뀌지 않습니다.`}
      </p>
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <label>
          {t`서명자 이름`}
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            minLength={2}
          />
        </label>
        <label>
          {t`직책 (선택)`}
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t`대표이사`}
          />
        </label>
      </div>
      <label className="consent">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>
          {t`본문 전체를 읽었으며, ${c.header.supplierName}을(를) 대표하여 이 계약에 동의하고 전자적 방식으로 서명합니다.`}
        </span>
      </label>
      <div className="row" style={{ marginTop: 12 }}>
        <button type="submit" className="btn primary" disabled={busy || !agree || name.trim().length < 2}>
          {t`서명하고 체결`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {tx('action')`취소`}
        </button>
      </div>
    </form>
  );
}

function ChangesForm({
  c,
  busy,
  onSend,
  onCancel,
}: {
  c: Contract;
  busy: boolean;
  onSend: (comments: Array<{ clauseKey: string | null; body: string }>) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<Array<{ clauseKey: string; body: string }>>([{ clauseKey: '', body: '' }]);
  const filled = rows.filter((r) => r.body.trim().length >= 2);
  return (
    <div className="card card-pad no-print" style={{ marginTop: 16, maxWidth: 820 }}>
      <h2 style={{ marginTop: 0 }}>{tx('action')`수정 요청`}</h2>
      <p className="small">{t`고쳐야 할 조항과 요청 내용을 적어 주세요. 발주사가 본문을 고쳐 다시 보냅니다.`}</p>
      {rows.map((r, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: editable rows without ids
        <div key={i} className="form" style={{ gridTemplateColumns: '220px 1fr auto', alignItems: 'start' }}>
          <select
            className="input"
            aria-label={t`조항`}
            value={r.clauseKey}
            onChange={(e) =>
              setRows((rs) => rs.map((x, j) => (j === i ? { ...x, clauseKey: e.target.value } : x)))
            }
          >
            <option value="">{t`계약 전체`}</option>
            {c.clauses.map((cl) => (
              <option key={cl.key} value={cl.key}>
                {t`제${cl.no}조 ${cl.title}`}
              </option>
            ))}
          </select>
          <textarea
            className="input"
            aria-label={t`요청 내용`}
            rows={2}
            value={r.body}
            onChange={(e) =>
              setRows((rs) => rs.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))
            }
            placeholder={t`예: 하자 보증기간을 1년에서 6개월로 조정 요청`}
          />
          {rows.length > 1 && (
            <button
              type="button"
              className="btn sm"
              onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
            >
              {t`삭제`}
            </button>
          )}
        </div>
      ))}
      <div className="row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn sm"
          onClick={() => setRows((rs) => [...rs, { clauseKey: '', body: '' }])}
        >
          {t`항목 추가`}
        </button>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          {tx('action')`취소`}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy || filled.length === 0}
          onClick={() => onSend(filled.map((r) => ({ clauseKey: r.clauseKey || null, body: r.body.trim() })))}
        >
          {t`수정 요청 보내기 (${filled.length}건)`}
        </button>
      </div>
    </div>
  );
}
