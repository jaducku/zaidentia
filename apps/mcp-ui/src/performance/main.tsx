import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { createContext, StrictMode, useContext, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { Badge, Field, Loading, Pager, ReasonConfirm } from '../shared/ui.js';
import '../shared/styles.css';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type CycleStatus = 'draft' | 'scoring' | 'review' | 'approving' | 'published' | 'cancelled';
type CarStatus =
  | 'draft'
  | 'issued'
  | 'plan_submitted'
  | 'in_progress'
  | 'completion_submitted'
  | 'closed'
  | 'cancelled';

interface Criterion {
  key: string;
  area: string;
  areaLabel: string;
  name: string;
  description: string | null;
  weight: number;
  method: 'rating' | 'metric';
  source: string | null;
  sourceLabel: string | null;
  unit: string | null;
  higherIsBetter: boolean;
  bands: Array<{ at: number; score: number }>;
  elseScore: number;
  needsEvaluator: boolean;
}
interface Grade {
  grade: string;
  min: number;
  label: string;
  consequence: string | null;
}
interface Template {
  id: string;
  code: string;
  name: string;
  description: string | null;
  criteria: Criterion[];
  areas: Array<{ area: string; label: string; weight: number }>;
  grades: Grade[];
  carGrades: string[];
  active: boolean;
  revision: number;
}
interface Supplier {
  id: string;
  code: string;
  name: string;
}
interface CycleSummary {
  id: string;
  code: string;
  name: string;
  status: CycleStatus;
  statusLabel: string;
  template: { code: string; revision: number };
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  overdue: boolean;
  supplierCount: number;
  progress: { entered: number; expected: number; percent: number };
  owner: string | null;
  publishedAt: string | null;
}
interface CycleDetail extends CycleSummary {
  criteria: Criterion[];
  grades: Grade[];
  carGrades: string[];
  objectionDays: number;
  objectionUntil: string | null;
  evaluators: Array<{
    area: string;
    areaLabel: string;
    needed: boolean;
    users: Array<{ id: string; name: string; email: string; entered: number; expected: number }>;
  }>;
  scorecards: Array<{
    id: string;
    supplier: Supplier;
    total: number | null;
    grade: string | null;
    rank: number | null;
    previousGrade: string | null;
    complete: boolean;
    missing: number;
    areas: Record<string, number | null>;
    weak: number;
    openObjections: number;
    cars: number;
  }>;
  gradeCounts: Record<string, number>;
  average: number | null;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  cancelReason: string | null;
  warnings: string[];
  myAreas: string[];
  can: { edit: boolean; start: boolean; close: boolean; submit: boolean; cancel: boolean; score: boolean };
}
interface Entry {
  rating: number | null;
  value: number | null;
  na: boolean;
  comment: string | null;
}
interface Sheet {
  cycle: CycleSummary;
  areas: string[];
  criteria: Criterion[];
  rows: Array<{ scorecardId: string; supplier: Supplier; entries: Record<string, Entry>; done: number }>;
  progress: { entered: number; expected: number };
  editable: boolean;
}
interface CarSummary {
  id: string;
  code: string;
  title: string;
  supplier: Supplier;
  sourceLabel: string;
  severity: 'minor' | 'major' | 'critical';
  severityLabel: string;
  status: CarStatus;
  statusLabel: string;
  dueDate: string | null;
  overdueDays: number | null;
  owner: string | null;
  evaluation: { scorecardId: string; cycleCode: string; cycleName: string; grade: string | null } | null;
}
interface Scorecard {
  id: string;
  cycle: {
    id: string;
    code: string;
    name: string;
    status: CycleStatus;
    statusLabel: string;
    periodStart: string;
    periodEnd: string;
  };
  supplier: Supplier;
  total: number | null;
  grade: string | null;
  gradeLabel: string | null;
  consequence: string | null;
  rank: number | null;
  of: number;
  previousGrade: string | null;
  previousScore: number | null;
  complete: boolean;
  areas: Array<{ area: string; label: string; weight: number; score: number | null; points: number }>;
  criteria: Array<{
    key: string;
    areaLabel: string;
    name: string;
    weight: number;
    method: 'rating' | 'metric';
    unit: string | null;
    value: number | null;
    valueDetail: string | null;
    rating: number | null;
    score: number | null;
    points: number | null;
    na: boolean;
    origin: 'auto' | 'evaluators' | 'adjusted' | 'missing';
    weak: boolean;
    adjustment: {
      score: number | null;
      na: boolean;
      reason: string;
      by: string;
      at: string;
      from: number | null;
    } | null;
    evaluations: Array<{
      evaluator: string;
      rating: number | null;
      value: number | null;
      na: boolean;
      comment: string | null;
    }>;
  }>;
  grades: Grade[];
  carGrades: string[];
  feedback: string | null;
  acknowledgedAt: string | null;
  objections: Array<{
    id: string;
    criterionKey: string | null;
    criterionName: string | null;
    body: string;
    status: 'open' | 'accepted' | 'rejected';
    statusLabel: string;
    response: string | null;
    createdAt: string;
  }>;
  cars: CarSummary[];
  history: Array<{
    cycleCode: string;
    cycleName: string;
    periodEnd: string;
    total: number | null;
    grade: string | null;
  }>;
  can: { feedback: boolean; adjust: boolean; createCar: boolean; resolve: boolean };
}
interface Attachment {
  id: string;
  fileId: string;
  name: string;
  size: number;
}
interface CarResponse {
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
  reviewedBy: string | null;
  attachments: Attachment[];
}
interface CarDetail extends CarSummary {
  description: string;
  findings: Array<{ title: string; detail: string | null; criterionKey: string | null }>;
  responseDueDate: string | null;
  completionDueDate: string | null;
  issuedAt: string | null;
  closedAt: string | null;
  closeComment: string | null;
  cancelReason: string | null;
  responses: CarResponse[];
  pending: CarResponse | null;
  can: { edit: boolean; issue: boolean; review: boolean; cancel: boolean; extend: boolean };
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'evaluation_templates'; templates: Template[] }
  | { kind: 'evaluation_template'; template: Template }
  | { kind: 'evaluation_cycles'; page: Page<CycleSummary>; query: Record<string, unknown> }
  | { kind: 'evaluation_cycle'; cycle: CycleDetail }
  | { kind: 'evaluation_sheet'; sheet: Sheet }
  | { kind: 'evaluation_scorecard'; scorecard: Scorecard }
  | { kind: 'car_list'; page: Page<CarSummary>; query: Record<string, unknown> }
  | { kind: 'car'; car: CarDetail }
  | { kind: 'car_attachment_link'; url: string; fileName: string; carId: string };

const CYCLE_TONE: Record<CycleStatus, Tone> = {
  draft: 'neutral',
  scoring: 'info',
  review: 'warn',
  approving: 'info',
  published: 'ok',
  cancelled: 'neutral',
};
const CAR_TONE: Record<CarStatus, Tone> = {
  draft: 'neutral',
  issued: 'warn',
  plan_submitted: 'info',
  in_progress: 'warn',
  completion_submitted: 'info',
  closed: 'ok',
  cancelled: 'neutral',
};
/** Label of a 5-point rating, in the current locale. */
const rating = (n: number): string =>
  [
    tx('rating')`매우 미흡`,
    tx('rating')`미흡`,
    tx('rating')`보통`,
    tx('rating')`우수`,
    tx('rating')`매우 우수`,
  ][n - 1] ?? '';
const pts = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Grade pill: the best grade is green, the CAR grades red, the rest neutral. */
function GradeBadge({
  grade,
  grades,
  carGrades,
}: {
  grade: string | null;
  grades?: Grade[];
  carGrades?: string[];
}) {
  if (!grade) return <span className="muted">-</span>;
  const best = grades?.length ? [...grades].sort((a, b) => b.min - a.min)[0]?.grade : undefined;
  const tone: Tone = carGrades?.includes(grade) ? 'bad' : grade === best ? 'ok' : 'neutral';
  return <Badge tone={tone}>{grade}</Badge>;
}

function Meter({ percent }: { percent: number }) {
  return (
    <span className="meter" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  );
}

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
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
      return true;
    } catch (err) {
      view.setError(errText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, go };
}

