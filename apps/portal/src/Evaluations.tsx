import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { type FormEvent, useEffect, useState } from 'react';

const api = createApi('portal');

interface Row {
  id: string;
  cycleName: string;
  period: string;
  publishedAt: string;
  total: string | null;
  grade: string | null;
  gradeLabel: string | null;
  previousGrade: string | null;
  acknowledged: boolean;
  objectionOpen: boolean;
}

interface Area {
  area: string;
  label: string;
  weight: number;
  score: number | null;
  points: number;
}

interface Criterion {
  key: string;
  area: string;
  areaLabel: string;
  name: string;
  weight: number;
  unit: string | null;
  method: 'rating' | 'metric';
  value: number | null;
  rating: number | null;
  score: number | null;
  points: number | null;
  na: boolean;
  weak: boolean;
  adjusted: boolean;
}

interface Objection {
  id: string;
  criterionKey: string | null;
  criterionName: string | null;
  body: string;
  status: 'open' | 'accepted' | 'rejected';
  statusLabel: string;
  response: string | null;
  createdAt: string;
  respondedAt: string | null;
}

interface Scorecard {
  id: string;
  cycleName: string;
  period: string;
  publishedAt: string;
  total: string | null;
  grade: string | null;
  gradeLabel: string | null;
  consequence: string | null;
  previousGrade: string | null;
  previousScore: string | null;
  areas: Area[];
  criteria: Criterion[];
  grades: Array<{ grade: string; min: number; label: string; consequence: string | null }>;
  feedback: string | null;
  acknowledgedAt: string | null;
  objectionUntil: string;
  canObject: boolean;
  objections: Objection[];
  cars: Array<{ id: string; code: string; title: string; statusLabel: string; dueDate: string | null }>;
}

