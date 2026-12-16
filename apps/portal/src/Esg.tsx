import { msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { useEffect, useState } from 'react';

const api = createApi('portal');
type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`);
const kb = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`;

async function send<T>(method: 'POST' | 'DELETE', path: string, body?: FormData): Promise<T> {
  const res = await fetch(`/portal/api${path}`, { method, credentials: 'same-origin', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? t`요청 실패 (${res.status})`);
  return data as T;
}

type Status = 'requested' | 'draft' | 'submitted' | 'returned' | 'accepted' | 'expired';
const STATUS_TONE: Record<Status, Tone> = {
  requested: 'warn',
  draft: 'info',
  submitted: 'info',
  returned: 'bad',
  accepted: 'ok',
  expired: 'neutral',
};
type Metal = 'tin' | 'tantalum' | 'tungsten' | 'gold' | 'cobalt' | 'mica';
const METALS: Array<[Metal, string]> = [
  ['tin', msg('주석 (Sn)')],
  ['tantalum', msg('탄탈럼 (Ta)')],
  ['tungsten', msg('텅스텐 (W)')],
  ['gold', msg('금 (Au)')],
  ['cobalt', msg('코발트 (Co)')],
  ['mica', msg('운모 (Mica)')],
];
type SmelterStatus = 'conformant' | 'active' | 'non_conformant' | 'unknown';
const SMELTER_STATUSES: Array<[SmelterStatus, string]> = [
  ['conformant', msg('RMAP 적합')],
  ['active', msg('RMAP 심사중')],
  ['non_conformant', msg('미참여·부적합')],
  ['unknown', msg('확인 불가')],
];

interface Row {
  id: string;
  campaign: { code: string; name: string; dueDate: string | null; open: boolean };
  status: Status;
  statusLabel: string;
  score: number | null;
  rating: string | null;
  submittedAt: string | null;
  actionNeeded: boolean;
}
type Value = boolean | number | string | null;
interface Question {
  key: string;
  section: 'environment' | 'social' | 'governance';
  text: string;
  help?: string | null;
  type: 'yes_no' | 'choice' | 'number' | 'text';
  options?: Array<{ value: string; label: string; points: number }>;
  points: number;
  required: boolean;
  evidence: 'none' | 'optional' | 'on_yes' | 'required';
  answer: Value;
  comment: string | null;
  earned: number | null;
  files: Array<{ id: string; name: string; size: number; createdAt: string }>;
}
interface Smelter {
  metal: Metal;
  name: string;
  smelterId?: string | null;
  country?: string | null;
  status: SmelterStatus;
}
interface Minerals {
  metals: Metal[];
  policy?: boolean | null;
  smelters: Smelter[];
  note?: string | null;
}
interface Response {
  id: string;
  buyerName: string;
  campaign: { code: string; name: string; dueDate: string | null; message: string | null; status: string };
  questionnaire: { name: string; includeMinerals: boolean };
  status: Status;
  statusLabel: string;
  round: number;
  score: number | null;
  rating: string | null;
  sectionScores: Record<string, number | null> | null;
  sections: Array<{ key: string; label: string }>;
  questions: Question[];
  minerals: Minerals | null;
  missing: string[];
  submittedAt: string | null;
  reviewComment: string | null;
  canEdit: boolean;
}

export function EsgPage({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  return openId ? <EsgView id={openId} onBack={() => onOpen(null)} /> : <EsgList onOpen={onOpen} />;
}

function EsgList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: Row[] }>('/esg'));
  const rows = list.data?.items ?? [];
  const waiting = rows.filter((r) => r.actionNeeded).length;
  return (
    <>
      <PageHead
        title={t`ESG 자가진단`}
        description={t`발주사가 요청한 환경·사회·지배구조 자가진단과 분쟁광물 신고입니다. 답하고 증빙을 올린 뒤 제출하세요.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {waiting > 0 && <div className="notice">{t`응답이 필요한 자가진단이 ${waiting}건 있습니다.`}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`번호`}</th>
              <th>{t`자가진단`}</th>
              <th>{t`상태`}</th>
              <th>{t`점수`}</th>
              <th>{t`기한`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono small">{r.campaign.code}</td>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(r.id)}>
                    {r.campaign.name}
                  </button>
                </td>
                <td>
                  <Badge tone={r.actionNeeded ? 'warn' : STATUS_TONE[r.status]}>{r.statusLabel}</Badge>
                </td>
                <td className="small">{r.score !== null ? t`${r.score}점 (${r.rating})` : '-'}</td>
                <td className="small">{r.campaign.dueDate ?? '-'}</td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  {t`받은 자가진단 요청이 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

type Answers = Record<string, { value: Value; comment: string | null }>;
const toAnswers = (r: Response): Answers =>
  Object.fromEntries(r.questions.map((q) => [q.key, { value: q.answer, comment: q.comment }]));

function EsgView({ id, onBack }: { id: string; onBack: () => void }) {
  const first = useLoad(() => api.get<Response>(`/esg/${id}`), [id]);
  const [r, setR] = useState<Response | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [minerals, setMinerals] = useState<Minerals | null>(null);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (first.data) {
      setR(first.data);
      setAnswers(toAnswers(first.data));
      setMinerals(first.data.minerals);
    }
  }, [first.data]);
  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!r) return <div className="muted">{t`불러오는 중…`}</div>;

  async function run(fn: () => Promise<Response>, done?: string, reset = false) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await fn();
      setR(next);
      if (reset) {
        setAnswers(toAnswers(next));
        setMinerals(next.minerals);
        setDirty(false);
      }
      if (done) setNotice(done);
      return next;
    } catch (err) {
      setError(errorText(err));
      return null;
    } finally {
      setBusy(false);
    }
  }
  const body = () => ({
    answers: Object.fromEntries(
      Object.entries(answers).map(([k, a]) => [k, { value: a.value, comment: a.comment || null }]),
    ),
    ...(r.questionnaire.includeMinerals && minerals ? { minerals } : {}),
  });
  const save = () => run(() => api.put<Response>(`/esg/${r.id}`, body()), t`임시 저장했습니다.`, true);
  const submit = () =>
    run(
      async () => {
        await api.put<Response>(`/esg/${r.id}`, body());
        return api.post<Response>(`/esg/${r.id}/submit`, {});
      },
      t`제출했습니다. 발주사가 검토한 뒤 메일로 알려 드립니다.`,
      true,
    );
  const upload = (key: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return run(() => send<Response>('POST', `/esg/${r.id}/questions/${key}/files`, form));
  };
  const set = (key: string, patch: Partial<{ value: Value; comment: string | null }>) => {
    setAnswers((a) => ({ ...a, [key]: { value: null, comment: null, ...a[key], ...patch } }));
    setDirty(true);
  };
  const editable = r.canEdit;
  const answered = r.questions.filter((q) => {
    const v = answers[q.key]?.value;
    return v !== null && v !== undefined && v !== '';
  }).length;

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 자가진단 목록`}
        </button>
      </div>
      <PageHead
        title={r.campaign.name}
        description={`${r.campaign.code} · ${r.buyerName} · ${r.questionnaire.name}${r.campaign.dueDate ? t` · 기한 ${r.campaign.dueDate}` : ''}`}
        actions={
          <>
            <Badge tone={STATUS_TONE[r.status]}>{r.statusLabel}</Badge>
            {r.round > 1 && <span className="small muted"> {t`${r.round}차`}</span>}
          </>
        }
      />
      {notice && <div className="notice success">{notice}</div>}
      {error && <div className="notice error">{error}</div>}
      {r.status === 'returned' && r.reviewComment && (
        <div className="notice error">{t`발주사 보완 요청: ${r.reviewComment}`}</div>
      )}
      {r.status === 'submitted' && (
        <div className="notice">{t`${fmtDateTime(r.submittedAt)}에 제출했습니다. 발주사가 검토 중입니다.`}</div>
      )}
      {r.status === 'accepted' && (
        <div className="notice success">
          {t`확정되었습니다. 점수 ${r.score}점 (${r.rating}등급)`}
          {r.sectionScores &&
            ` · ${r.sections.map((s) => `${s.label.split(' ')[0]} ${r.sectionScores?.[s.key] ?? '-'}`).join(' · ')}`}
          {r.reviewComment ? t` · 의견: ${r.reviewComment}` : ''}
        </div>
      )}
      {r.status === 'expired' && (
        <div className="notice">{t`기한이 마감되어 더 이상 응답할 수 없습니다.`}</div>
      )}
      {r.campaign.message && editable && <div className="notice">{r.campaign.message}</div>}

      {r.sections.map((s) => {
        const qs = r.questions.filter((q) => q.section === s.key);
        if (!qs.length) return null;
        return (
          <div key={s.key} className="card card-pad" style={{ marginBottom: 16 }}>
            <h2 style={{ marginTop: 0 }}>{s.label}</h2>
            {qs.map((q) => {
              const a = answers[q.key] ?? { value: null, comment: null };
              const needsFile = q.evidence === 'required' || (q.evidence === 'on_yes' && a.value === true);
              return (
                <div key={q.key} className="qa" style={{ marginBottom: 14 }}>
                  <div>
                    <span className="mono small muted">{q.key}</span> {q.text}
                    {q.required && <span style={{ color: 'var(--bad-fg)' }}> *</span>}
                  </div>
                  {q.help && <div className="small muted">{q.help}</div>}
                  <div className="row" style={{ marginTop: 6, flexWrap: 'wrap' }}>
                    {q.type === 'yes_no' && (
                      <div className="row">
                        {[
                          [true, t`예`],
                          [false, t`아니오`],
                        ].map(([v, label]) => (
                          <button
                            key={String(v)}
                            type="button"
                            className={`btn sm${a.value === v ? ' primary' : ''}`}
                            aria-pressed={a.value === v}
                            disabled={!editable || busy}
                            onClick={() => set(q.key, { value: v as boolean })}
                          >
                            {label as string}
                          </button>
                        ))}
                      </div>
                    )}
                    {q.type === 'choice' && (
                      <select
                        className="input"
                        aria-label={t`${q.key} 응답`}
                        value={(a.value as string) ?? ''}
                        disabled={!editable || busy}
                        onChange={(e) => set(q.key, { value: e.target.value || null })}
                      >
                        <option value="">{t`선택하세요`}</option>
                        {q.options?.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {q.type === 'number' && (
                      <input
                        className="input"
                        type="number"
                        aria-label={t`${q.key} 응답`}
                        value={a.value === null || a.value === undefined ? '' : String(a.value)}
                        disabled={!editable || busy}
                        onChange={(e) =>
                          set(q.key, { value: e.target.value === '' ? null : Number(e.target.value) })
                        }
                        style={{ width: 160 }}
                      />
                    )}
                    {q.type === 'text' && (
                      <textarea
                        className="input"
                        rows={2}
                        aria-label={t`${q.key} 응답`}
                        value={(a.value as string) ?? ''}
                        disabled={!editable || busy}
                        onChange={(e) => set(q.key, { value: e.target.value || null })}
                        style={{ width: '100%' }}
                      />
                    )}
                    {q.type !== 'text' && (
                      <input
                        className="input"
                        aria-label={t`${q.key} 의견`}
                        placeholder={t`의견 (선택)`}
                        value={a.comment ?? ''}
                        disabled={!editable || busy}
                        onChange={(e) => set(q.key, { comment: e.target.value })}
                        style={{ flex: 1, minWidth: 200 }}
                      />
                    )}
                    {r.status === 'accepted' && q.points > 0 && (
                      <span className="small muted">{t`${q.earned ?? 0}/${q.points}점`}</span>
                    )}
                  </div>
                  {q.evidence !== 'none' && (
                    <div style={{ marginTop: 6 }}>
                      {q.files.map((f) => (
                        <div key={f.id} className="small">
                          <a href={`/portal/api/esg/${r.id}/files/${f.id}`} target="_blank" rel="noreferrer">
                            {f.name}
                          </a>{' '}
                          <span className="muted">{kb(f.size)}</span>
                          {editable && (
                            <button
                              type="button"
                              className="btn sm"
                              style={{ marginLeft: 6 }}
                              disabled={busy}
                              aria-label={t`${f.name} 삭제`}
                              onClick={() =>
                                void run(() => send<Response>('DELETE', `/esg/${r.id}/files/${f.id}`))
                              }
                            >
                              {t`삭제`}
                            </button>
                          )}
                        </div>
                      ))}
                      {editable && (
                        <label className="btn sm" style={{ marginTop: 4, display: 'inline-block' }}>
                          {needsFile ? t`증빙 올리기 (필수)` : t`증빙 올리기`}
                          <input
                            type="file"
                            hidden
                            accept=".pdf,.png,.jpg,.jpeg,.xlsx"
                            aria-label={t`${q.key} 증빙`}
                            disabled={busy}
                            onChange={(ev) => {
                              const f = ev.target.files?.[0];
                              ev.target.value = '';
                              if (f) void upload(q.key, f);
                            }}
                          />
                        </label>
                      )}
                      {editable && needsFile && q.files.length === 0 && (
                        <span className="small" style={{ color: 'var(--warn-fg)', marginLeft: 8 }}>
                          {t`증빙 파일이 필요합니다`}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}

      {r.questionnaire.includeMinerals && (
        <MineralsCard
          value={minerals}
          editable={editable}
          busy={busy}
          onChange={(m) => {
            setMinerals(m);
            setDirty(true);
          }}
        />
      )}

      {editable && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{tx('action')`제출`}</h2>
          <p className="small muted">
            {t`${answered}/${r.questions.length}문항 응답`}
            {dirty ? t` · 저장하지 않은 변경이 있습니다` : ''}
          </p>
          {r.missing.length > 0 && !dirty && (
            <p className="small" style={{ color: 'var(--warn-fg)' }}>
              {t`남은 항목: ${r.missing.join(', ')}`}
            </p>
          )}
          <div className="row">
            <button type="button" className="btn" disabled={busy || !dirty} onClick={() => void save()}>
              {t`임시 저장`}
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void submit()}>
              {tx('action')`제출`}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function MineralsCard({
  value,
  editable,
  busy,
  onChange,
}: {
  value: Minerals | null;
  editable: boolean;
  busy: boolean;
  onChange: (m: Minerals) => void;
}) {
  const m: Minerals = value ?? { metals: [], policy: null, smelters: [], note: null };
  const [draft, setDraft] = useState<Smelter>({
    metal: 'tin',
    name: '',
    smelterId: '',
    country: '',
    status: 'unknown',
  });
  const toggle = (metal: Metal) => {
    const metals = m.metals.includes(metal) ? m.metals.filter((x) => x !== metal) : [...m.metals, metal];
    onChange({ ...m, metals, smelters: m.smelters.filter((s) => metals.includes(s.metal)) });
  };
  const label = (metal: string) => tr(METALS.find(([k]) => k === metal)?.[1] ?? metal);
  const statusLabel = (s: string) => tr(SMELTER_STATUSES.find(([k]) => k === s)?.[1] ?? s);
  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <h2 style={{ marginTop: 0 }}>{t`분쟁광물 신고`}</h2>
      <p className="small muted">
        {t`납품 제품에 들어가는 광물과, 그 광물을 정련한 제련소를 적어 주세요 (CMRT·EMRT 기준). 제련소를 모르면 “확인 불가”로 등록하세요.`}
      </p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label className="row small">
          <input
            type="checkbox"
            checked={value !== null && m.metals.length === 0}
            disabled={!editable || busy}
            onChange={(e) =>
              e.target.checked &&
              onChange({ metals: [], policy: m.policy ?? null, smelters: [], note: m.note ?? null })
            }
          />
          {t`사용하는 광물 없음`}
        </label>
        {METALS.map(([k, l]) => (
          <label key={k} className="row small">
            <input
              type="checkbox"
              checked={m.metals.includes(k)}
              disabled={!editable || busy}
              onChange={() => toggle(k)}
            />
            {tr(l)}
          </label>
        ))}
      </div>
      <div className="row small" style={{ marginTop: 8 }}>
        {t`책임 있는 광물 조달 정책:`}
        {[
          [true, t`있음`],
          [false, t`없음`],
        ].map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            className={`btn sm${m.policy === v ? ' primary' : ''}`}
            aria-pressed={m.policy === v}
            disabled={!editable || busy}
            onClick={() => onChange({ ...m, policy: v as boolean })}
          >
            {l as string}
          </button>
        ))}
      </div>
      {(m.smelters.length > 0 || (editable && m.metals.length > 0)) && (
        <table style={{ marginTop: 12 }}>
          <thead>
            <tr>
              <th>{t`광물`}</th>
              <th>{t`제련소`}</th>
              <th>{t`제련소 ID`}</th>
              <th>{t`국가`}</th>
              <th>{t`RMAP 상태`}</th>
              {editable && <th />}
            </tr>
          </thead>
          <tbody>
            {m.smelters.map((s, i) => (
              <tr key={`${s.metal}-${s.name}-${s.smelterId ?? ''}`}>
                <td className="small">{label(s.metal)}</td>
                <td>{s.name}</td>
                <td className="mono small">{s.smelterId || '-'}</td>
                <td className="small">{s.country || '-'}</td>
                <td className="small">{statusLabel(s.status)}</td>
                {editable && (
                  <td>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={busy}
                      aria-label={t`${s.name} 삭제`}
                      onClick={() => onChange({ ...m, smelters: m.smelters.filter((_, j) => j !== i) })}
                    >
                      {t`삭제`}
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {editable && m.metals.length > 0 && (
              <tr>
                <td>
                  <select
                    className="input"
                    aria-label={t`광물`}
                    value={draft.metal}
                    onChange={(e) => setDraft({ ...draft, metal: e.target.value as Metal })}
                  >
                    {m.metals.map((k) => (
                      <option key={k} value={k}>
                        {label(k)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    className="input"
                    aria-label={t`제련소 이름`}
                    placeholder={t`제련소 이름`}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    className="input"
                    aria-label={t`제련소 ID`}
                    placeholder="CID000000"
                    value={draft.smelterId ?? ''}
                    onChange={(e) => setDraft({ ...draft, smelterId: e.target.value })}
                    style={{ width: 110 }}
                  />
                </td>
                <td>
                  <input
                    className="input"
                    aria-label={t`국가`}
                    placeholder={t`국가`}
                    value={draft.country ?? ''}
                    onChange={(e) => setDraft({ ...draft, country: e.target.value })}
                    style={{ width: 80 }}
                  />
                </td>
                <td>
                  <select
                    className="input"
                    aria-label={t`RMAP 상태`}
                    value={draft.status}
                    onChange={(e) => setDraft({ ...draft, status: e.target.value as SmelterStatus })}
                  >
                    {SMELTER_STATUSES.map(([k, l]) => (
                      <option key={k} value={k}>
                        {tr(l)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={busy || !draft.name.trim()}
                    onClick={() => {
                      const metal = m.metals.includes(draft.metal) ? draft.metal : m.metals[0]!;
                      onChange({
                        ...m,
                        smelters: [
                          ...m.smelters,
                          {
                            metal,
                            name: draft.name.trim(),
                            smelterId: draft.smelterId?.trim() || null,
                            country: draft.country?.trim() || null,
                            status: draft.status,
                          },
                        ],
                      });
                      setDraft({ ...draft, name: '', smelterId: '', country: '' });
                    }}
                  >
                    {t`추가`}
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      <textarea
        className="input"
        rows={2}
        style={{ width: '100%', marginTop: 8 }}
        aria-label={t`분쟁광물 비고`}
        placeholder={t`비고 (선택)`}
        value={m.note ?? ''}
        disabled={!editable || busy}
        onChange={(e) => onChange({ ...m, note: e.target.value || null })}
      />
    </div>
  );
}
