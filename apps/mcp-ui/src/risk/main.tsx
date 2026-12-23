import { intlLocale, localized, t, tx } from '@zaidentia/shared/i18n';
import {
  ESG_CAMPAIGN_STATUS_LABELS,
  ESG_CAMPAIGN_STATUSES,
  MINERAL_LABELS,
  MINERALS,
  RISK_EVENT_CATEGORIES,
  RISK_EVENT_CATEGORY_LABELS,
  RISK_EVENT_STATUS_LABELS,
  RISK_EVENT_STATUSES,
} from '@zaidentia/shared/labels';
import { createContext, StrictMode, useContext, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect, SearchBox } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import {
  Badge,
  Empty,
  Field,
  Kpi,
  Kpis,
  Loading,
  Notice,
  Pager,
  ReasonConfirm,
  Section,
  Tag,
} from '../shared/ui.js';
import '../shared/styles.css';
import { Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
interface Ref {
  id: string;
  code: string;
  name: string;
}
type Level = 'low' | 'medium' | 'high' | 'critical';
type Dim = 'financial' | 'supply' | 'performance' | 'compliance' | 'events';
interface DimScore {
  score: number | null;
  drivers: string[];
  label: string;
}
interface RiskSummary {
  supplier: Ref & { status: string; grade: string | null };
  score: number;
  level: Level;
  levelLabel: string;
  previousLevel: Level | null;
  levelChangedAt: string | null;
  dimensions: Record<Dim, DimScore>;
  topDrivers: string[];
  openEvents: number;
  computedAt: string;
}
type EventStatus = 'open' | 'monitoring' | 'closed';
type Severity = 'low' | 'medium' | 'high' | 'critical';
interface RiskEvent {
  id: string;
  code: string;
  supplier: Ref;
  category: string;
  categoryLabel: string;
  severity: Severity;
  severityLabel: string;
  status: EventStatus;
  statusLabel: string;
  title: string;
  description: string;
  occurredOn: string;
  source: string | null;
  impact: string | null;
  mitigation: string | null;
  notes: Array<{ at: string; by: string | null; text: string }>;
  reportedBy: string | null;
  closedAt: string | null;
  closeComment: string | null;
}
interface Financial {
  id: string;
  fiscalYear: number;
  revenue: number | null;
  operatingProfit: number | null;
  netIncome: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  creditRating: string | null;
  ratedBy: string | null;
  source: string | null;
  ratios: { debtRatio: number | null; currentRatio: number | null; operatingMargin: number | null };
}
/** One supplier in the financials list: its latest fiscal year, if any. */
interface FinancialRow {
  id: string;
  supplier: Ref;
  years: number;
  latest: Financial | null;
  financialScore: number | null;
  level: Level | null;
  levelLabel: string | null;
}
interface SingleSource {
  item: Ref & { uom: string };
  supplier: Ref;
  avlStatusLabel: string;
  risk: { score: number; level: Level; levelLabel: string } | null;
  openEvents: number;
}
type ResponseStatus = 'requested' | 'draft' | 'submitted' | 'returned' | 'accepted' | 'expired';
interface RiskDetail extends RiskSummary {
  events: RiskEvent[];
  financials: Financial[];
  singleSourceItems: Array<{ item: Ref & { uom: string }; avlStatusLabel: string }>;
  esg: Array<{
    id: string;
    status: ResponseStatus;
    statusLabel: string;
    score: number | null;
    rating: string | null;
    campaignCode: string;
    campaignName: string;
    dueDate: string | null;
    reviewedAt: string | null;
  }>;
  minerals: {
    metals: string[];
    policy: boolean | null;
    smelters: number;
    byStatus: Record<string, number>;
  } | null;
  can: { write: boolean };
}
type CampaignStatus = 'draft' | 'open' | 'closed' | 'cancelled';
interface Campaign {
  id: string;
  code: string;
  name: string;
  status: CampaignStatus;
  statusLabel: string;
  questionnaire: { code: string; version: number; name: string; includeMinerals: boolean };
  dueDate: string | null;
  owner: string | null;
  launchedAt: string | null;
  progress: {
    total: number;
    submitted: number;
    accepted: number;
    returned: number;
    open: number;
    expired: number;
  };
  averageScore: number | null;
}
interface CampaignDetail extends Campaign {
  message: string | null;
  cancelReason: string | null;
  questionCount: number;
  responses: Array<{
    id: string;
    supplier: Ref;
    status: ResponseStatus;
    statusLabel: string;
    round: number;
    score: number | null;
    rating: string | null;
    submittedAt: string | null;
    noPortalAccount: boolean;
    minerals: { metals: number; smelters: number; issues: number } | null;
  }>;
  can: { edit: boolean; launch: boolean; close: boolean; cancel: boolean; review: boolean };
}
interface Question {
  key: string;
  section: 'environment' | 'social' | 'governance';
  text: string;
  help?: string | null;
  type: 'yes_no' | 'choice' | 'number' | 'text';
  options?: Array<{ value: string; label: string; points: number }>;
  points: number;
  yesIsGood: boolean;
  required: boolean;
  evidence: 'none' | 'optional' | 'on_yes' | 'required';
}
interface ResponseDetail {
  id: string;
  campaign: { id: string; code: string; name: string; status: CampaignStatus; dueDate: string | null };
  questionnaire: { code: string; version: number; name: string; includeMinerals: boolean };
  supplier: Ref;
  status: ResponseStatus;
  statusLabel: string;
  round: number;
  score: number | null;
  rating: string | null;
  sectionScores: Record<string, number | null> | null;
  draftScore: number | null;
  sections: Array<{ key: string; label: string }>;
  questions: Array<
    Question & {
      answer: boolean | number | string | null;
      comment: string | null;
      earned: number | null;
      files: Array<{ id: string; name: string; size: number }>;
    }
  >;
  minerals: {
    metals: string[];
    metalLabels: string[];
    policy?: boolean | null;
    smelters: Array<{
      metal: string;
      metalLabel: string;
      name: string;
      smelterId?: string | null;
      country?: string | null;
      status: string;
      statusLabel: string;
    }>;
    note?: string | null;
  } | null;
  missing: string[];
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewComment: string | null;
  can: { review: boolean };
}
interface Questionnaire {
  id: string;
  code: string;
  version: number;
  name: string;
  description: string | null;
  includeMinerals: boolean;
  active: boolean;
  questionCount: number;
  totalPoints: number;
  versions?: number;
  campaigns?: number;
  questions?: Question[];
}
interface MineralsReport {
  metal: string[] | null;
  suppliers: Array<{
    supplier: Ref;
    campaign: string;
    responseId: string;
    statusLabel: string;
    metalLabels: string[];
    policy: boolean | null;
    smelters: number;
    issues: string[];
  }>;
  smelters: Array<{
    metalLabel: string;
    name: string;
    smelterId: string | null;
    country: string | null;
    status: string;
    statusLabel: string;
    suppliers: string[];
  }>;
  totals: {
    suppliers: number;
    declared: number;
    withIssues: number;
    smelters: number;
    byStatus: Record<string, number>;
  };
}
interface Dashboard {
  scored: number;
  byLevel: Record<Level, number>;
  lastComputedAt: string | null;
  top: RiskSummary[];
  rising: RiskSummary[];
  openEvents: Partial<Record<Severity, number>>;
  recentEvents: RiskEvent[];
  singleSource: { items: number; risky: number; sample: SingleSource[] };
  esg: {
    openCampaigns: Array<{
      id: string;
      code: string;
      name: string;
      dueDate: string | null;
      total: number;
      submitted: number;
      toReview: number;
    }>;
    acceptedSuppliers: number;
    averageScore: number | null;
  };
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type Query = Record<string, unknown>;
type ViewData =
  | { kind: 'risk_dashboard'; dashboard: Dashboard }
  | { kind: 'risk_list'; page: Page<RiskSummary>; query: Query }
  | { kind: 'risk_supplier'; risk: RiskDetail }
  | { kind: 'risk_recomputed'; recomputed: number; changed: number }
  | { kind: 'risk_single_source'; page: Page<SingleSource>; query: Query }
  | { kind: 'risk_event_list'; page: Page<RiskEvent>; query: Query }
  | { kind: 'risk_event'; event: RiskEvent; risk: RiskSummary | null }
  | { kind: 'risk_financial_list'; page: Page<FinancialRow>; query: Query }
  | { kind: 'risk_financials'; supplier: Ref; financials: Financial[]; risk: RiskSummary | null }
  | { kind: 'esg_questionnaire_list'; questionnaires: Questionnaire[] }
  | { kind: 'esg_questionnaire'; questionnaire: Questionnaire }
  | { kind: 'esg_campaign_list'; page: Page<Campaign>; query: Query }
  | { kind: 'esg_campaign'; campaign: CampaignDetail }
  | { kind: 'esg_response'; response: ResponseDetail }
  | { kind: 'esg_minerals'; report: MineralsReport }
  | { kind: 'risk_file_link'; url: string; fileName: string };

const LEVEL_TONE: Record<Level, Tone> = { low: 'ok', medium: 'info', high: 'warn', critical: 'bad' };
const LEVEL_LABEL: Record<Level, string> = localized({
  low: '낮음',
  medium: '보통',
  high: '높음',
  critical: '심각',
});
const SEV_TONE: Record<Severity, Tone> = { low: 'neutral', medium: 'info', high: 'warn', critical: 'bad' };
const EVENT_TONE: Record<EventStatus, Tone> = { open: 'bad', monitoring: 'warn', closed: 'neutral' };
const CAMPAIGN_TONE: Record<CampaignStatus, Tone> = {
  draft: 'neutral',
  open: 'info',
  closed: 'ok',
  cancelled: 'neutral',
};
const RESP_TONE: Record<ResponseStatus, Tone> = {
  requested: 'neutral',
  draft: 'info',
  submitted: 'warn',
  returned: 'bad',
  accepted: 'ok',
  expired: 'neutral',
};
const SMELTER_TONE: Record<string, Tone> = {
  conformant: 'ok',
  active: 'info',
  non_conformant: 'bad',
  unknown: 'warn',
};
const DIMS: Dim[] = ['financial', 'supply', 'performance', 'compliance', 'events'];
const LEVELS: Level[] = ['critical', 'high', 'medium', 'low'];

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '-';
const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: digits });
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const plusDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const scoreTone = (s: number | null): Tone =>
  s === null ? 'neutral' : s >= 75 ? 'bad' : s >= 50 ? 'warn' : s >= 25 ? 'info' : 'ok';