function PerformanceApp() {
  const view = useSrmView<ViewData>('performance');
  const { data, error } = view;
  const [notice, setNotice] = useState<string | null>(null);
  if (!data) return error ? <div className="app notice error">{error}</div> : <Loading />;
  return (
    <NoticeContext.Provider value={setNotice}>
      <main className="app">
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {notice && !error && <div className="notice success">{notice}</div>}
        {data.kind === 'evaluation_templates' && <TemplatesView templates={data.templates} view={view} />}
        {data.kind === 'evaluation_template' && <TemplateView t={data.template} view={view} />}
        {data.kind === 'evaluation_cycles' && <CyclesView data={data} view={view} />}
        {data.kind === 'evaluation_cycle' && (
          <CycleView key={data.cycle.id + data.cycle.status} d={data.cycle} view={view} />
        )}
        {data.kind === 'evaluation_sheet' && (
          <SheetView key={data.sheet.cycle.id} s={data.sheet} view={view} />
        )}
        {data.kind === 'evaluation_scorecard' && (
          <ScorecardView key={data.scorecard.id} d={data.scorecard} view={view} />
        )}
        {data.kind === 'car_list' && <CarListView data={data} view={view} />}
        {data.kind === 'car' && <CarView key={data.car.id + data.car.status} d={data.car} view={view} />}
        {data.kind === 'car_attachment_link' && (
          <div className="section">
            <p>{data.fileName}</p>
            <button type="button" className="btn primary" onClick={() => void view.openLink(data.url)}>
              {t`파일 열기 (5분간 유효)`}
            </button>
          </div>
        )}
      </main>
    </NoticeContext.Provider>
  );
}

// ================================================================ templates

