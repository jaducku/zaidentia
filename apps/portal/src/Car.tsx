import { t } from '@zaidentia/shared/i18n';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { type FormEvent, useEffect, useRef, useState } from 'react';

const api = createApi('portal');

type Status =
  | 'draft'
  | 'issued'
  | 'plan_submitted'
  | 'in_progress'
  | 'completion_submitted'
  | 'closed'
  | 'cancelled';

interface Row {
  id: string;
  code: string;
  title: string;
  sourceLabel: string;
  severity: 'critical' | 'major' | 'minor';
  severityLabel: string;
  status: Status;
  statusLabel: string;
  actionNeeded: boolean;
  dueDate: string | null;
  overdueDays: number | null;
  issuedAt: string | null;
}

interface Attachment {
  id: string;
  fileId: string;
  name: string;
  size: number;
  contentType: string;
  party: 'buyer' | 'supplier';
  responseId: string | null;
  createdAt: string;
}

interface Response {
  id: string;
  kind: 'plan' | 'completion';
  kindLabel: string;
  round: number;
  content: {
    containment?: string | null;
    rootCause?: string | null;
    correctiveAction?: string | null;
    preventiveAction?: string | null;
    owner?: string | null;
    targetDate?: string | null;
    result?: string | null;
  };
  submittedBy: string | null;
  submittedAt: string;
  decision: 'accepted' | 'rejected' | null;
  reviewComment: string | null;
  reviewedAt: string | null;
  attachments: Attachment[];
}

interface Car extends Omit<Row, 'actionNeeded'> {
  description: string;
  findings: Array<{ title: string; detail: string | null; criterionKey: string | null }>;
  responseDueDate: string | null;
  completionDueDate: string | null;
  closedAt: string | null;
  closeComment: string | null;
  cancelReason: string | null;
  evaluation: { cycleName: string; grade: string | null } | null;
  responses: Response[];
  drafts: Attachment[];
  canPlan: boolean;
  canComplete: boolean;
}

const TONE: Record<Status, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  draft: 'neutral',
  issued: 'warn',
  plan_submitted: 'info',
  in_progress: 'warn',
  completion_submitted: 'info',
  closed: 'ok',
  cancelled: 'neutral',
};
const SEVERITY_TONE: Record<Row['severity'], 'bad' | 'warn' | 'neutral'> = {
  critical: 'bad',
  major: 'warn',
  minor: 'neutral',
};
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`);
const kb = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`;
const fileUrl = (carId: string, fileId: string) => `/portal/api/car/${carId}/files/${fileId}`;