const answerText = (q: ResponseDetail['questions'][number]) => {
  const a = q.answer;
  if (a === null || a === undefined || a === '') return t`미응답`;
  if (a === true) return t`예`;
  if (a === false) return t`아니오`;
  if (q.type === 'choice') return q.options?.find((o) => o.value === a)?.label ?? String(a);
  return String(a);
};

type View = ReturnType<typeof useSrmView<ViewData>>;
const NoticeContext = createContext<(notice: string | null) => void>(() => {});

function useRunner(view: View) {
  const [busy, setBusy] = useState(false);
  const setNotice = useContext(NoticeContext);
  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    setNotice(null);
    try {
      const next = await view.call<ViewData>(tool, args);
      view.setData(next);
      view.setError(null);
      return next;
    } catch (err) {
      view.setError(errText(err));
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function open(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      const link = await view.call<{ url: string }>(tool, args);
      await view.openLink(link.url);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, go, open };
}

function RiskApp() {
  const view = useSrmView<ViewData>('risk');
  const { data, error } = view;
  const [notice, setNotice] = useState<string | null>(null);
  if (!data)
    return error ? (
      <div className="app">
        <Notice tone="error">{error}</Notice>
      </div>
    ) : (
      <Loading />
    );
  return (
    <NoticeContext.Provider value={setNotice}>
      <main className="app">
        {error && <Notice tone="error">{error}</Notice>}
        {notice && !error && <Notice tone="success">{notice}</Notice>}
        {data.kind === 'risk_dashboard' && <DashboardView d={data.dashboard} view={view} />}
        {data.kind === 'risk_list' && <RiskListView data={data} view={view} />}
        {data.kind === 'risk_supplier' && (
          <SupplierView key={data.risk.computedAt} d={data.risk} view={view} />
        )}
        {data.kind === 'risk_recomputed' && (
          <RecomputedView recomputed={data.recomputed} changed={data.changed} view={view} />
        )}
        {data.kind === 'risk_single_source' && <SingleSourceView data={data} view={view} />}
        {data.kind === 'risk_event_list' && <EventListView data={data} view={view} />}
        {data.kind === 'risk_event' && <EventResultView event={data.event} risk={data.risk} view={view} />}
        {data.kind === 'risk_financial_list' && <FinancialListView data={data} view={view} />}
        {data.kind === 'risk_financials' && <FinancialsView data={data} view={view} />}
        {data.kind === 'esg_questionnaire_list' && (
          <QuestionnaireListView list={data.questionnaires} view={view} />
        )}
        {data.kind === 'esg_questionnaire' && <QuestionnaireView q={data.questionnaire} view={view} />}
        {data.kind === 'esg_campaign_list' && <CampaignListView data={data} view={view} />}
        {data.kind === 'esg_campaign' && (
          <CampaignView key={`${data.campaign.id}:${data.campaign.status}`} c={data.campaign} view={view} />
        )}
        {data.kind === 'esg_response' && (
          <ResponseView key={`${data.response.id}:${data.response.status}`} r={data.response} view={view} />
        )}
        {data.kind === 'esg_minerals' && <MineralsView r={data.report} view={view} />}
        {data.kind === 'risk_file_link' && (
          <Section>
            <p>{data.fileName}</p>
            <Button size="sm" onClick={() => void view.openLink(data.url)}>
              {t`파일 열기 (5분간 유효)`}
            </Button>
          </Section>
        )}
      </main>
    </NoticeContext.Provider>
  );
}

function Nav({
  go,
  busy,
  active,
}: {
  go: (tool: string, a: Query) => unknown;
  busy: boolean;
  active: string;
}) {
  const items: Array<[string, string, Query]> = [
    ['risk_dashboard', t`현황`, {}],
    ['risk_list', t`협력사 리스크`, {}],
    ['risk_event_list', t`이벤트`, { open: true }],
    ['risk_single_source', t`단일 공급원`, {}],
    ['risk_financial_list', t`재무`, {}],
    ['esg_campaign_list', t`ESG 자가진단`, {}],
    ['esg_minerals_report', t`분쟁광물`, {}],
  ];
  return (
    <div className="row">
      {items
        .filter(([tool]) => tool !== active)
        .map(([tool, label, args]) => (
          <Button variant="outline" size="sm" key={tool} disabled={busy} onClick={() => void go(tool, args)}>
            {label}
          </Button>
        ))}
    </div>
  );
}

function Meter({ score }: { score: number | null }) {
  return (
    <span className="meter risk">
      <span className={scoreTone(score)} style={{ width: `${Math.max(2, score ?? 0)}%` }} />
    </span>
  );
}

function LevelBadge({ level, score }: { level: Level; score?: number }) {
  return (
    <Badge tone={LEVEL_TONE[level]}>
      {LEVEL_LABEL[level]}
      {score !== undefined ? ` ${num(score, 1)}` : ''}
    </Badge>
  );
}

function CommentConfirm({
  title,
  label,
  placeholder,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  label: string;
  placeholder: string;
  busy: boolean;
  onConfirm: (comment: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [comment, setComment] = useState('');
  return (
    <form
      className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
      onSubmit={(e) => {
        e.preventDefault();
        void onConfirm(comment.trim());
      }}
    >
      <strong>{title}</strong>
      <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder={placeholder} />
      <div className="row">
        <Button size="sm" type="submit" disabled={busy || comment.trim().length < 2}>
          {label}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {tx('verb')`취소`}
        </Button>
      </div>
    </form>
  );
}

// ================================================================ dashboard

function DashboardView({ d, view }: { d: Dashboard; view: View }) {
  const { busy, go } = useRunner(view);
  // Its rows open supplier risks, events and campaigns: their "목록" returns here.
  rememberList('risk_dashboard', {});
  const events = (['critical', 'high', 'medium', 'low'] as Severity[])
    .filter((s) => d.openEvents[s])
    .map(
      (s) => `${{ critical: t`치명`, high: t`중대`, medium: t`보통`, low: t`경미` }[s]} ${d.openEvents[s]}`,
    );
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`공급 리스크 현황`}</h1>
          <p className="subtitle">
            {t`승인·거래정지 협력사 ${d.scored}곳 · 계산 ${when(d.lastComputedAt)} (6시간마다 자동 갱신)`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="risk_dashboard" />
      </div>
      <Kpis>
        {LEVELS.map((l) => (
          <Kpi
            key={l}
            label={LEVEL_LABEL[l]}
            value={d.byLevel[l]}
            tone={LEVEL_TONE[l]}
            disabled={busy}
            onClick={() => void go('risk_list', { levels: [l] })}
          />
        ))}
        <Kpi
          label={t`진행중 이벤트`}
          value={Object.values(d.openEvents).reduce((a, b) => a + (b ?? 0), 0)}
          sub={events.join(' · ') || t`없음`}
          disabled={busy}
          onClick={() => void go('risk_event_list', { open: true })}
        />
        <Kpi
          label={t`단일 공급원 품목`}
          value={d.singleSource.items}
          sub={t`고위험 공급원 ${d.singleSource.risky}개`}
          disabled={busy}
          onClick={() => void go('risk_single_source', {})}
        />
      </Kpis>

      <Section title={t`리스크 상위 협력사`}>
        {d.top.length === 0 ? (
          <div className="muted">{t`계산된 협력사가 없습니다.`}</div>
        ) : (
          <RiskTable rows={d.top} busy={busy} go={go} />
        )}
      </Section>

      {d.rising.length > 0 && (
        <Section title={t`최근 30일 등급 상승`}>
          <ul className="list">
            {d.rising.map((r) => (
              <li key={r.supplier.id}>
                <Button
                  variant="link"
                  className="h-auto p-0"
                  disabled={busy}
                  onClick={() => void go('risk_get', { supplier: r.supplier.id })}
                >
                  {r.supplier.name}
                </Button>
                {r.previousLevel && <Badge tone="neutral">{LEVEL_LABEL[r.previousLevel]}</Badge>}→
                <LevelBadge level={r.level} score={r.score} />
                <span className="muted">{r.topDrivers[0]}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {d.recentEvents.length > 0 && (
        <Section title={t`진행중 리스크 이벤트`}>
          <ul className="list">
            {d.recentEvents.map((e) => (
              <li key={e.id}>
                <Badge tone={SEV_TONE[e.severity]}>{e.severityLabel}</Badge>
                <span className="mono">{e.code}</span>
                <Button
                  variant="link"
                  className="h-auto p-0"
                  disabled={busy}
                  onClick={() => void go('risk_get', { supplier: e.supplier.id })}
                >
                  {e.supplier.name}
                </Button>
                <span>{e.title}</span>
                <span className="muted">
                  {e.categoryLabel} · {e.occurredOn}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={t`ESG 자가진단`}>
        {d.esg.openCampaigns.length === 0 ? (
          <div className="muted">{t`진행중인 캠페인이 없습니다. “협력사 ESG 자가진단 보내자”로 시작하세요.`}</div>
        ) : (
          <ul className="list">
            {d.esg.openCampaigns.map((c) => (
              <li key={c.id}>
                <Button
                  variant="link"
                  className="h-auto p-0"
                  disabled={busy}
                  onClick={() => void go('esg_campaign_get', { campaignId: c.id })}
                >
                  {c.code} {c.name}
                </Button>
                <span className="meter">
                  <span style={{ width: `${c.total ? (c.submitted / c.total) * 100 : 0}%` }} />
                </span>
                <span>{t`제출 ${c.submitted}/${c.total}`}</span>
                {c.toReview > 0 && <Badge tone="warn">{t`검토 대기 ${c.toReview}`}</Badge>}
                <span className="muted">{t`기한 ${c.dueDate ?? '-'}`}</span>
              </li>
            ))}
          </ul>
        )}
        {d.esg.averageScore !== null && (
          <p className="muted m-0">
            {t`확정 협력사 ${d.esg.acceptedSuppliers}곳 평균 ${d.esg.averageScore}점`}
          </p>
        )}
      </Section>
    </>
  );
}

function RiskTable({
  rows,
  busy,
  go,
}: {
  rows: RiskSummary[];
  busy: boolean;
  go: (tool: string, a: Query) => unknown;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t`협력사`}</TableHead>
          <TableHead>{t`리스크`}</TableHead>
          {DIMS.map((d) => (
            <TableHead key={d} className="num">
              {rows[0]?.dimensions[d].label ?? d}
            </TableHead>
          ))}
          <TableHead>{t`주요 요인`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow
            key={r.supplier.id}
            className={`clickable${busy ? ' busy' : ''}`}
            onClick={() => void go('risk_get', { supplier: r.supplier.id })}
          >
            <TableCell>
              {r.supplier.name}
              <div className="muted mono text-xs">
                {r.supplier.code}
                {r.supplier.grade ? t` · 등급 ${r.supplier.grade}` : ''}
                {r.supplier.status === 'suspended' ? t` · 거래정지` : ''}
              </div>
            </TableCell>
            <TableCell className="nowrap">
              <LevelBadge level={r.level} />
              <div>
                <Meter score={r.score} /> <span className="mono">{num(r.score, 1)}</span>
              </div>
            </TableCell>
            {DIMS.map((d) => (
              <TableCell key={d} className={`num ${r.dimensions[d].score === null ? 'muted' : ''}`}>
                {r.dimensions[d].score === null ? '-' : num(r.dimensions[d].score, 0)}
              </TableCell>
            ))}
            <TableCell className="muted text-xs">
              {r.topDrivers.slice(0, 2).map((driver) => (
                <div key={driver}>{driver}</div>
              ))}
              {r.openEvents > 0 && <Badge tone="bad">{t`이벤트 ${r.openEvents}`}</Badge>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ================================================================ supplier list / detail

function RiskListView({ data, view }: { data: Extract<ViewData, { kind: 'risk_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  rememberList('risk_list', query);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`협력사 리스크`}</h1>
          <p className="subtitle">{t`0~100점, 높을수록 위험 · 25 보통 · 50 높음 · 75 심각`}</p>
        </div>
        <Nav go={go} busy={busy} active="risk_list" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`리스크 등급`}
          options={LEVELS.map((l) => ({ value: l, label: LEVEL_LABEL[l] }))}
          selected={(query.levels as string[] | undefined) ?? []}
          onChange={(v) => void go('risk_list', { ...query, levels: v.length ? v : undefined, page: 1 })}
          disabled={busy}
        />
        <NativeSelect
          className="w-auto [&>select]:h-8"
          value={(query.dimension as string) ?? ''}
          disabled={busy}
          aria-label={t`정렬 기준`}
          onChange={(e) =>
            void go('risk_list', { ...query, page: 1, dimension: e.target.value || undefined })
          }
        >
          <option value="">{t`종합 점수 순`}</option>
          {DIMS.map((d) => (
            <option key={d} value={d}>
              {t`${page.items[0]?.dimensions[d].label ?? d} 순`}
            </option>
          ))}
        </NativeSelect>
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`해당하는 협력사가 없습니다.`}</Empty>
      ) : (
        <RiskTable rows={page.items} busy={busy} go={go} />
      )}
      <Pager
        page={page.page}
        shown={page.items.length}
        pageSize={page.pageSize}
        total={page.total}
        busy={busy}
        onPage={(p) => void go('risk_list', { ...query, page: p })}
      />
    </>
  );
}

function SupplierView({ d, view }: { d: RiskDetail; view: View }) {
  const { busy, go } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const [closing, setClosing] = useState<string | null>(null);
  async function recompute() {
    const next = await go('risk_recompute', { supplier: d.supplier.id });
    if (next) setNotice(t`다시 계산했습니다.`);
  }
  async function closeEvent(e: RiskEvent, comment: string) {
    await go('risk_event_close', { eventId: e.id, comment });
    const next = await go('risk_get', { supplier: d.supplier.id });
    if (next) {
      setNotice(t`${e.code}를 종결했습니다.`);
      setClosing(null);
      await view.informModel(t`${e.code} ${d.supplier.name} 리스크 이벤트 종결: ${comment}`);
    }
  }
  const open = d.events.filter((e) => e.status !== 'closed');
  const closed = d.events.filter((e) => e.status === 'closed');
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.supplier.name}</h1>
            <LevelBadge level={d.level} />
          </div>
          <p className="subtitle">
            {d.supplier.code}
            {d.supplier.grade ? t` · 평가 등급 ${d.supplier.grade}` : ''} · {t`계산 ${when(d.computedAt)}`}
            {d.previousLevel && d.levelChangedAt
              ? t` · ${when(d.levelChangedAt)}에 ${LEVEL_LABEL[d.previousLevel]}에서 변경`
              : ''}
          </p>
        </div>
        <div className="row">
          {d.can.write && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void recompute()}>
              {t`다시 계산`}
            </Button>
          )}
          <BackToList go={go} busy={busy} tool="risk_list" />
        </div>
      </div>

      <div className="scorehead">
        <div>
          <div className="muted">{t`종합 리스크`}</div>
          <div className="bigscore">{num(d.score, 1)}</div>
        </div>
        <div className="dims">
          {DIMS.map((k) => {
            const dim = d.dimensions[k];
            return (
              <div key={k} className="dim">
                <span className="dim-label">{dim.label}</span>
                <Meter score={dim.score} />
                <span className="mono num">{dim.score === null ? '-' : num(dim.score)}</span>
                <span className="dim-why muted">
                  {dim.score === null ? t`데이터 없음` : dim.drivers.slice(0, 2).join(' · ')}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <Section title={t`리스크 이벤트`}>
        {open.length === 0 && <div className="muted">{t`진행중인 이벤트가 없습니다.`}</div>}
        {open.map((e) => (
          <div key={e.id} className="event">
            <div className="row">
              <Badge tone={SEV_TONE[e.severity]}>{e.severityLabel}</Badge>
              <Badge tone={EVENT_TONE[e.status]}>{e.statusLabel}</Badge>
              <strong>{e.title}</strong>
              <span className="muted">
                {e.code} · {e.categoryLabel} · {e.occurredOn}
              </span>
              <span className="spacer" />
              {d.can.write && closing !== e.id && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setClosing(e.id)}>
                  {tx('verb')`종결`}
                </Button>
              )}
            </div>
            <p className="event-body">{e.description}</p>
            {e.impact && <p className="event-body muted">{t`영향: ${e.impact}`}</p>}
            {e.mitigation && <p className="event-body muted">{t`대응: ${e.mitigation}`}</p>}
            {e.notes.length > 0 && (
              <ul className="list notes">
                {e.notes.map((n) => (
                  <li key={n.at + n.text}>
                    <span className="muted nowrap">{n.at.slice(0, 10)}</span> {n.text}
                  </li>
                ))}
              </ul>
            )}
            {closing === e.id && (
              <CommentConfirm
                title={t`${e.code} 이벤트를 종결합니다. 리스크 점수가 다시 계산됩니다.`}
                label={tx('verb')`종결`}
                placeholder={t`종결 사유 (예: 복구 완료, 대체 공급원 확보)`}
                busy={busy}
                onCancel={() => setClosing(null)}
                onConfirm={(c) => closeEvent(e, c)}
              />
            )}
          </div>
        ))}
        {closed.length > 0 && (
          <details>
            <summary className="muted">{t`종결된 이벤트 ${closed.length}건`}</summary>
            <ul className="list">
              {closed.map((e) => (
                <li key={e.id}>
                  <span className="mono">{e.code}</span> {e.title}
                  <span className="muted">
                    {e.occurredOn} · {t`종결 ${e.closedAt?.slice(0, 10)}`} {e.closeComment}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Section>

      <Section title={t`재무 (백만원)`}>
        {d.financials.length === 0 ? (
          <div className="muted">{t`재무 정보가 없습니다. “○○ 2025년 재무제표 등록해줘”로 입력하세요.`}</div>
        ) : (
          <FinancialTable rows={d.financials} />
        )}
      </Section>

      {d.singleSourceItems.length > 0 && (
        <Section title={t`단일 공급원 품목 ${d.singleSourceItems.length}개`}>
          <div className="tags">
            {d.singleSourceItems.map((s) => (
              <Tag key={s.item.id}>
                {s.item.code} {s.item.name}
              </Tag>
            ))}
          </div>
        </Section>
      )}

      <Section title={t`ESG 자가진단`}>
        {d.esg.length === 0 ? (
          <div className="muted">{t`요청한 자가진단이 없습니다.`}</div>
        ) : (
          <ul className="list">
            {d.esg.map((e) => (
              <li key={e.id}>
                <Button
                  variant="link"
                  className="h-auto p-0"
                  disabled={busy}
                  onClick={() => void go('esg_response_get', { responseId: e.id })}
                >
                  {e.campaignCode}
                </Button>
                <Badge tone={RESP_TONE[e.status]}>{e.statusLabel}</Badge>
                {e.score !== null && <span>{t`${num(e.score, 1)}점 · ${e.rating}등급`}</span>}
                <span className="muted">{e.campaignName}</span>
              </li>
            ))}
          </ul>
        )}
        {d.minerals && (
          <p className="muted m-0">
            {t`분쟁광물: ${d.minerals.metals.length ? t`광물 ${d.minerals.metals.length}종` : t`사용 안 함`} · 제련소 ${d.minerals.smelters}곳`}
            {d.minerals.byStatus.non_conformant
              ? t` · 미참여·부적합 ${d.minerals.byStatus.non_conformant}`
              : ''}
            {d.minerals.byStatus.unknown ? t` · 확인 불가 ${d.minerals.byStatus.unknown}` : ''}
          </p>
        )}
      </Section>
    </>
  );
}

function FinancialTable({ rows }: { rows: Financial[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t`연도`}</TableHead>
          <TableHead className="num">{t`매출`}</TableHead>
          <TableHead className="num">{t`영업이익`}</TableHead>
          <TableHead className="num">{t`부채비율`}</TableHead>
          <TableHead className="num">{t`유동비율`}</TableHead>
          <TableHead className="num">{t`영업이익률`}</TableHead>
          <TableHead>{t`신용등급`}</TableHead>
          <TableHead>{t`출처`}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((f) => (
          <TableRow key={f.id}>
            <TableCell>{f.fiscalYear}</TableCell>
            <TableCell className="num">{num(f.revenue)}</TableCell>
            <TableCell className={`num${(f.operatingProfit ?? 0) < 0 ? ' warn-text' : ''}`}>
              {num(f.operatingProfit)}
            </TableCell>
            <TableCell className={`num${(f.ratios.debtRatio ?? 0) > 200 ? ' warn-text' : ''}`}>
              {f.ratios.debtRatio === null ? '-' : `${num(f.ratios.debtRatio, 1)}%`}
            </TableCell>
            <TableCell
              className={`num${f.ratios.currentRatio !== null && f.ratios.currentRatio < 100 ? ' warn-text' : ''}`}
            >
              {f.ratios.currentRatio === null ? '-' : `${num(f.ratios.currentRatio, 1)}%`}
            </TableCell>
            <TableCell className="num">
              {f.ratios.operatingMargin === null ? '-' : `${num(f.ratios.operatingMargin, 1)}%`}
            </TableCell>
            <TableCell>
              {f.creditRating ?? '-'}
              {f.ratedBy ? <span className="muted"> ({f.ratedBy})</span> : null}
            </TableCell>
            <TableCell className="muted">{f.source ?? '-'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function FinancialListView({
  data,
  view,
}: {
  data: Extract<ViewData, { kind: 'risk_financial_list' }>;
  view: View;
}) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const [q, setQ] = useState(typeof query.q === 'string' ? query.q : '');
  rememberList('risk_financial_list', query);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`협력사 재무`}</h1>
          <p className="subtitle">{t`협력사별 최근 회계연도 재무와 재무 리스크입니다. 금액 단위: 백만원.`}</p>
        </div>
        <Nav go={go} busy={busy} active="risk_financial_list" />
      </div>
      <FilterBar>
        <SearchBox
          value={q}
          onChange={setQ}
          busy={busy}
          placeholder={t`협력사명·코드`}
          onSearch={(value) => void go('risk_financial_list', { ...query, q: value || undefined, page: 1 })}
        />
        <MultiSelect
          label={t`재무 정보`}
          options={[
            { value: 'registered', label: t`등록됨` },
            { value: 'missing', label: t`미등록` },
          ]}
          selected={Array.isArray(query.coverage) ? (query.coverage as string[]) : []}
          disabled={busy}
          onChange={(v) =>
            void go('risk_financial_list', { ...query, coverage: v.length ? v : undefined, page: 1 })
          }
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`조건에 맞는 협력사가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead>{t`연도`}</TableHead>
              <TableHead className="num">{t`매출`}</TableHead>
              <TableHead className="num">{t`부채비율`}</TableHead>
              <TableHead className="num">{t`유동비율`}</TableHead>
              <TableHead>{t`신용등급`}</TableHead>
              <TableHead>{t`재무 리스크`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((r) => (
              <TableRow
                key={r.id}
                className="clickable"
                onClick={() => void go('risk_financial_list', { supplier: r.supplier.id })}
              >
                <TableCell>
                  <strong>{r.supplier.name}</strong>
                  <div className="mono muted">{r.supplier.code}</div>
                </TableCell>
                <TableCell>
                  {r.latest ? (
                    <>
                      {r.latest.fiscalYear}
                      {r.years > 1 && <span className="muted">{t` 외 ${r.years - 1}개년`}</span>}
                    </>
                  ) : (
                    <Badge tone="warn">{t`미등록`}</Badge>
                  )}
                </TableCell>
                <TableCell className="num">{num(r.latest?.revenue)}</TableCell>
                <TableCell className="num">
                  {r.latest?.ratios.debtRatio != null ? `${num(r.latest.ratios.debtRatio, 1)}%` : '-'}
                </TableCell>
                <TableCell className="num">
                  {r.latest?.ratios.currentRatio != null ? `${num(r.latest.ratios.currentRatio, 1)}%` : '-'}
                </TableCell>
                <TableCell>{r.latest?.creditRating ?? '-'}</TableCell>
                <TableCell className="nowrap">
                  {r.financialScore != null ? (
                    <Badge tone={scoreTone(r.financialScore)}>{t`${num(r.financialScore)}점`}</Badge>
                  ) : (
                    <span className="muted">-</span>
                  )}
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
        onPage={(p) => void go('risk_financial_list', { ...query, page: p })}
      />
    </>
  );
}

function FinancialsView({
  data,
  view,
}: {
  data: Extract<ViewData, { kind: 'risk_financials' }>;
  view: View;
}) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`${data.supplier.name} 재무`}</h1>
          <p className="subtitle">
            {data.risk
              ? t`재무 리스크 ${data.risk.dimensions.financial.score ?? '-'}점 · 종합 ${data.risk.levelLabel} ${num(data.risk.score, 1)}점`
              : t`리스크 미계산`}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void go('risk_get', { supplier: data.supplier.id })}
        >
          {t`리스크 보기`}
        </Button>
        <BackToList go={go} busy={busy} tool="risk_financial_list" />
      </div>
      {data.financials.length ? (
        <FinancialTable rows={data.financials} />
      ) : (
        <Empty>{t`재무 정보가 없습니다.`}</Empty>
      )}
      {data.risk && data.risk.dimensions.financial.drivers.length > 0 && (
        <Section title={t`재무 리스크 근거`}>
          <ul className="list">
            {data.risk.dimensions.financial.drivers.map((driver) => (
              <li key={driver}>{driver}</li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

function RecomputedView({ recomputed, changed, view }: { recomputed: number; changed: number; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <Notice tone="success">
        {t`협력사 ${recomputed}곳을 다시 계산했습니다 (등급 변동 ${changed}곳).`}
      </Notice>
      <Button size="sm" disabled={busy} onClick={() => void go('risk_dashboard', {})}>
        {t`현황 보기`}
      </Button>
    </>
  );
}

// ================================================================ events / single source

function EventListView({ data, view }: { data: Extract<ViewData, { kind: 'risk_event_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  rememberList('risk_event_list', query);
  const filter = (args: Query) => void go('risk_event_list', { ...query, ...args, page: 1 });
  const openEvent = (e: RiskEvent) => view.setData({ kind: 'risk_event', event: e, risk: null });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`리스크 이벤트`}</h1>
          <p className="subtitle">{t`화재·부도·제재 같은 소식은 “○○ 공장 화재 리스크 등록해줘”로 기록하세요.`}</p>
        </div>
        <Nav go={go} busy={busy} active="risk_event_list" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={RISK_EVENT_STATUSES.map((v) => ({ value: v, label: RISK_EVENT_STATUS_LABELS[v] }))}
          selected={(query.statuses as string[] | undefined) ?? []}
          onChange={(v) => filter({ statuses: v.length ? v : undefined })}
          disabled={busy}
        />
        <MultiSelect
          label={t`유형`}
          options={RISK_EVENT_CATEGORIES.map((v) => ({ value: v, label: RISK_EVENT_CATEGORY_LABELS[v] }))}
          selected={(query.categories as string[] | undefined) ?? []}
          onChange={(v) => filter({ categories: v.length ? v : undefined })}
          disabled={busy}
        />
        <MultiSelect
          label={t`조건`}
          options={[{ value: 'open', label: t`대응중·모니터링만` }]}
          selected={query.open ? ['open'] : []}
          onChange={(v) => filter({ open: v.includes('open') || undefined })}
          disabled={busy}
          allLabel={t`없음`}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`해당하는 이벤트가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`내용`}</TableHead>
              <TableHead>{t`심각도`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead>{t`발생일`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((e) => (
              <TableRow
                key={e.id}
                className="clickable"
                tabIndex={0}
                onClick={() => openEvent(e)}
                onKeyDown={(ev) => ev.key === 'Enter' && openEvent(e)}
              >
                <TableCell className="mono nowrap">{e.code}</TableCell>
                <TableCell>
                  {e.title}
                  <div className="muted text-xs">
                    {e.categoryLabel}
                    {e.mitigation ? t` · 대응: ${e.mitigation}` : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={SEV_TONE[e.severity]}>{e.severityLabel}</Badge>
                </TableCell>
                <TableCell>
                  <Badge tone={EVENT_TONE[e.status]}>{e.statusLabel}</Badge>
                </TableCell>
                <TableCell>{e.supplier.name}</TableCell>
                <TableCell className="nowrap">{e.occurredOn}</TableCell>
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
        onPage={(p) => void go('risk_event_list', { ...query, page: p })}
      />
    </>
  );
}

function EventResultView({ event, risk, view }: { event: RiskEvent; risk: RiskSummary | null; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{event.code}</h1>
            <Badge tone={SEV_TONE[event.severity]}>{event.severityLabel}</Badge>
            <Badge tone={EVENT_TONE[event.status]}>{event.statusLabel}</Badge>
          </div>
          <p className="subtitle">
            {event.title} · {event.supplier.name} · {event.categoryLabel} · {event.occurredOn}
          </p>
        </div>
        <div className="row">
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void go('risk_get', { supplier: event.supplier.id })}
          >
            {t`협력사 리스크 보기`}
          </Button>
          <BackToList go={go} busy={busy} tool="risk_event_list" />
        </div>
      </div>
      <Section>
        <p className="event-body">{event.description}</p>
        <div className="grid">
          <Field label={t`영향`}>{event.impact}</Field>
          <Field label={t`대응`}>{event.mitigation}</Field>
          <Field label={t`출처`}>{event.source}</Field>
          <Field label={t`등록`}>{event.reportedBy}</Field>
        </div>
      </Section>
      {risk && (
        <div className="scorehead">
          <div>
            <div className="muted">{t`${risk.supplier.name} 종합 리스크`}</div>
            <div className="biggrade">
              <span className="bigscore">{num(risk.score, 1)}</span>
              <LevelBadge level={risk.level} />
            </div>
          </div>
          <div className="muted">{risk.topDrivers.join(' · ')}</div>
        </div>
      )}
    </>
  );
}

function SingleSourceView({
  data,
  view,
}: {
  data: Extract<ViewData, { kind: 'risk_single_source' }>;
  view: View;
}) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  rememberList('risk_single_source', query);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`단일 공급원 품목`}</h1>
          <p className="subtitle">{t`AVL에 유효한 승인 공급원이 하나뿐인 사용중 품목입니다.`}</p>
        </div>
        <Nav go={go} busy={busy} active="risk_single_source" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`조건`}
          options={[{ value: 'riskyOnly', label: t`고위험 공급원만` }]}
          selected={query.riskyOnly ? ['riskyOnly'] : []}
          onChange={(v) =>
            void go('risk_single_source', {
              ...query,
              riskyOnly: v.includes('riskyOnly') || undefined,
              page: 1,
            })
          }
          disabled={busy}
          allLabel={t`없음`}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`단일 공급원 품목이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`품목`}</TableHead>
              <TableHead>{t`공급원`}</TableHead>
              <TableHead>AVL</TableHead>
              <TableHead>{t`공급원 리스크`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((s) => (
              <TableRow
                key={s.item.id}
                className="clickable"
                onClick={() => void go('risk_get', { supplier: s.supplier.id })}
              >
                <TableCell>
                  <span className="mono">{s.item.code}</span> {s.item.name}
                </TableCell>
                <TableCell>{s.supplier.name}</TableCell>
                <TableCell>{s.avlStatusLabel}</TableCell>
                <TableCell className="nowrap">
                  {s.risk ? (
                    <LevelBadge level={s.risk.level} score={s.risk.score} />
                  ) : (
                    <span className="muted">{t`미계산`}</span>
                  )}
                  {s.openEvents > 0 && <Badge tone="bad">{t`이벤트 ${s.openEvents}`}</Badge>}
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
        onPage={(p) => void go('risk_single_source', { ...query, page: p })}
      />
      <p className="muted">{t`대체 공급원은 “○○ 품목 대체 공급원 RFQ 만들어줘”로 찾을 수 있습니다.`}</p>
    </>
  );
}

// ================================================================ ESG questionnaires

function QuestionnaireListView({ list, view }: { list: Questionnaire[]; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`ESG 설문지`}</h1>
          <p className="subtitle">{t`발송에 쓰인 버전은 보존되고, 고치면 새 버전이 됩니다.`}</p>
        </div>
        <Nav go={go} busy={busy} active="esg_questionnaire_list" />
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`코드`}</TableHead>
            <TableHead>{t`이름`}</TableHead>
            <TableHead className="num">{t`문항`}</TableHead>
            <TableHead className="num">{t`배점`}</TableHead>
            <TableHead>{t`분쟁광물`}</TableHead>
            <TableHead className="num">{t`발송`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.map((q) => (
            <TableRow
              key={q.id}
              className="clickable"
              onClick={() => void go('esg_questionnaire_list', { code: q.code })}
            >
              <TableCell className="mono nowrap">
                {q.code} v{q.version}
              </TableCell>
              <TableCell>
                {q.name}
                {!q.active && <Badge tone="neutral">{t`사용 안 함`}</Badge>}
              </TableCell>
              <TableCell className="num">{q.questionCount}</TableCell>
              <TableCell className="num">{q.totalPoints}</TableCell>
              <TableCell>{q.includeMinerals ? t`포함` : '-'}</TableCell>
              <TableCell className="num">{q.campaigns ?? 0}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

const SECTION_LABEL: Record<Question['section'], string> = localized({
  environment: '환경 (E)',
  social: '사회 (S)',
  governance: '지배구조·윤리 (G)',
});
const EVIDENCE_LABEL: Record<Question['evidence'], string> = localized({
  none: '-',
  optional: '선택',
  on_yes: '"예"면 필수',
  required: '필수',
});
const TYPE_LABEL: Record<Question['type'], string> = localized({
  yes_no: '예/아니오',
  choice: '선택형',
  number: '숫자',
  text: '서술',
});

function QuestionnaireView({ q, view }: { q: Questionnaire; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">
            {q.name} <span className="muted mono">v{q.version}</span>
          </h1>
          <p className="subtitle">
            {t`${q.code} · ${q.questionCount}문항 · 배점 ${q.totalPoints}점`}
            {q.includeMinerals ? t` · 분쟁광물 신고 포함` : ''}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => void go('esg_questionnaire_list', {})}
        >
          {t`목록`}
        </Button>
      </div>
      {q.description && <p className="muted">{q.description}</p>}
      {(['environment', 'social', 'governance'] as const).map((s) => {
        const list = (q.questions ?? []).filter((x) => x.section === s);
        if (!list.length) return null;
        return (
          <Section key={s} title={t`${SECTION_LABEL[s]} · ${list.reduce((a, x) => a + x.points, 0)}점`}>
            <Table className="plain" frameClassName="border-0 shadow-none rounded-none">
              <TableBody>
                {list.map((x) => (
                  <TableRow key={x.key}>
                    <TableCell className="mono nowrap">{x.key}</TableCell>
                    <TableCell>
                      {x.text}
                      {x.type === 'choice' && (
                        <div className="muted text-xs">
                          {x.options?.map((o) => `${o.label} ${o.points}`).join(' / ')}
                        </div>
                      )}
                      {x.type === 'yes_no' && !x.yesIsGood && (
                        <div className="muted text-xs">{t`“아니오”가 득점`}</div>
                      )}
                    </TableCell>
                    <TableCell className="nowrap">{TYPE_LABEL[x.type]}</TableCell>
                    <TableCell className="num nowrap">{x.points ? t`${x.points}점` : '-'}</TableCell>
                    <TableCell className="nowrap muted">{t`증빙 ${EVIDENCE_LABEL[x.evidence]}`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        );
      })}
    </>
  );
}

// ================================================================ ESG campaigns

function CampaignListView({
  data,
  view,
}: {
  data: Extract<ViewData, { kind: 'esg_campaign_list' }>;
  view: View;
}) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  rememberList('esg_campaign_list', query);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`ESG 자가진단`}</h1>
          <p className="subtitle">{t`“승인 협력사 전체에 ESG 자가진단 보내자”로 캠페인을 만듭니다.`}</p>
        </div>
        <div className="row">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void go('esg_questionnaire_list', {})}
          >
            {t`설문지`}
          </Button>
          <Nav go={go} busy={busy} active="esg_campaign_list" />
        </div>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={ESG_CAMPAIGN_STATUSES.map((v) => ({ value: v, label: ESG_CAMPAIGN_STATUS_LABELS[v] }))}
          selected={(query.statuses as string[] | undefined) ?? []}
          onChange={(v) =>
            void go('esg_campaign_list', { ...query, statuses: v.length ? v : undefined, page: 1 })
          }
          disabled={busy}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`캠페인이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`이름`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`응답`}</TableHead>
              <TableHead className="num">{t`평균`}</TableHead>
              <TableHead>{t`기한`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((c) => (
              <TableRow
                key={c.id}
                className="clickable"
                onClick={() => void go('esg_campaign_get', { campaignId: c.id })}
              >
                <TableCell className="mono nowrap">{c.code}</TableCell>
                <TableCell>
                  {c.name}
                  <div className="muted text-xs">
                    {c.questionnaire.code} v{c.questionnaire.version}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={CAMPAIGN_TONE[c.status]}>{c.statusLabel}</Badge>
                </TableCell>
                <TableCell className="nowrap">
                  <Progress c={c} />
                </TableCell>
                <TableCell className="num">{c.averageScore ?? '-'}</TableCell>
                <TableCell className="nowrap">{c.dueDate ?? '-'}</TableCell>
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
        onPage={(p) => void go('esg_campaign_list', { ...query, page: p })}
      />
    </>
  );
}

function Progress({ c }: { c: Campaign }) {
  const p = c.progress;
  const done = p.submitted + p.accepted;
  return (
    <>
      <span className="meter">
        <span style={{ width: `${p.total ? (done / p.total) * 100 : 0}%` }} />
      </span>{' '}
      {t`제출 ${done}/${p.total}`}
      {p.accepted ? t` · 확정 ${p.accepted}` : ''}
      {p.submitted ? t` · 검토 대기 ${p.submitted}` : ''}
    </>
  );
}

type CampaignMode = 'none' | 'launch' | 'close' | 'cancel';

function CampaignView({ c, view }: { c: CampaignDetail; view: View }) {
  const { busy, go } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const [mode, setMode] = useState<CampaignMode>('none');
  const [due, setDue] = useState(c.dueDate ?? plusDays(30));
  async function act(tool: string, args: Query, done: string) {
    const next = await go(tool, args);
    if (next) {
      setNotice(done);
      setMode('none');
      await view.informModel(`${c.code} ${c.name}: ${done}`);
    }
  }
  const noPortal = c.responses.filter((r) => r.noPortalAccount);
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{c.code}</h1>
            <Badge tone={CAMPAIGN_TONE[c.status]}>{c.statusLabel}</Badge>
          </div>
          <p className="subtitle">
            {c.name} · {c.questionnaire.name} v{c.questionnaire.version} ({t`${c.questionCount}문항`}
            {c.questionnaire.includeMinerals ? t`, 분쟁광물 포함` : ''}) · {t`담당 ${c.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {c.can.launch && (
            <Button size="sm" disabled={busy} onClick={() => setMode('launch')}>
              {tx('verb')`발송`}
            </Button>
          )}
          {c.can.close && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setMode('close')}>
              {tx('verb')`마감`}
            </Button>
          )}
          {c.can.cancel && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('verb')`취소`}
            </Button>
          )}
          <BackToList go={go} busy={busy} tool="esg_campaign_list" />
        </div>
      </div>
      {c.cancelReason && <Notice tone="error">{t`취소 사유: ${c.cancelReason}`}</Notice>}
      {mode === 'launch' && (
        <form
          className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              'esg_campaign_launch',
              { campaignId: c.id, dueDate: due },
              t`협력사 ${c.progress.total}곳에 발송했습니다.`,
            );
          }}
        >
          <strong>{t`협력사 ${c.progress.total}곳에 자가진단 요청 메일을 보냅니다.`}</strong>
          {noPortal.length > 0 && (
            <span className="warn-text">
              {t`포털 계정이 없는 ${noPortal.length}곳(${noPortal.map((r) => r.supplier.name).join(', ')})은 응답할 수 없습니다.`}
            </span>
          )}
          <Label className="font-normal">
            {t`응답 기한`}
            <Input
              className="h-8 w-auto"
              type="date"
              value={due}
              min={today()}
              onChange={(e) => setDue(e.target.value)}
              required
            />
          </Label>
          <div className="row">
            <Button size="sm" type="submit" disabled={busy || !due}>
              {tx('verb')`발송`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {tx('verb')`취소`}
            </Button>
          </div>
        </form>
      )}
      {mode === 'close' && (
        <form
          className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
          onSubmit={(e) => {
            e.preventDefault();
            void act('esg_campaign_close', { campaignId: c.id }, t`마감했습니다.`);
          }}
        >
          <strong>{t`캠페인을 마감합니다.`}</strong>
          <span className="muted">
            {t`아직 제출하지 않은 ${c.progress.open + c.progress.returned}곳은 기한 마감으로 처리되어 컴플라이언스 리스크에 반영됩니다. 제출된 응답은 마감 후에도 확정할 수 있습니다.`}
          </span>
          <div className="row">
            <Button size="sm" type="submit" disabled={busy}>
              {tx('verb')`마감`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {tx('verb')`취소`}
            </Button>
          </div>
        </form>
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`캠페인을 취소합니다.`}
          actionLabel={t`캠페인 취소`}
          danger
          busy={busy}
          onConfirm={(reason) => act('esg_campaign_cancel', { campaignId: c.id, reason }, t`취소했습니다.`)}
          onCancel={() => setMode('none')}
        />
      )}
      <div className="grid">
        <Field label={t`응답 기한`}>{c.dueDate}</Field>
        <Field label={t`진행`}>
          <Progress c={c} />
        </Field>
        <Field label={t`평균 점수`}>{c.averageScore !== null ? t`${c.averageScore}점` : null}</Field>
        <Field label={t`발송`}>{c.launchedAt ? when(c.launchedAt) : null}</Field>
      </div>
      {c.message && <p className="muted">{c.message}</p>}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`협력사`}</TableHead>
            <TableHead>{t`상태`}</TableHead>
            <TableHead className="num">{t`점수`}</TableHead>
            <TableHead>{t`분쟁광물`}</TableHead>
            <TableHead>{t`제출`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {c.responses.map((r) => (
            <TableRow
              key={r.id}
              className="clickable"
              onClick={() => void go('esg_response_get', { responseId: r.id })}
            >
              <TableCell>
                {r.supplier.name}
                {r.noPortalAccount && (
                  <div>
                    <Badge tone="warn">{t`포털 계정 없음`}</Badge>
                  </div>
                )}
              </TableCell>
              <TableCell>
                <Badge tone={RESP_TONE[r.status]}>{r.statusLabel}</Badge>
                {r.round > 1 && <span className="muted"> {t`${r.round}차`}</span>}
              </TableCell>
              <TableCell className="num">
                {r.score !== null ? `${num(r.score, 1)} ${r.rating}` : '-'}
              </TableCell>
              <TableCell>
                {r.minerals
                  ? t`광물 ${r.minerals.metals} · 제련소 ${r.minerals.smelters}${r.minerals.issues ? t` · 확인 필요 ${r.minerals.issues}` : ''}`
                  : '-'}
              </TableCell>
              <TableCell className="nowrap">{r.submittedAt ? when(r.submittedAt) : '-'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

// ================================================================ ESG response

function ResponseView({ r, view }: { r: ResponseDetail; view: View }) {
  const { busy, go, open } = useRunner(view);
  const setNotice = useContext(NoticeContext);
  const [mode, setMode] = useState<'none' | 'accept' | 'return'>('none');
  const [comment, setComment] = useState('');
  async function review(decision: 'accepted' | 'returned') {
    const next = await go('esg_response_review', {
      responseId: r.id,
      decision,
      comment: comment.trim() || null,
    });
    if (next) {
      const done =
        decision === 'accepted' ? t`확정했습니다 (${r.score}점 ${r.rating}).` : t`보완을 요청했습니다.`;
      setNotice(done);
      setMode('none');
      await view.informModel(t`${r.campaign.code} ${r.supplier.name} ESG 응답: ${done}`);
    }
  }
  const score = r.score ?? r.draftScore;
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{r.supplier.name}</h1>
            <Badge tone={RESP_TONE[r.status]}>{r.statusLabel}</Badge>
            {r.round > 1 && <Badge tone="neutral">{t`${r.round}차`}</Badge>}
          </div>
          <p className="subtitle">
            {r.campaign.code} {r.campaign.name} · {r.questionnaire.code} v{r.questionnaire.version}
            {r.submittedAt ? t` · 제출 ${when(r.submittedAt)}` : ''}
          </p>
        </div>
        <div className="row">
          {r.can.review && (
            <>
              <Button size="sm" disabled={busy} onClick={() => setMode('accept')}>
                {tx('verb')`확정`}
              </Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setMode('return')}>
                {t`보완 요청`}
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void go('esg_campaign_get', { campaignId: r.campaign.id })}
          >
            {t`캠페인`}
          </Button>
          <BackToList go={go} busy={busy} tool="esg_campaign_list" />
        </div>
      </div>
      {mode !== 'none' && (
        <form
          className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
          onSubmit={(e) => {
            e.preventDefault();
            void review(mode === 'accept' ? 'accepted' : 'returned');
          }}
        >
          <strong>
            {mode === 'accept'
              ? t`응답을 확정합니다. ${r.score}점(${r.rating})이 협력사 리스크와 평가 지표에 반영됩니다.`
              : t`협력사에 보완을 요청합니다. 의견이 메일과 포털에 표시됩니다.`}
          </strong>
          <Textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={mode === 'accept' ? t`의견 (선택)` : t`보완할 내용 (2자 이상)`}
          />
          <div className="row">
            <Button
              size="sm"
              type="submit"
              disabled={busy || (mode === 'return' && comment.trim().length < 2)}
            >
              {mode === 'accept' ? tx('verb')`확정` : t`보완 요청`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode('none')}>
              {tx('verb')`취소`}
            </Button>
          </div>
        </form>
      )}
      {r.reviewComment && (
        <Notice tone={r.status === 'returned' ? 'error' : 'info'}>
          {r.reviewedBy
            ? t`검토 의견 (${r.reviewedBy}): ${r.reviewComment}`
            : t`검토 의견: ${r.reviewComment}`}
        </Notice>
      )}
      <div className="scorehead">
        <div>
          <div className="muted">{r.score !== null ? t`자가진단 점수` : t`작성중 점수`}</div>
          <div className="biggrade">
            <span className="bigscore">{score === null ? '-' : num(score, 1)}</span>
            {r.rating && (
              <Badge tone={r.rating === 'A' ? 'ok' : r.rating === 'B' ? 'info' : 'warn'}>{r.rating}</Badge>
            )}
          </div>
        </div>
        {r.sectionScores && (
          <div className="areas">
            {r.sections.map((s) => (
              <div key={s.key} className="area">
                <span>{s.label.split(' ')[0]}</span>
                <span className="meter">
                  <span style={{ width: `${r.sectionScores?.[s.key] ?? 0}%` }} />
                </span>
                <span className="mono num">{r.sectionScores?.[s.key] ?? '-'}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {r.missing.length > 0 && r.status !== 'accepted' && (
        <Notice tone="info">{t`제출 전 남은 항목: ${r.missing.join(', ')}`}</Notice>
      )}
      {r.sections.map((s) => {
        const qs = r.questions.filter((q) => q.section === s.key);
        if (!qs.length) return null;
        return (
          <Section key={s.key} title={s.label}>
            <Table className="plain" frameClassName="border-0 shadow-none rounded-none">
              <TableBody>
                {qs.map((q) => (
                  <TableRow key={q.key}>
                    <TableCell className="mono nowrap">{q.key}</TableCell>
                    <TableCell>
                      {q.text}
                      {q.comment && <div className="muted text-xs">{t`의견: ${q.comment}`}</div>}
                      {q.files.length > 0 && (
                        <div className="tags">
                          {q.files.map((f) => (
                            <Button
                              key={f.id}
                              variant="outline"
                              size="xs"
                              disabled={busy}
                              onClick={() => void open('esg_file_open', { responseId: r.id, fileId: f.id })}
                            >
                              <Paperclip />
                              {f.name}
                            </Button>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className={`nowrap ${q.answer === null ? 'muted' : ''}`}>
                      {answerText(q)}
                    </TableCell>
                    <TableCell
                      className={`num nowrap ${q.earned !== null && q.earned < q.points ? 'warn-text' : ''}`}
                    >
                      {q.points ? `${q.earned ?? 0}/${q.points}` : ''}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        );
      })}
      {r.questionnaire.includeMinerals && (
        <Section title={t`분쟁광물 신고`}>
          {!r.minerals ? (
            <div className="muted">{t`아직 신고하지 않았습니다.`}</div>
          ) : (
            <>
              <p className="m-0">
                {t`사용 광물: ${r.minerals.metalLabels.join(', ') || t`없음`} · 조달 정책 ${r.minerals.policy === true ? t`있음` : r.minerals.policy === false ? t`없음` : '-'}`}
              </p>
              {r.minerals.smelters.length > 0 && (
                <Table className="plain" frameClassName="border-0 shadow-none rounded-none">
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t`광물`}</TableHead>
                      <TableHead>{t`제련소`}</TableHead>
                      <TableHead>ID</TableHead>
                      <TableHead>{t`국가`}</TableHead>
                      <TableHead>RMAP</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.minerals.smelters.map((s) => (
                      <TableRow key={`${s.metal}-${s.name}`}>
                        <TableCell>{s.metalLabel}</TableCell>
                        <TableCell>{s.name}</TableCell>
                        <TableCell className="mono">{s.smelterId ?? '-'}</TableCell>
                        <TableCell>{s.country ?? '-'}</TableCell>
                        <TableCell>
                          <Badge tone={SMELTER_TONE[s.status] ?? 'neutral'}>{s.statusLabel}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {r.minerals.note && <p className="muted">{r.minerals.note}</p>}
            </>
          )}
        </Section>
      )}
    </>
  );
}

// ================================================================ minerals

function MineralsView({ r, view }: { r: MineralsReport; view: View }) {
  const { busy, go } = useRunner(view);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const totals = r.totals;
  const metals = r.metal ?? [];
  rememberList('esg_minerals_report', {
    ...(metals.length ? { metal: metals } : {}),
    ...(issuesOnly ? { issuesOnly: true } : {}),
  });
  const load = (metal: string[], only: boolean) =>
    void go('esg_minerals_report', {
      ...(metal.length ? { metal } : {}),
      ...(only ? { issuesOnly: true } : {}),
    });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`분쟁광물`}</h1>
          <p className="subtitle">
            {t`신고 대상 ${totals.suppliers}곳 · 신고 ${totals.declared}곳 · 확인 필요 ${totals.withIssues}곳 · 제련소 ${totals.smelters}곳`}
          </p>
        </div>
        <Nav go={go} busy={busy} active="esg_minerals_report" />
      </div>
      <FilterBar>
        <MultiSelect
          label={t`광물`}
          options={MINERALS.map((m) => ({ value: m, label: MINERAL_LABELS[m] }))}
          selected={metals}
          onChange={(v) => load(v, issuesOnly)}
          disabled={busy}
        />
        <MultiSelect
          label={t`조건`}
          options={[{ value: 'issuesOnly', label: t`확인 필요만` }]}
          selected={issuesOnly ? ['issuesOnly'] : []}
          onChange={(v) => {
            setIssuesOnly(v.includes('issuesOnly'));
            load(metals, v.includes('issuesOnly'));
          }}
          disabled={busy}
          allLabel={t`없음`}
        />
      </FilterBar>
      <Kpis>
        {(['conformant', 'active', 'unknown', 'non_conformant'] as const).map((s) => (
          <Kpi
            key={s}
            tone={SMELTER_TONE[s]}
            label={
              {
                conformant: t`RMAP 적합`,
                active: t`심사중`,
                unknown: t`확인 불가`,
                non_conformant: t`미참여·부적합`,
              }[s]
            }
            value={totals.byStatus[s] ?? 0}
          />
        ))}
      </Kpis>
      <Section title={t`협력사`}>
        {r.suppliers.length === 0 ? (
          <div className="muted">{t`해당하는 협력사가 없습니다.`}</div>
        ) : (
          <Table className="plain" frameClassName="border-0 shadow-none rounded-none">
            <TableHeader>
              <TableRow>
                <TableHead>{t`협력사`}</TableHead>
                <TableHead>{t`사용 광물`}</TableHead>
                <TableHead className="num">{t`제련소`}</TableHead>
                <TableHead>{t`확인 필요`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.suppliers.map((s) => (
                <TableRow
                  key={s.supplier.id}
                  className="clickable"
                  onClick={() => void go('esg_response_get', { responseId: s.responseId })}
                >
                  <TableCell>
                    {s.supplier.name}
                    <div className="muted text-xs">
                      {s.campaign} · {s.statusLabel}
                    </div>
                  </TableCell>
                  <TableCell>{s.metalLabels.join(', ') || '-'}</TableCell>
                  <TableCell className="num">{s.smelters}</TableCell>
                  <TableCell className={s.issues.length ? 'warn-text' : 'muted'}>
                    {s.issues.join(', ') || t`없음`}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
      {r.smelters.length > 0 && (
        <Section title={t`제련소`}>
          <Table className="plain" frameClassName="border-0 shadow-none rounded-none">
            <TableHeader>
              <TableRow>
                <TableHead>{t`광물`}</TableHead>
                <TableHead>{t`제련소`}</TableHead>
                <TableHead>ID</TableHead>
                <TableHead>RMAP</TableHead>
                <TableHead>{t`신고 협력사`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.smelters.map((s) => (
                <TableRow key={`${s.metalLabel}-${s.smelterId ?? s.name}`}>
                  <TableCell className="nowrap">{s.metalLabel}</TableCell>
                  <TableCell>
                    {s.name}
                    {s.country ? <span className="muted"> · {s.country}</span> : null}
                  </TableCell>
                  <TableCell className="mono">{s.smelterId ?? '-'}</TableCell>
                  <TableCell>
                    <Badge tone={SMELTER_TONE[s.status] ?? 'neutral'}>{s.statusLabel}</Badge>
                  </TableCell>
                  <TableCell className="muted">{s.suppliers.join(', ')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RiskApp />
  </StrictMode>,
);