function TemplatesView({ templates, view }: { templates: Template[]; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`협력사 평가표`}</h1>
          <p className="subtitle">{t`“납기 배점을 30점으로 올린 평가표 만들어줘”처럼 대화로 등록·수정합니다.`}</p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void go('evaluation_cycle_list', {})}
        >
          {t`평가 회차`}
        </button>
      </div>
      {templates.length === 0 ? (
        <div className="empty">{t`평가표가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`코드`}</th>
                <th>{t`이름`}</th>
                <th>{t`영역 배점`}</th>
                <th className="num">{t`항목`}</th>
                <th>{t`등급`}</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((tpl) => (
                <tr
                  key={tpl.id}
                  className="clickable"
                  onClick={() => void go('evaluation_template_get', { templateId: tpl.id })}
                >
                  <td className="mono">{tpl.code}</td>
                  <td>
                    <strong>{tpl.name}</strong> <span className="muted">r{tpl.revision}</span>
                    {!tpl.active && <Badge tone="neutral">{t`사용 중지`}</Badge>}
                  </td>
                  <td className="muted">{tpl.areas.map((a) => `${a.label} ${a.weight}`).join(' · ')}</td>
                  <td className="num">{tpl.criteria.length}</td>
                  <td className="muted">{tpl.grades.map((g) => g.grade).join(' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function methodText(c: Criterion) {
  if (c.method === 'rating') return t`5점 척도`;
  const bands = c.bands
    .map((b) => `${c.higherIsBetter ? '≥' : '≤'}${b.at}${c.unit ?? ''} → ${b.score}`)
    .join(', ');
  return t`${c.source === 'manual' ? t`측정값 입력` : t`자동: ${c.sourceLabel ?? ''}`} · ${bands}, 그 외 ${c.elseScore}`;
}

function TemplateView({ t: tpl, view }: { t: Template; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">
            {tpl.name} <span className="muted">r{tpl.revision}</span>
          </h1>
          <p className="subtitle mono">{tpl.code}</p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void go('evaluation_template_list', {})}
        >
          {t`평가표 목록`}
        </button>
      </div>
      {tpl.description && <p className="muted">{tpl.description}</p>}
      <div className="chips">
        {tpl.areas.map((a) => (
          <span key={a.area} className="tag">
            {t`${a.label} ${a.weight}점`}
          </span>
        ))}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`키`}</th>
              <th>{t`영역`}</th>
              <th>{t`항목`}</th>
              <th className="num">{t`배점`}</th>
              <th>{t`방식`}</th>
            </tr>
          </thead>
          <tbody>
            {tpl.criteria.map((c) => (
              <tr key={c.key}>
                <td className="mono">{c.key}</td>
                <td>{c.areaLabel}</td>
                <td>
                  {c.name}
                  {c.description && (
                    <div className="muted" style={{ fontSize: 12 }}>
                      {c.description}
                    </div>
                  )}
                </td>
                <td className="num">{c.weight}</td>
                <td className="muted" style={{ fontSize: 12 }}>
                  {methodText(c)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <GradeTable grades={tpl.grades} carGrades={tpl.carGrades} />
    </>
  );
}

function GradeTable({ grades, carGrades }: { grades: Grade[]; carGrades: string[] }) {
  return (
    <div className="section">
      <h3>{t`등급 기준`}</h3>
      <ul className="list">
        {grades.map((g) => (
          <li key={g.grade}>
            <GradeBadge grade={g.grade} grades={grades} carGrades={carGrades} />
            <strong>{g.label}</strong>
            <span className="muted">{t`${g.min}점 이상`}</span>
            {g.consequence && <span className="muted">· {g.consequence}</span>}
            {carGrades.includes(g.grade) && <Badge tone="bad">{t`CAR 대상`}</Badge>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ================================================================ cycles

const CYCLE_FILTERS: Array<{ label: string; args: Record<string, unknown> }> = [
  { label: msg('전체'), args: {} },
  { label: msg('진행중'), args: { statuses: ['draft', 'scoring', 'review', 'approving'] } },
  { label: msg('공개됨'), args: { statuses: ['published'] } },
  { label: msg('내 평가'), args: { mine: true } },
];

function CyclesView({ data, view }: { data: Extract<ViewData, { kind: 'evaluation_cycles' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const active = CYCLE_FILTERS.findIndex(
    (f) =>
      JSON.stringify(f.args) ===
      JSON.stringify({
        ...(query.statuses ? { statuses: query.statuses } : {}),
        ...(query.mine ? { mine: true } : {}),
      }),
  );
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`협력사 평가`}</h1>
          <p className="subtitle">
            {t`“하반기 정기평가 준비해줘”처럼 대화로 회차를 만들고, 시작·마감·결재는 이 화면에서 합니다.`}
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void go('evaluation_template_list', {})}
          >
            {t`평가표`}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void go('car_list', {})}>
            {t`시정조치(CAR)`}
          </button>
        </div>
      </div>
      <div className="chips">
        {CYCLE_FILTERS.map((f, i) => (
          <button
            key={f.label}
            type="button"
            className="chip"
            aria-pressed={i === active}
            disabled={busy}
            onClick={() => void go('evaluation_cycle_list', f.args)}
          >
            {tr(f.label)}
          </button>
        ))}
      </div>
      {page.items.length === 0 ? (
        <div className="empty">{t`평가 회차가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`번호`}</th>
                <th>{t`회차`}</th>
                <th>{t`상태`}</th>
                <th>{t`평가 기간`}</th>
                <th className="num">{t`협력사`}</th>
                <th>{t`입력`}</th>
                <th>{tx('due')`마감`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((c) => (
                <tr
                  key={c.id}
                  className="clickable"
                  onClick={() => void go('evaluation_cycle_get', { cycleId: c.id })}
                >
                  <td className="mono">{c.code}</td>
                  <td>
                    <strong>{c.name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {c.template.code} r{c.template.revision}
                    </div>
                  </td>
                  <td>
                    <Badge tone={CYCLE_TONE[c.status]}>{c.statusLabel}</Badge>
                  </td>
                  <td className="muted">
                    {c.periodStart} ~ {c.periodEnd}
                  </td>
                  <td className="num">{c.supplierCount}</td>
                  <td>
                    <Meter percent={c.progress.percent} />{' '}
                    <span className="muted">{c.progress.percent}%</span>
                  </td>
                  <td className={c.overdue ? 'warn-text' : 'muted'}>{c.dueDate}</td>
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
        onPage={(p) => void go('evaluation_cycle_list', { ...query, page: p })}
      />
    </>
  );
}

function CycleView({ d, view }: { d: CycleDetail; view: View }) {
  const { busy, go } = useRunner(view);
  const [mode, setMode] = useState<'none' | 'start' | 'close' | 'submit' | 'cancel'>('none');
  const setNotice = useContext(NoticeContext);
  const areas = [...new Set(d.criteria.map((c) => c.area))];
  const areaLabel = (a: string) => d.criteria.find((c) => c.area === a)?.areaLabel ?? a;

  async function act(tool: string, args: Record<string, unknown>, done: string) {
    if (await go(tool, { cycleId: d.id, ...args })) {
      setNotice(done);
      setMode('none');
      await view.informModel(`${d.code} ${d.name}: ${done}`);
    }
  }
  const scored = d.scorecards.some((s) => s.total !== null);
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.name}</h1>
            <Badge tone={CYCLE_TONE[d.status]}>{d.statusLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {t`${d.code} · ${d.template.code} r${d.template.revision} · 담당 ${d.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {d.can.score && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void go('evaluation_sheet', { cycleId: d.id })}
            >
              {t`내 평가표 입력`}
            </button>
          )}
          {d.can.start && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('start')}>
              {t`평가 시작`}
            </button>
          )}
          {d.can.close && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('close')}>
              {t`입력 마감`}
            </button>
          )}
          {d.can.submit && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('submit')}>
              {t`결재 올리기`}
            </button>
          )}
          {d.can.cancel && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('verb')`취소`}
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void go('evaluation_cycle_list', {})}
          >
            {t`목록`}
          </button>
        </div>
      </div>

      {mode === 'start' && (
        <SimpleConfirm
          title={t`평가를 시작할까요? 자동 측정 항목을 계산하고 평가자 ${new Set(d.evaluators.flatMap((e) => e.users.map((u) => u.id))).size}명에게 입력 요청 메일을 보냅니다.`}
          actionLabel={t`평가 시작`}
          busy={busy}
          onConfirm={() => act('evaluation_cycle_start', {}, t`평가를 시작했습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'close' && (
        <SimpleConfirm
          title={
            d.progress.entered < d.progress.expected
              ? t`아직 ${d.progress.expected - d.progress.entered}건이 입력되지 않았습니다. 마감하면 평가자는 더 입력할 수 없고, 빠진 항목은 검토 단계에서 조정해야 합니다.`
              : t`입력을 마감하고 점수·등급을 집계합니다.`
          }
          actionLabel={t`입력 마감`}
          busy={busy}
          onConfirm={() => act('evaluation_cycle_close', {}, t`입력을 마감했습니다. 결과를 검토하세요.`)}
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'submit' && (
        <ReasonConfirm
          title={t`평가 결과를 결재에 올립니다. 승인되면 협력사에 공개되고 등급이 반영되며, CAR 대상 등급에는 시정조치 요구 초안이 만들어집니다.`}
          actionLabel={t`결재 올리기`}
          busy={busy}
          onConfirm={(reason) => act('evaluation_cycle_submit', { reason }, t`결재를 올렸습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`평가 회차를 취소합니다. 입력된 점수는 남지만 더 진행할 수 없습니다.`}
          actionLabel={t`회차 취소`}
          danger
          busy={busy}
          onConfirm={(reason) => act('evaluation_cycle_cancel', { reason }, t`취소했습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}

      {d.warnings.map((w) => (
        <div key={w} className="notice info">
          {w}
        </div>
      ))}

      <div className="grid">
        <Field label={t`평가 기간`}>
          {d.periodStart} ~ {d.periodEnd}
        </Field>
        <Field label={t`입력 마감`}>
          <span className={d.overdue ? 'warn-text' : undefined}>
            {d.dueDate}
            {d.overdue ? t` (지남)` : ''}
          </span>
        </Field>
        <Field label={t`입력 진행`}>
          <Meter percent={d.progress.percent} /> {d.progress.entered}/{d.progress.expected}
        </Field>
        <Field label={t`이의신청`}>
          {d.objectionDays
            ? t`공개 후 ${d.objectionDays}일${d.objectionUntil ? ` (~${d.objectionUntil})` : ''}`
            : t`받지 않음`}
        </Field>
        {d.approval && (
          <Field label={t`결재`}>
            {d.approval.code} · {d.approval.statusLabel}
          </Field>
        )}
        {d.cancelReason && <Field label={t`취소 사유`}>{d.cancelReason}</Field>}
      </div>

      <div className="section">
        <h3>{t`평가자`}</h3>
        <ul className="list">
          {d.evaluators
            .filter((e) => e.needed || e.users.length)
            .map((e) => (
              <li key={e.area}>
                <strong style={{ minWidth: 70 }}>{e.areaLabel}</strong>
                {e.users.length ? (
                  e.users.map((u) => (
                    <span key={u.id} className="tag" title={u.email}>
                      {u.name} {u.entered}/{u.expected}
                    </span>
                  ))
                ) : (
                  <Badge tone="bad">{t`미지정`}</Badge>
                )}
              </li>
            ))}
          {d.evaluators.some((e) => !e.needed) && (
            <li className="muted">
              {t`자동 측정만 있는 영역: ${d.evaluators
                .filter((e) => !e.needed)
                .map((e) => e.areaLabel)
                .join(', ')}`}
            </li>
          )}
        </ul>
      </div>

      {scored && (
        <div className="chips">
          <span className="tag">{t`평균 ${pts(d.average)}점`}</span>
          {d.grades.map((g) => (
            <span key={g.grade} className="tag">
              {t`${g.grade} ${g.label} ${d.gradeCounts[g.grade] ?? 0}곳`}
            </span>
          ))}
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="num">{t`순위`}</th>
              <th>{t`협력사`}</th>
              <th className="num">{t`종합`}</th>
              <th>{t`등급`}</th>
              {areas.map((a) => (
                <th key={a} className="num">
                  {areaLabel(a)}
                </th>
              ))}
              <th>{t`비고`}</th>
            </tr>
          </thead>
          <tbody>
            {d.scorecards.map((s) => (
              <tr
                key={s.id}
                className="clickable"
                onClick={() => void go('evaluation_scorecard_get', { scorecardId: s.id })}
              >
                <td className="num">{s.rank ?? '-'}</td>
                <td>
                  <strong>{s.supplier.name}</strong> <span className="mono">{s.supplier.code}</span>
                </td>
                <td className="num">
                  <strong>{pts(s.total)}</strong>
                </td>
                <td>
                  <GradeBadge grade={s.grade} grades={d.grades} carGrades={d.carGrades} />
                  {s.previousGrade && <span className="muted"> ← {s.previousGrade}</span>}
                </td>
                {areas.map((a) => (
                  <td key={a} className="num">
                    {pts(s.areas[a])}
                  </td>
                ))}
                <td className="muted" style={{ fontSize: 12 }}>
                  {[
                    !s.complete && t`미입력 ${s.missing}`,
                    s.weak && t`약점 ${s.weak}`,
                    s.openObjections && t`이의신청`,
                    s.cars && `CAR ${s.cars}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SimpleConfirm({
  title,
  actionLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  actionLabel: string;
  busy: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  return (
    <div className="confirm">
      <strong>{title}</strong>
      <div className="row">
        <button type="button" className="btn primary" disabled={busy} onClick={() => void onConfirm()}>
          {actionLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {tx('verb')`취소`}
        </button>
      </div>
    </div>
  );
}

// ================================================================ scoring sheet

type Draft = { rating: string; value: string; na: boolean; comment: string };
type Change = {
  supplier: string;
  criterionKey: string;
  clear?: boolean;
  na?: boolean;
  rating?: number | null;
  value?: number | null;
  comment?: string | null;
};
const draftOf = (e: Entry | undefined): Draft => ({
  rating: e?.rating ? String(e.rating) : '',
  value: e?.value !== null && e?.value !== undefined ? String(e.value) : '',
  na: e?.na ?? false,
  comment: e?.comment ?? '',
});

function SheetView({ s, view }: { s: Sheet; view: View }) {
  const { busy, go } = useRunner(view);
  const initial = () =>
    Object.fromEntries(
      s.rows.flatMap((r) => s.criteria.map((c) => [`${r.scorecardId}|${c.key}`, draftOf(r.entries[c.key])])),
    ) as Record<string, Draft>;
  const [drafts, setDrafts] = useState<Record<string, Draft>>(initial);
  const setNotice = useContext(NoticeContext);
  const set = (k: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [k]: { ...d[k]!, ...patch } }));

  const changed = s.rows.flatMap((r) =>
    s.criteria.flatMap((c): Change[] => {
      const k = `${r.scorecardId}|${c.key}`;
      const now = drafts[k]!;
      const was = draftOf(r.entries[c.key]);
      if (JSON.stringify(now) === JSON.stringify(was)) return [];
      const empty = !now.na && (c.method === 'rating' ? !now.rating : now.value.trim() === '');
      if (empty)
        return r.entries[c.key] ? [{ supplier: r.supplier.id, criterionKey: c.key, clear: true }] : [];
      return [
        {
          supplier: r.supplier.id,
          criterionKey: c.key,
          na: now.na,
          ...(c.method === 'rating'
            ? { rating: now.na ? null : Number(now.rating) }
            : { value: now.na ? null : Number(now.value) }),
          comment: now.comment.trim() || null,
        },
      ];
    }),
  );
  const invalid = changed.some((e) => typeof e.value === 'number' && Number.isNaN(e.value));

  async function save() {
    if (await go('evaluation_score_save', { cycleId: s.cycle.id, entries: changed })) {
      setNotice(t`${changed.length}건을 저장했습니다.`);
      await view.informModel(t`${s.cycle.code} 평가표에서 ${changed.length}건을 저장했습니다.`);
    }
  }

  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`내 평가표 · ${s.cycle.name}`}</h1>
          <p className="subtitle">
            {s.criteria
              .map((c) => c.areaLabel)
              .filter((v, i, a) => a.indexOf(v) === i)
              .join(', ')}{' '}
            {t`· 마감 ${s.cycle.dueDate} · 입력 ${s.progress.entered}/${s.progress.expected}`}
          </p>
        </div>
        <div className="row">
          {s.editable && (
            <button
              type="button"
              className="btn primary"
              disabled={busy || !changed.length || invalid}
              onClick={() => void save()}
            >
              {t`저장 ${changed.length ? `(${changed.length})` : ''}`}
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void go('evaluation_cycle_get', { cycleId: s.cycle.id })}
          >
            {t`회차로`}
          </button>
        </div>
      </div>
      {!s.editable && <div className="notice info">{t`입력이 마감되어 읽기 전용입니다.`}</div>}
      <div className="section">
        <ul className="list">
          {s.criteria.map((c) => (
            <li key={c.key}>
              <span className="mono">{c.key}</span>
              <strong>{c.name}</strong>
              <span className="muted">{t`${c.weight}점 · ${methodText(c)}`}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>{t`협력사`}</th>
              {s.criteria.map((c) => (
                <th key={c.key} title={c.name}>
                  {c.key} {c.name}
                  {c.unit && !c.name.includes(`(${c.unit})`) ? ` (${c.unit})` : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.rows.map((r) => (
              <tr key={r.scorecardId}>
                <td>
                  <strong>{r.supplier.name}</strong>
                  <div className="mono">
                    {r.supplier.code} · {r.done}/{s.criteria.length}
                  </div>
                </td>
                {s.criteria.map((c) => {
                  const k = `${r.scorecardId}|${c.key}`;
                  const v = drafts[k]!;
                  return (
                    <td key={c.key}>
                      <div className="cell">
                        {c.method === 'rating' ? (
                          <select
                            className="input"
                            aria-label={`${r.supplier.name} ${c.name}`}
                            value={v.na ? 'na' : v.rating}
                            disabled={!s.editable || busy}
                            onChange={(e) =>
                              e.target.value === 'na'
                                ? set(k, { na: true, rating: '' })
                                : set(k, { na: false, rating: e.target.value })
                            }
                          >
                            <option value="">-</option>
                            {[5, 4, 3, 2, 1].map((n) => (
                              <option key={n} value={n}>
                                {n} {rating(n)}
                              </option>
                            ))}
                            <option value="na">{t`해당 없음`}</option>
                          </select>
                        ) : (
                          <>
                            <input
                              className="input"
                              inputMode="decimal"
                              aria-label={`${r.supplier.name} ${c.name}`}
                              value={v.na ? '' : v.value}
                              placeholder={v.na ? t`해당 없음` : (c.unit ?? '')}
                              disabled={!s.editable || busy || v.na}
                              onChange={(e) => set(k, { value: e.target.value })}
                            />
                            <label className="muted" style={{ fontSize: 12 }}>
                              <input
                                type="checkbox"
                                checked={v.na}
                                disabled={!s.editable || busy}
                                onChange={(e) => set(k, { na: e.target.checked, value: '' })}
                              />{' '}
                              {t`해당 없음`}
                            </label>
                          </>
                        )}
                        <input
                          className="input comment"
                          aria-label={t`${r.supplier.name} ${c.name} 의견`}
                          value={v.comment}
                          placeholder={t`내부 의견`}
                          disabled={!s.editable || busy}
                          onChange={(e) => set(k, { comment: e.target.value })}
                        />
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ================================================================ scorecard

function ScorecardView({ d, view }: { d: Scorecard; view: View }) {
  const { busy, go } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const [resolving, setResolving] = useState<string | null>(null);

  async function act(tool: string, args: Record<string, unknown>, done: string) {
    if (await go(tool, args)) {
      setNotice(done);
      setAdjusting(null);
      setResolving(null);
      await view.informModel(t`${d.supplier.name} ${d.cycle.code} 평가 결과: ${done}`);
    }
  }
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.supplier.name}</h1>
            <Badge tone={CYCLE_TONE[d.cycle.status]}>{d.cycle.statusLabel}</Badge>
          </div>
          <p className="subtitle">
            <span className="mono">{d.cycle.code}</span> {d.cycle.name} · {d.cycle.periodStart} ~{' '}
            {d.cycle.periodEnd}
          </p>
        </div>
        <div className="row">
          {d.can.createCar && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void act('car_create', { scorecardId: d.id }, t`시정조치 요구 초안을 만들었습니다.`)
              }
            >
              {t`CAR 작성`}
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void go('evaluation_cycle_get', { cycleId: d.cycle.id })}
          >
            {t`회차로`}
          </button>
        </div>
      </div>

      <div className="scorehead">
        <div>
          <div className="bigscore">{pts(d.total)}</div>
          <div className="muted">{t`종합 점수`}</div>
        </div>
        <div>
          <div className="biggrade">
            <GradeBadge grade={d.grade} grades={d.grades} carGrades={d.carGrades} /> {d.gradeLabel}
          </div>
          <div className="muted">
            {d.rank ? t`${d.rank}/${d.of}위` : t`${d.of}곳 평가`}
            {d.previousGrade ? t` · 직전 ${pts(d.previousScore)}점 ${d.previousGrade}` : ''}
          </div>
        </div>
        {d.consequence && <div className="muted">{d.consequence}</div>}
      </div>
      {!d.complete && (
        <div className="notice info">
          {t`점수가 빠진 항목이 있습니다.`}
          {d.can.adjust ? t` [조정]으로 점수를 넣거나 해당 없음으로 처리하세요.` : ''}
        </div>
      )}

      <div className="areas">
        {d.areas.map((a) => (
          <div key={a.area} className="area">
            <span>{a.label}</span>
            <Meter percent={a.score ?? 0} />
            <span className="num">{pts(a.score)}</span>
          </div>
        ))}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`항목`}</th>
              <th className="num">{t`배점`}</th>
              <th>{t`측정·평가`}</th>
              <th className="num">{t`점수`}</th>
              <th className="num">{t`득점`}</th>
              {d.can.adjust && <th />}
            </tr>
          </thead>
          <tbody>
            {d.criteria.map((c) => (
              <tr key={c.key} className={c.weak ? 'weak' : undefined}>
                <td>
                  <span className="mono">{c.key}</span> {c.name}
                  <div className="muted" style={{ fontSize: 12 }}>
                    {c.areaLabel}
                    {c.adjustment &&
                      t` · 조정 ${pts(c.adjustment.from)} → ${c.adjustment.na ? t`해당 없음` : pts(c.adjustment.score)} (${c.adjustment.by}: ${c.adjustment.reason})`}
                  </div>
                  {c.evaluations.some((e) => e.comment) && (
                    <div className="muted" style={{ fontSize: 12 }}>
                      {c.evaluations
                        .filter((e) => e.comment)
                        .map((e) => `${e.evaluator}: ${e.comment}`)
                        .join(' / ')}
                    </div>
                  )}
                </td>
                <td className="num">{c.weight}</td>
                <td className="muted" style={{ fontSize: 12 }}>
                  {c.method === 'metric'
                    ? `${c.value ?? '-'}${c.unit ?? ''}${c.valueDetail ? ` · ${c.valueDetail}` : ''}`
                    : c.rating !== null
                      ? t`평균 ${c.rating}/5 (${c.evaluations.filter((e) => !e.na).length}명)`
                      : '-'}
                </td>
                <td className="num">
                  {c.na ? (
                    <span className="muted">{t`해당 없음`}</span>
                  ) : c.origin === 'missing' ? (
                    <Badge tone="warn">{t`미입력`}</Badge>
                  ) : (
                    pts(c.score)
                  )}
                </td>
                <td className="num">{pts(c.points)}</td>
                {d.can.adjust && (
                  <td>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={busy}
                      onClick={() => setAdjusting(c.key)}
                    >
                      {t`조정`}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adjusting && (
        <AdjustForm
          c={d.criteria.find((c) => c.key === adjusting)!}
          busy={busy}
          onCancel={() => setAdjusting(null)}
          onSubmit={(args) =>
            act(
              'evaluation_adjust',
              { scorecardId: d.id, criterionKey: adjusting, ...args },
              t`${adjusting} 점수를 조정했습니다.`,
            )
          }
        />
      )}

      <div className="section">
        <h3>{t`협력사 공개 의견`}</h3>
        {d.feedback ? (
          <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{d.feedback}</p>
        ) : (
          <span className="muted">
            {t`없음`}
            {d.can.feedback ? t` · “종합 의견 써줘”처럼 대화로 작성합니다.` : ''}
          </span>
        )}
        {d.acknowledgedAt && <p className="muted">{t`협력사 확인 ${when(d.acknowledgedAt)}`}</p>}
      </div>

      {d.objections.length > 0 && (
        <div className="section">
          <h3>{t`이의신청`}</h3>
          <ul className="list">
            {d.objections.map((o) => (
              <li key={o.id} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div className="row">
                  <Badge tone={o.status === 'open' ? 'warn' : o.status === 'accepted' ? 'ok' : 'neutral'}>
                    {o.statusLabel}
                  </Badge>
                  <span className="muted">
                    {when(o.createdAt)}
                    {o.criterionName ? ` · ${o.criterionKey} ${o.criterionName}` : ''}
                  </span>
                  {o.status === 'open' && d.can.resolve && (
                    <button type="button" className="btn" disabled={busy} onClick={() => setResolving(o.id)}>
                      {t`처리`}
                    </button>
                  )}
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{o.body}</div>
                {o.response && <div className="muted">{t`답변: ${o.response}`}</div>}
                {resolving === o.id && (
                  <ResolveForm
                    criteria={d.criteria}
                    defaultKey={o.criterionKey}
                    busy={busy}
                    onCancel={() => setResolving(null)}
                    onSubmit={(args) =>
                      act(
                        'evaluation_objection_resolve',
                        { objectionId: o.id, ...args },
                        t`이의신청을 처리했습니다.`,
                      )
                    }
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {d.cars.length > 0 && (
        <div className="section">
          <h3>{t`시정조치 요구`}</h3>
          <ul className="list">
            {d.cars.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => void go('car_get', { carId: c.id })}
                >
                  {c.code}
                </button>
                <span>{c.title}</span>
                <Badge tone={CAR_TONE[c.status]}>{c.statusLabel}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}

      {d.history.length > 0 && (
        <div className="section">
          <h3>{t`이전 평가`}</h3>
          <ul className="list">
            {d.history.map((h) => (
              <li key={h.cycleCode}>
                <span className="mono">{h.cycleCode}</span> {h.cycleName} <strong>{pts(h.total)}</strong>{' '}
                {h.grade}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function AdjustForm({
  c,
  busy,
  onSubmit,
  onCancel,
}: {
  c: Scorecard['criteria'][number];
  busy: boolean;
  onSubmit: (args: Record<string, unknown>) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [score, setScore] = useState(c.score !== null ? String(c.score) : '');
  const [na, setNa] = useState(false);
  const [reason, setReason] = useState('');
  const n = Number(score);
  const valid = reason.trim().length >= 2 && (na || (score.trim() !== '' && n >= 0 && n <= 100));
  return (
    <form
      className="confirm"
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit({ score: na ? null : n, na, revert: false, reason: reason.trim() });
      }}
    >
      <strong>{t`${c.key} ${c.name} 점수 조정 (현재 ${c.na ? t`해당 없음` : pts(c.score)})`}</strong>
      <span className="muted">{t`0~100 환산 점수로 넣습니다. 사유는 감사 로그와 결재 화면에 남습니다.`}</span>
      <div className="row">
        <input
          className="input"
          style={{ width: 100 }}
          inputMode="decimal"
          aria-label={t`조정 점수`}
          value={na ? '' : score}
          disabled={na}
          onChange={(e) => setScore(e.target.value)}
        />
        <label>
          <input type="checkbox" checked={na} onChange={(e) => setNa(e.target.checked)} /> {t`해당 없음`}
        </label>
      </div>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t`사유 (2자 이상)`} />
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy || !valid}>
          {t`조정`}
        </button>
        {c.adjustment && (
          <button
            type="button"
            className="btn"
            disabled={busy || reason.trim().length < 2}
            onClick={() => void onSubmit({ revert: true, na: false, reason: reason.trim() })}
          >
            {t`조정 취소`}
          </button>
        )}
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
      </div>
    </form>
  );
}

function ResolveForm({
  criteria,
  defaultKey,
  busy,
  onSubmit,
  onCancel,
}: {
  criteria: Scorecard['criteria'];
  defaultKey: string | null;
  busy: boolean;
  onSubmit: (args: Record<string, unknown>) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [decision, setDecision] = useState<'accepted' | 'rejected'>('rejected');
  const [response, setResponse] = useState('');
  const [adjust, setAdjust] = useState(false);
  const [key, setKey] = useState(defaultKey ?? criteria[0]?.key ?? '');
  const [score, setScore] = useState('');
  const n = Number(score);
  const valid = response.trim().length >= 2 && (!adjust || (score.trim() !== '' && n >= 0 && n <= 100));
  return (
    <form
      className="confirm"
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit({
          decision,
          response: response.trim(),
          ...(decision === 'accepted' && adjust
            ? { adjust: { criterionKey: key, score: n, na: false } }
            : {}),
        });
      }}
    >
      <div className="row">
        <label>
          <input
            type="radio"
            name="decision"
            checked={decision === 'accepted'}
            onChange={() => setDecision('accepted')}
          />{' '}
          {tx('action')`수용`}
        </label>
        <label>
          <input
            type="radio"
            name="decision"
            checked={decision === 'rejected'}
            onChange={() => setDecision('rejected')}
          />{' '}
          {tx('action')`기각`}
        </label>
      </div>
      {decision === 'accepted' && (
        <div className="row">
          <label>
            <input type="checkbox" checked={adjust} onChange={(e) => setAdjust(e.target.checked)} />{' '}
            {t`점수 고치기`}
          </label>
          {adjust && (
            <>
              <select
                className="input"
                aria-label={t`항목`}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              >
                {criteria.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.key} {c.name} ({pts(c.score)})
                  </option>
                ))}
              </select>
              <input
                className="input"
                style={{ width: 90 }}
                inputMode="decimal"
                aria-label={t`새 점수`}
                placeholder="0~100"
                value={score}
                onChange={(e) => setScore(e.target.value)}
              />
            </>
          )}
        </div>
      )}
      <textarea
        value={response}
        onChange={(e) => setResponse(e.target.value)}
        placeholder={t`협력사에 보낼 답변`}
      />
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy || !valid}>
          {t`답변 보내기`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
      </div>
    </form>
  );
}

// ================================================================ CAR

const CAR_FILTERS: Array<{ label: string; args: Record<string, unknown> }> = [
  { label: msg('전체'), args: {} },
  { label: msg('작성중'), args: { statuses: ['draft'] } },
  {
    label: msg('진행중'),
    args: { statuses: ['issued', 'plan_submitted', 'in_progress', 'completion_submitted'] },
  },
  { label: msg('검토 대기'), args: { statuses: ['plan_submitted', 'completion_submitted'] } },
  { label: msg('기한 초과'), args: { overdue: true } },
  { label: msg('종결'), args: { statuses: ['closed'] } },
];

function CarListView({ data, view }: { data: Extract<ViewData, { kind: 'car_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const active = CAR_FILTERS.findIndex(
    (f) =>
      JSON.stringify(f.args) ===
      JSON.stringify({
        ...(query.statuses ? { statuses: query.statuses } : {}),
        ...(query.overdue ? { overdue: true } : {}),
      }),
  );
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`시정조치 요구 (CAR)`}</h1>
          <p className="subtitle">
            {t`협력사가 포털에서 개선 계획과 완료 보고를 제출하면 이 화면에서 검토합니다.`}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void go('evaluation_cycle_list', {})}
        >
          {t`협력사 평가`}
        </button>
      </div>
      <div className="chips">
        {CAR_FILTERS.map((f, i) => (
          <button
            key={f.label}
            type="button"
            className="chip"
            aria-pressed={i === active}
            disabled={busy}
            onClick={() => void go('car_list', f.args)}
          >
            {tr(f.label)}
          </button>
        ))}
      </div>
      {page.items.length === 0 ? (
        <div className="empty">{t`조건에 맞는 시정조치 요구가 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`번호`}</th>
                <th>{t`제목`}</th>
                <th>{t`협력사`}</th>
                <th>{t`상태`}</th>
                <th>{t`중요도`}</th>
                <th>{t`기한`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => void go('car_get', { carId: c.id })}>
                  <td className="mono">{c.code}</td>
                  <td>
                    <strong>{c.title}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {c.sourceLabel}
                    </div>
                  </td>
                  <td>{c.supplier.name}</td>
                  <td>
                    <Badge tone={CAR_TONE[c.status]}>{c.statusLabel}</Badge>
                  </td>
                  <td>
                    <Badge tone={c.severity === 'minor' ? 'neutral' : 'bad'}>{c.severityLabel}</Badge>
                  </td>
                  <td className={c.overdueDays ? 'warn-text' : 'muted'}>
                    {c.dueDate ?? '-'}
                    {c.overdueDays ? t` (${c.overdueDays}일 지연)` : ''}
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
        onPage={(p) => void go('car_list', { ...query, page: p })}
      />
    </>
  );
}

function CarView({ d, view }: { d: CarDetail; view: View }) {
  const { busy, go } = useRunner(view);
  const [mode, setMode] = useState<'none' | 'issue' | 'cancel' | 'review'>('none');
  const setNotice = useContext(NoticeContext);
  const [due, setDue] = useState(d.responseDueDate ?? plusDays(today(), 14));
  const [decision, setDecision] = useState<'accepted' | 'rejected'>('accepted');
  const [comment, setComment] = useState('');
  const [completionDue, setCompletionDue] = useState(d.pending?.content.targetDate ?? '');

  async function act(tool: string, args: Record<string, unknown>, done: string) {
    if (await go(tool, { carId: d.id, ...args })) {
      setNotice(done);
      setMode('none');
      await view.informModel(`${d.code} ${d.title}: ${done}`);
    }
  }
  async function open(fileId: string) {
    try {
      const res = await view.call<{ url: string }>('car_attachment_open', { carId: d.id, fileId });
      await view.openLink(res.url);
    } catch (err) {
      view.setError(errText(err));
    }
  }
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.title}</h1>
            <Badge tone={CAR_TONE[d.status]}>{d.statusLabel}</Badge>
            <Badge tone={d.severity === 'minor' ? 'neutral' : 'bad'}>{d.severityLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {t`${d.code} · ${d.supplier.name} · ${d.sourceLabel} · 담당 ${d.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {d.can.issue && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('issue')}>
              {tx('action')`발행`}
            </button>
          )}
          {d.can.review && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => setMode('review')}>
              {t`회신 검토`}
            </button>
          )}
          {d.can.cancel && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('verb')`취소`}
            </button>
          )}
          {d.evaluation && (
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() => void go('evaluation_scorecard_get', { scorecardId: d.evaluation!.scorecardId })}
            >
              {t`평가 결과`}
            </button>
          )}
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void go('car_list', {})}>
            {t`목록`}
          </button>
        </div>
      </div>

      {mode === 'issue' && (
        <form
          className="confirm"
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              'car_issue',
              { responseDueDate: due },
              t`발행했습니다. 협력사에 메일과 포털로 알렸습니다.`,
            );
          }}
        >
          <strong>{t`${d.supplier.name}에 시정조치 요구를 보냅니다.`}</strong>
          <label className="row">
            {t`개선 계획 회신 기한`}
            <input
              className="input"
              type="date"
              value={due}
              min={today()}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <div className="row">
            <button type="submit" className="btn primary" disabled={busy || !due}>
              {tx('action')`발행`}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
          </div>
        </form>
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`시정조치 요구를 취소합니다. 발행한 경우 협력사에 알립니다.`}
          actionLabel={t`요구 취소`}
          danger
          busy={busy}
          onConfirm={(reason) => act('car_cancel', { reason }, t`취소했습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'review' && d.pending && (
        <form
          className="confirm"
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              'car_review',
              {
                decision,
                comment: comment.trim(),
                ...(decision === 'accepted' && d.pending!.kind === 'plan' && completionDue
                  ? { completionDueDate: completionDue }
                  : {}),
              },
              decision === 'accepted'
                ? d.pending!.kind === 'plan'
                  ? t`계획을 승인했습니다.`
                  : t`종결했습니다.`
                : t`반려했습니다.`,
            );
          }}
        >
          <strong>{t`${d.pending.kindLabel} ${d.pending.round}차 검토`}</strong>
          <div className="row">
            <label>
              <input
                type="radio"
                name="d"
                checked={decision === 'accepted'}
                onChange={() => setDecision('accepted')}
              />{' '}
              {d.pending.kind === 'plan' ? t`승인 (개선 진행)` : t`승인 (종결)`}
            </label>
            <label>
              <input
                type="radio"
                name="d"
                checked={decision === 'rejected'}
                onChange={() => setDecision('rejected')}
              />{' '}
              {t`반려 (재제출 요청)`}
            </label>
          </div>
          {decision === 'accepted' && d.pending.kind === 'plan' && (
            <label className="row">
              {t`완료 기한`}
              <input
                className="input"
                type="date"
                value={completionDue}
                min={today()}
                onChange={(e) => setCompletionDue(e.target.value)}
              />
            </label>
          )}
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t`협력사에 보낼 검토 의견 (2자 이상)`}
          />
          <div className="row">
            <button type="submit" className="btn primary" disabled={busy || comment.trim().length < 2}>
              {decision === 'accepted' ? tx('action')`승인` : tx('action')`반려`}
            </button>
            <button type="button" className="btn" onClick={() => setMode('none')}>
              {t`닫기`}
            </button>
          </div>
        </form>
      )}

      <div className="grid">
        <Field label={t`계획 회신 기한`}>{d.responseDueDate ?? '-'}</Field>
        <Field label={t`완료 기한`}>{d.completionDueDate ?? '-'}</Field>
        <Field label={tx('field')`발행`}>{when(d.issuedAt)}</Field>
        {d.overdueDays && (
          <Field label={t`지연`}>
            <span className="warn-text">{t`${d.overdueDays}일`}</span>
          </Field>
        )}
        {d.closedAt && <Field label={t`종결`}>{when(d.closedAt)}</Field>}
        {d.cancelReason && <Field label={t`취소 사유`}>{d.cancelReason}</Field>}
      </div>
      <div className="section">
        <h3>{t`요구 내용`}</h3>
        <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 8px' }}>{d.description}</p>
        {d.findings.length > 0 && (
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            {d.findings.map((f) => (
              <li key={f.title}>
                {f.title}
                {f.detail && <span className="muted"> — {f.detail}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>
      {d.responses.length === 0 ? (
        <div className="empty">
          {d.status === 'draft' ? t`발행 전입니다.` : t`협력사 회신을 기다리고 있습니다.`}
        </div>
      ) : (
        d.responses.map((r) => (
          <div key={r.id} className="section">
            <h3>
              {t`${r.kindLabel} ${r.round}차 · ${when(r.submittedAt)} ${r.submittedBy ?? ''}`}{' '}
              {r.decision ? (
                <Badge tone={r.decision === 'accepted' ? 'ok' : 'bad'}>
                  {r.decision === 'accepted' ? t`승인` : t`반려`}
                </Badge>
              ) : (
                <Badge tone="info">{t`검토 대기`}</Badge>
              )}
            </h3>
            {r.kind === 'plan' ? (
              <div className="grid">
                <Field label={t`긴급 조치`}>{r.content.containment}</Field>
                <Field label={t`근본 원인`}>{r.content.rootCause}</Field>
                <Field label={t`시정 조치`}>{r.content.correctiveAction}</Field>
                <Field label={t`재발 방지`}>{r.content.preventiveAction}</Field>
                <Field label={t`책임자`}>{r.content.owner}</Field>
                <Field label={t`완료 목표일`}>{r.content.targetDate}</Field>
              </div>
            ) : (
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{r.content.result}</p>
            )}
            {r.attachments.length > 0 && (
              <div className="row" style={{ marginTop: 8 }}>
                {r.attachments.map((a) => (
                  <button key={a.id} type="button" className="btn" onClick={() => void open(a.fileId)}>
                    📎 {a.name}
                  </button>
                ))}
              </div>
            )}
            {r.reviewComment && (
              <p className="muted" style={{ marginBottom: 0 }}>
                {t`검토 의견${r.reviewedBy ? ` (${r.reviewedBy})` : ''}: ${r.reviewComment}`}
              </p>
            )}
          </div>
        ))
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PerformanceApp />
  </StrictMode>,
);