async function send<T>(method: 'POST' | 'DELETE', path: string, body?: FormData): Promise<T> {
  const res = await fetch(`/portal/api${path}`, { method, credentials: 'same-origin', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? t`요청 실패 (${res.status})`);
  return data as T;
}

/** Corrective action requests: answer with an improvement plan, then a completion report. */
export function CarPage({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  return openId ? <CarView id={openId} onBack={() => onOpen(null)} /> : <CarList onOpen={onOpen} />;
}

function CarList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: Row[] }>('/car'));
  const rows = list.data?.items ?? [];
  const waiting = rows.filter((r) => r.actionNeeded).length;
  return (
    <>
      <PageHead
        title={t`시정조치`}
        description={t`발주사가 요청한 시정조치(CAR)입니다. 원인과 개선 계획을 회신하고, 조치를 마치면 증빙과 함께 완료를 보고하세요.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {waiting > 0 && <div className="notice">{t`회신이 필요한 시정조치가 ${waiting}건 있습니다.`}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`번호`}</th>
              <th>{t`제목`}</th>
              <th>{t`중요도`}</th>
              <th>{t`상태`}</th>
              <th>{t`기한`}</th>
              <th>{t`요청일`}</th>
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
                  <div className="small muted">{r.sourceLabel}</div>
                </td>
                <td>
                  <Badge tone={SEVERITY_TONE[r.severity]}>{r.severityLabel}</Badge>
                </td>
                <td>
                  <Badge tone={TONE[r.status]}>{r.statusLabel}</Badge>
                </td>
                <td className="small">
                  {r.dueDate ?? '-'}
                  {r.overdueDays ? (
                    <span style={{ color: 'var(--bad-fg)' }}> {t`· ${r.overdueDays}일 지남`}</span>
                  ) : (
                    ''
                  )}
                </td>
                <td className="small">{r.issuedAt ? fmtDateTime(r.issuedAt) : '-'}</td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  {t`받은 시정조치 요청이 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CarView({ id, onBack }: { id: string; onBack: () => void }) {
  const first = useLoad(() => api.get<Car>(`/car/${id}`), [id]);
  const [car, setCar] = useState<Car | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (first.data) setCar(first.data);
  }, [first.data]);
  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!car) return <div className="muted">{t`불러오는 중…`}</div>;
  const reload = async () => setCar(await api.get<Car>(`/car/${car.id}`));
  const lastPlan = [...car.responses].reverse().find((r) => r.kind === 'plan');

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 시정조치 목록`}
        </button>
      </div>
      <PageHead
        title={car.title}
        description={`${car.code} · ${car.sourceLabel}${car.evaluation ? ` ${t`(${car.evaluation.cycleName}, ${car.evaluation.grade ?? '-'} 등급)`}` : ''}`}
        actions={
          <>
            <Badge tone={SEVERITY_TONE[car.severity]}>{car.severityLabel}</Badge>{' '}
            <Badge tone={TONE[car.status]}>{car.statusLabel}</Badge>
          </>
        }
      />
      {notice && <div className="notice success">{notice}</div>}
      {car.overdueDays && (
        <div className="notice error">
          {t`기한(${car.dueDate})이 ${car.overdueDays}일 지났습니다. 가능한 빨리 회신해 주세요.`}
        </div>
      )}
      {car.status === 'plan_submitted' && (
        <div className="notice">
          {t`개선 계획을 제출했습니다. 발주사가 검토한 뒤 메일로 결과를 알려 드립니다.`}
        </div>
      )}
      {car.status === 'completion_submitted' && (
        <div className="notice">
          {t`완료 보고를 제출했습니다. 발주사가 검토한 뒤 메일로 결과를 알려 드립니다.`}
        </div>
      )}
      {car.status === 'closed' && (
        <div className="notice success">
          {t`시정조치가 완료 처리되었습니다${car.closedAt ? ` (${fmtDateTime(car.closedAt)})` : ''}.${car.closeComment ? ` ${car.closeComment}` : ''}`}
        </div>
      )}
      {car.status === 'cancelled' && (
        <div className="notice">{t`발주사가 요청을 취소했습니다. ${car.cancelReason ?? ''}`}</div>
      )}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>{t`요청 내용`}</h2>
        <dl className="kv">
          <dt>{t`회신 기한`}</dt>
          <dd>{car.responseDueDate ?? '-'}</dd>
          {car.completionDueDate && (
            <>
              <dt>{t`완료 기한`}</dt>
              <dd>{car.completionDueDate}</dd>
            </>
          )}
        </dl>
        <div style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{car.description}</div>
        {car.findings.length > 0 && (
          <>
            <h3>{t`지적 사항`}</h3>
            <ol style={{ paddingLeft: 20, margin: 0 }}>
              {car.findings.map((f) => (
                <li key={`${f.criterionKey ?? ''}-${f.title}`} style={{ marginBottom: 6 }}>
                  <strong>{f.title}</strong>
                  {f.detail && <div className="small muted">{f.detail}</div>}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>

      {(car.canPlan || car.canComplete) && (
        <ResponseForm
          car={car}
          kind={car.canPlan ? 'plan' : 'completion'}
          lastPlan={lastPlan}
          onFiles={reload}
          onSubmitted={(next, msg) => {
            setCar(next);
            setNotice(msg);
          }}
        />
      )}

      {car.responses.length > 0 && (
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`회신 이력`}</h2>
          {[...car.responses].reverse().map((r) => (
            <div key={r.id} className="qa">
              <div className="small muted">
                {t`${r.kindLabel} ${r.round}차 · ${fmtDateTime(r.submittedAt)}${r.submittedBy ? ` · ${r.submittedBy}` : ''}`}{' '}
                {r.decision === 'accepted' && <Badge tone="ok">{t`승인`}</Badge>}
                {r.decision === 'rejected' && <Badge tone="bad">{t`반려`}</Badge>}
                {!r.decision && <Badge tone="info">{t`검토 중`}</Badge>}
              </div>
              <ResponseContent r={r} />
              {r.attachments.length > 0 && (
                <div className="small" style={{ marginTop: 6 }}>
                  {t`첨부:`}{' '}
                  {r.attachments.map((a, i) => (
                    <span key={a.id}>
                      {i > 0 && ', '}
                      <a href={fileUrl(car.id, a.fileId)} target="_blank" rel="noreferrer">
                        {a.name}
                      </a>
                    </span>
                  ))}
                </div>
              )}
              {r.reviewComment && (
                <div className="qa-reply">
                  <div className="small muted">{t`발주사 검토 의견 · ${fmtDateTime(r.reviewedAt)}`}</div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{r.reviewComment}</div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function ResponseContent({ r }: { r: Response }) {
  const c = r.content;
  if (r.kind === 'completion') return <div style={{ whiteSpace: 'pre-wrap' }}>{c.result}</div>;
  return (
    <dl className="kv">
      <dt>{t`긴급 조치`}</dt>
      <dd style={{ whiteSpace: 'pre-wrap' }}>{c.containment}</dd>
      <dt>{t`근본 원인`}</dt>
      <dd style={{ whiteSpace: 'pre-wrap' }}>{c.rootCause}</dd>
      <dt>{t`시정 조치`}</dt>
      <dd style={{ whiteSpace: 'pre-wrap' }}>{c.correctiveAction}</dd>
      {c.preventiveAction && (
        <>
          <dt>{t`재발 방지`}</dt>
          <dd style={{ whiteSpace: 'pre-wrap' }}>{c.preventiveAction}</dd>
        </>
      )}
      <dt>{t`담당자`}</dt>
      <dd>{c.owner}</dd>
      <dt>{t`완료 목표일`}</dt>
      <dd>{c.targetDate}</dd>
    </dl>
  );
}

function ResponseForm({
  car,
  kind,
  lastPlan,
  onFiles,
  onSubmitted,
}: {
  car: Car;
  kind: 'plan' | 'completion';
  lastPlan: Response | undefined;
  onFiles: () => Promise<void>;
  onSubmitted: (car: Car, message: string) => void;
}) {
  // A rejected plan is prefilled so the supplier can revise it instead of starting over.
  const prior = kind === 'plan' && lastPlan?.decision === 'rejected' ? lastPlan.content : {};
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    const body = new FormData();
    body.append('file', file);
    setBusy(true);
    setError(null);
    try {
      await send('POST', `/car/${car.id}/files`, body);
      if (fileRef.current) fileRef.current.value = '';
      await onFiles();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(a: Attachment) {
    setBusy(true);
    setError(null);
    try {
      await send('DELETE', `/car/${car.id}/attachments/${a.id}`);
      await onFiles();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const v = (k: string) => String(fd.get(k) ?? '').trim();
    const attachmentIds = car.drafts.map((a) => a.id);
    setBusy(true);
    setError(null);
    try {
      const next =
        kind === 'plan'
          ? await api.post<Car>(`/car/${car.id}/plan`, {
              containment: v('containment'),
              rootCause: v('rootCause'),
              correctiveAction: v('correctiveAction'),
              preventiveAction: v('preventiveAction') || null,
              owner: v('owner'),
              targetDate: v('targetDate'),
              attachmentIds,
            })
          : await api.post<Car>(`/car/${car.id}/completion`, { result: v('result'), attachmentIds });
      onSubmitted(next, kind === 'plan' ? t`개선 계획을 제출했습니다.` : t`완료 보고를 제출했습니다.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card card-pad" style={{ marginBottom: 16 }} onSubmit={submit}>
      <h2 style={{ marginTop: 0 }}>{kind === 'plan' ? t`개선 계획 회신` : t`완료 보고`}</h2>
      {kind === 'plan' && lastPlan?.decision === 'rejected' && (
        <div className="notice">
          {t`이전 계획이 반려되었습니다. 검토 의견을 반영해 고친 뒤 다시 제출해 주세요.${lastPlan.reviewComment ? ` (${lastPlan.reviewComment})` : ''}`}
        </div>
      )}
      {kind === 'completion' && (
        <p className="small muted">
          {t`승인된 계획에 따른 조치 결과와 효과 확인 내용을 적고, 개선 전후 사진·검사 성적서 등 증빙을 첨부하세요.`}
        </p>
      )}
      {error && <div className="notice error">{error}</div>}
      {kind === 'plan' ? (
        <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <label style={{ gridColumn: '1 / -1' }}>
            {t`긴급 조치 (봉쇄)`}
            <textarea
              className="input"
              name="containment"
              rows={3}
              required
              maxLength={4000}
              defaultValue={prior.containment ?? ''}
              placeholder={t`재고 선별, 출하 보류 등 당장 취한 조치`}
            />
          </label>
          <label style={{ gridColumn: '1 / -1' }}>
            {t`근본 원인`}
            <textarea
              className="input"
              name="rootCause"
              rows={3}
              required
              maxLength={4000}
              defaultValue={prior.rootCause ?? ''}
              placeholder={t`발생 원인과 유출 원인 (5-Why 등)`}
            />
          </label>
          <label style={{ gridColumn: '1 / -1' }}>
            {t`시정 조치`}
            <textarea
              className="input"
              name="correctiveAction"
              rows={3}
              required
              maxLength={4000}
              defaultValue={prior.correctiveAction ?? ''}
            />
          </label>
          <label style={{ gridColumn: '1 / -1' }}>
            {t`재발 방지 (선택)`}
            <textarea
              className="input"
              name="preventiveAction"
              rows={2}
              maxLength={4000}
              defaultValue={prior.preventiveAction ?? ''}
            />
          </label>
          <label>
            {t`담당자`}
            <input className="input" name="owner" required maxLength={100} defaultValue={prior.owner ?? ''} />
          </label>
          <label>
            {t`완료 목표일`}
            <input
              className="input"
              type="date"
              name="targetDate"
              required
              defaultValue={prior.targetDate ?? car.completionDueDate ?? ''}
            />
          </label>
        </div>
      ) : (
        <div className="form" style={{ gridTemplateColumns: '1fr' }}>
          <label>
            {t`조치 결과`}
            <textarea className="input" name="result" rows={6} required minLength={5} maxLength={8000} />
          </label>
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <div className="small muted">{t`첨부 (PDF, PNG, JPG · 제출할 때 함께 전송됩니다)`}</div>
        {car.drafts.map((a) => (
          <div key={a.id} className="row small" style={{ marginTop: 4 }}>
            <a href={fileUrl(car.id, a.fileId)} target="_blank" rel="noreferrer">
              {a.name}
            </a>
            <span className="muted">{kb(a.size)}</span>
            <button type="button" className="btn sm" disabled={busy} onClick={() => void remove(a)}>
              {t`삭제`}
            </button>
          </div>
        ))}
        <div className="row" style={{ marginTop: 6 }}>
          <input ref={fileRef} className="input" type="file" accept=".pdf,.png,.jpg,.jpeg" />
          <button type="button" className="btn sm" disabled={busy} onClick={() => void upload()}>
            {t`파일 올리기`}
          </button>
        </div>
      </div>

      <div className="row" style={{ marginTop: 14 }}>
        <span className="spacer" />
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? t`처리 중…` : kind === 'plan' ? t`개선 계획 제출` : t`완료 보고 제출`}
        </button>
      </div>
    </form>
  );
}