const OBJECTION_TONE: Record<Objection['status'], 'info' | 'ok' | 'neutral'> = {
  open: 'info',
  accepted: 'ok',
  rejected: 'neutral',
};
const fmtScore = (v: number | string | null) =>
  v === null ? '-' : Number(v).toLocaleString(intlLocale(), { maximumFractionDigits: 1 });
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`);

function gradeTone(
  grade: string | null,
  grades?: Scorecard['grades'],
): 'ok' | 'info' | 'warn' | 'bad' | 'neutral' {
  if (!grade) return 'neutral';
  if (!grades) return 'info';
  const i = grades.findIndex((g) => g.grade === grade);
  if (i === 0) return 'ok';
  if (i === grades.length - 1) return 'bad';
  return i >= grades.length - 2 ? 'warn' : 'info';
}

/** Published supplier evaluation results: scores, feedback, acknowledgement and objections. */
export function EvaluationsPage({
  openId,
  onOpen,
  onOpenCar,
}: {
  openId: string | null;
  onOpen: (id: string | null) => void;
  onOpenCar: (id: string) => void;
}) {
  return openId ? (
    <EvaluationView id={openId} onBack={() => onOpen(null)} onOpenCar={onOpenCar} />
  ) : (
    <EvaluationList onOpen={onOpen} />
  );
}

function EvaluationList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: Row[] }>('/evaluations'));
  const rows = list.data?.items ?? [];
  const unread = rows.filter((r) => !r.acknowledged).length;
  return (
    <>
      <PageHead
        title={t`평가 결과`}
        description={t`발주사가 확정한 정기 협력사 평가 결과입니다. 항목별 점수와 개선 의견을 확인하고, 이견이 있으면 기간 안에 이의를 신청할 수 있습니다.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {unread > 0 && <div className="notice">{t`아직 확인하지 않은 평가 결과가 ${unread}건 있습니다.`}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`평가`}</th>
              <th>{t`평가 기간`}</th>
              <th className="num">{t`종합 점수`}</th>
              <th>{t`등급`}</th>
              <th>{t`상태`}</th>
              <th>{t`확정일`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(r.id)}>
                    {r.cycleName}
                  </button>
                </td>
                <td className="small">{r.period}</td>
                <td className="num">{fmtScore(r.total)}</td>
                <td>
                  <Badge tone={gradeTone(r.grade)}>
                    {r.grade ?? '-'}
                    {r.gradeLabel ? ` ${r.gradeLabel}` : ''}
                  </Badge>
                  {r.previousGrade && r.previousGrade !== r.grade && (
                    <span className="small muted"> {t`(이전 ${r.previousGrade})`}</span>
                  )}
                </td>
                <td>
                  {r.objectionOpen ? (
                    <Badge tone="info">{t`이의 검토 중`}</Badge>
                  ) : r.acknowledged ? (
                    <Badge tone="ok">{t`확인함`}</Badge>
                  ) : (
                    <Badge tone="warn">{t`미확인`}</Badge>
                  )}
                </td>
                <td className="small">{fmtDateTime(r.publishedAt)}</td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  {t`확정된 평가 결과가 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function EvaluationView({
  id,
  onBack,
  onOpenCar,
}: {
  id: string;
  onBack: () => void;
  onOpenCar: (id: string) => void;
}) {
  const first = useLoad(() => api.get<Scorecard>(`/evaluations/${id}`), [id]);
  const [s, setS] = useState<Scorecard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [objecting, setObjecting] = useState(false);
  useEffect(() => {
    if (first.data) setS(first.data);
  }, [first.data]);
  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!s) return <div className="muted">{t`불러오는 중…`}</div>;

  async function run(fn: () => Promise<Scorecard>, done: string) {
    setBusy(true);
    setError(null);
    try {
      setS(await fn());
      setNotice(done);
      setObjecting(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const prev = s.previousScore !== null ? Number(s.total) - Number(s.previousScore) : null;
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 평가 목록`}
        </button>
      </div>
      <PageHead
        title={s.cycleName}
        description={t`평가 기간 ${s.period} · 확정 ${fmtDateTime(s.publishedAt)}`}
        actions={
          !s.acknowledgedAt && (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(
                  () => api.post<Scorecard>(`/evaluations/${s.id}/acknowledge`),
                  t`평가 결과를 확인했습니다.`,
                )
              }
            >
              {t`결과 확인`}
            </button>
          )
        }
      />
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}

      <div className="stats">
        <div className="card stat">
          <div className="label">{t`종합 점수`}</div>
          <div className="value">{fmtScore(s.total)}</div>
          {prev !== null && (
            <div className="small muted">
              {t`직전 평가 ${fmtScore(s.previousScore)} (${prev >= 0 ? '+' : ''}${fmtScore(prev)})`}
            </div>
          )}
        </div>
        <div className="card stat">
          <div className="label">{t`등급`}</div>
          <div className="value">
            {s.grade ?? '-'} <span className="small muted">{s.gradeLabel}</span>
          </div>
          {s.previousGrade && <div className="small muted">{t`직전 등급 ${s.previousGrade}`}</div>}
        </div>
        {s.areas.map((a) => (
          <div key={a.area} className="card stat">
            <div className="label">
              {a.label} <span className="muted">{t`· 비중 ${a.weight}%`}</span>
            </div>
            <div className="value">{fmtScore(a.score)}</div>
            <div className="meter" aria-hidden="true">
              <div style={{ width: `${Math.max(0, Math.min(100, a.score ?? 0))}%` }} />
            </div>
          </div>
        ))}
      </div>

      {s.consequence && <div className="notice">{t`${s.grade} 등급 적용 사항: ${s.consequence}`}</div>}
      {s.feedback && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`발주사 의견`}</h2>
          <div style={{ whiteSpace: 'pre-wrap' }}>{s.feedback}</div>
        </div>
      )}

      <div className="card" style={{ overflow: 'auto', marginBottom: 16 }}>
        <table>
          <thead>
            <tr>
              <th>{t`영역`}</th>
              <th>{t`항목`}</th>
              <th className="num">{t`비중`}</th>
              <th className="num">{t`실적·평점`}</th>
              <th className="num">{t`점수`}</th>
              <th className="num">{t`환산`}</th>
            </tr>
          </thead>
          <tbody>
            {s.criteria.map((c) => (
              <tr key={c.key} className={c.weak ? 'weak' : undefined}>
                <td className="small">{c.areaLabel}</td>
                <td>
                  <span className="mono small">{c.key}</span> {c.name}
                  {c.weak && (
                    <>
                      {' '}
                      <Badge tone="warn">{t`개선 필요`}</Badge>
                    </>
                  )}
                  {c.adjusted && <span className="small muted"> {t`· 조정됨`}</span>}
                </td>
                <td className="num">{c.weight}%</td>
                <td className="num small">
                  {c.na
                    ? t`해당 없음`
                    : c.method === 'rating'
                      ? c.rating !== null
                        ? `${fmtScore(c.rating)} / 5`
                        : '-'
                      : c.value !== null
                        ? `${fmtScore(c.value)}${c.unit ? ` ${c.unit}` : ''}`
                        : '-'}
                </td>
                <td className="num">{c.na ? '-' : fmtScore(c.score)}</td>
                <td className="num">{c.na ? '-' : fmtScore(c.points)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid-2" style={{ marginBottom: 16 }}>
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`등급 기준`}</h2>
          <dl className="kv">
            {s.grades.map((g) => (
              <div key={g.grade} style={{ display: 'contents' }}>
                <dt>
                  <Badge tone={gradeTone(g.grade, s.grades)}>{g.grade}</Badge>
                </dt>
                <dd>
                  {t`${g.min}점 이상 · ${g.label}`}
                  {g.consequence ? <span className="small muted"> — {g.consequence}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`시정조치 요청`}</h2>
          {s.cars.length === 0 ? (
            <div className="muted small">{t`이 평가로 받은 시정조치 요청이 없습니다.`}</div>
          ) : (
            s.cars.map((c) => (
              <div key={c.id} className="qa">
                <button type="button" className="link" onClick={() => onOpenCar(c.id)}>
                  {c.code} {c.title}
                </button>
                <div className="small muted">
                  {c.statusLabel}
                  {c.dueDate ? t` · 기한 ${c.dueDate}` : ''}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="card card-pad">
        <div className="row">
          <h2 style={{ margin: 0 }}>{t`이의신청`}</h2>
          <span className="spacer" />
          {s.canObject && !objecting && (
            <button type="button" className="btn" onClick={() => setObjecting(true)}>
              {t`이의신청`}
            </button>
          )}
        </div>
        <p className="small muted">
          {s.canObject
            ? t`${s.objectionUntil}까지 신청할 수 있습니다. 근거 자료가 있으면 내용에 함께 적어 주세요.`
            : s.objections.some((o) => o.status === 'open')
              ? t`발주사가 이의신청을 검토하고 있습니다. 답변이 등록되면 메일로 알려 드립니다.`
              : t`이의신청 기간(${s.objectionUntil}까지)이 지났거나 신청할 수 없는 평가입니다.`}
        </p>
        {objecting && (
          <ObjectionForm
            criteria={s.criteria}
            busy={busy}
            onCancel={() => setObjecting(false)}
            onSend={(criterionKey, body) =>
              run(
                () =>
                  api.post<Scorecard>(`/evaluations/${s.id}/objections`, {
                    criterionKey: criterionKey || null,
                    body,
                  }),
                t`이의신청을 보냈습니다.`,
              )
            }
          />
        )}
        {s.objections.map((o) => (
          <div key={o.id} className="qa">
            <div className="small muted">
              <Badge tone={OBJECTION_TONE[o.status]}>{o.statusLabel}</Badge> {fmtDateTime(o.createdAt)}
              {o.criterionKey ? ` · ${o.criterionKey} ${o.criterionName ?? ''}` : t` · 평가 전체`}
            </div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{o.body}</div>
            {o.response && (
              <div className="qa-reply">
                <div className="small muted">{t`발주사 답변 · ${fmtDateTime(o.respondedAt)}`}</div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{o.response}</div>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function ObjectionForm({
  criteria,
  busy,
  onSend,
  onCancel,
}: {
  criteria: Criterion[];
  busy: boolean;
  onSend: (criterionKey: string, body: string) => void;
  onCancel: () => void;
}) {
  const [key, setKey] = useState('');
  const [body, setBody] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    onSend(key, body.trim());
  }
  return (
    <form onSubmit={submit} style={{ marginBottom: 12 }}>
      <div className="form" style={{ gridTemplateColumns: '1fr' }}>
        <label>
          {t`대상 항목`}
          <select className="input" value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">{t`평가 전체`}</option>
            {criteria.map((c) => (
              <option key={c.key} value={c.key}>
                {c.key} {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t`내용 (5자 이상)`}
          <textarea
            className="input"
            rows={5}
            required
            minLength={5}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t`이의 사유와 근거(실적 자료, 기간 등)를 적어 주세요.`}
          />
        </label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          {tx('action')`취소`}
        </button>
        <button type="submit" className="btn primary" disabled={busy || body.trim().length < 5}>
          {busy ? t`보내는 중…` : t`이의신청 보내기`}
        </button>
      </div>
    </form>
  );
}
