import { intlLocale, localized, msg, t, tr } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  Clock,
  Gauge,
  KeyRound,
  Minus,
  MonitorSmartphone,
  RefreshCw,
  ServerCrash,
  ShieldAlert,
  Users,
  Wrench,
} from 'lucide-react';
import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { errorText } from '../App';
import {
  type AlertRule,
  type AlertRules,
  type AlertState,
  api,
  type TrafficOverview,
  type TrafficRange,
} from '../api';
import { fmtNum, Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  Legend,
} from '../components/ui/chart';
import { Input } from '../components/ui/input';
import { Field, Label } from '../components/ui/label';
import { Segmented, Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/misc';
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import {
  CODE_LABELS,
  fmtAgo,
  fmtAlertValue,
  fmtBytes,
  fmtMs,
  fmtPct,
  fmtTimeSec,
  type LogFilters,
  logPath,
  STATUS_LABELS,
} from '../lib/mcp-format';
import { cn } from '../lib/utils';

/** `label`/`long` are message ids: show them with `tr()`. */
const RANGES: { value: TrafficRange; label: string; long: string }[] = [
  { value: '1h', label: msg('1시간'), long: msg('최근 1시간') },
  { value: '6h', label: msg('6시간'), long: msg('최근 6시간') },
  { value: '24h', label: msg('24시간'), long: msg('최근 24시간') },
  { value: '7d', label: msg('7일'), long: msg('최근 7일') },
  { value: '30d', label: msg('30일'), long: msg('최근 30일') },
];
const REFRESH_MS = 30_000;

/* Status colors are reserved for state (ok uses the first categorical slot); each ships with a legend label. */
const requestsConfig = () =>
  ({
    ok: { label: t`정상`, color: 'var(--chart-1)' },
    clientFailed: { label: t`요청·입력 오류`, color: 'var(--chart-2)' },
    serverFailed: { label: t`서버 오류`, color: 'var(--status-critical)' },
    unauthorized: { label: t`인증 실패`, color: 'var(--status-warning)' },
  }) satisfies ChartConfig;
const latencyConfig = () =>
  ({
    p50: { label: t`p50 (중앙값)`, color: 'var(--chart-1)' },
    p95: { label: 'p95', color: 'var(--chart-2)' },
  }) satisfies ChartConfig;

function tickFormatter(bucketSec: number) {
  return (iso: string) => {
    const d = new Date(iso);
    const hm = d.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', hour12: false });
    if (bucketSec < 3600) return hm;
    return `${d.getMonth() + 1}/${d.getDate()} ${bucketSec >= 43_200 ? '' : hm}`.trim();
  };
}
function bucketLabel(iso: unknown, bucketSec: number) {
  const d = new Date(String(iso));
  const end = new Date(d.getTime() + bucketSec * 1000);
  const f = (x: Date) =>
    x.toLocaleString(intlLocale(), {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  return `${f(d)} – ${end.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

type Drill = (f: LogFilters) => void;
type TabKey = 'tools' | 'users' | 'views' | 'errors' | 'alerts';

export function TrafficPage({ go }: { go: (to: string) => void }) {
  const [range, setRange] = useState<TrafficRange>('24h');
  const [auto, setAuto] = useState(true);
  const [tab, setTab] = useState<TabKey>('tools');
  const { data, error, loading, reload } = useLoad(
    () => api.get<TrafficOverview>(`/mcp/traffic?range=${range}`),
    [range],
  );
  const alerts = useLoad(() => api.get<AlertState>('/mcp/alerts'));
  const reloadAlerts = alerts.reload;
  useEffect(() => {
    if (!auto) return;
    const id = window.setInterval(() => {
      void reload();
      void reloadAlerts();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [auto, reload, reloadAlerts]);
  const rangeLong = tr(RANGES.find((r) => r.value === range)!.long);
  // Drill-downs keep the dashboard's period unless they name their own window.
  const drill: Drill = (f) => go(logPath(f.from || f.id ? f : { range, ...f }));
  const open = alerts.data?.open ?? [];

  return (
    <>
      <PageHeader
        title={t`MCP 트래픽 관측`}
        description={t`Claude·ChatGPT 등 MCP 클라이언트가 /mcp 엔드포인트로 보낸 모든 요청의 처리량, 오류, 지연 시간과 사용 현황입니다. 숫자나 행을 누르면 해당 요청 로그로 이동합니다.`}
        actions={
          <>
            <Segmented
              label={t`조회 기간`}
              value={range}
              onValueChange={setRange}
              options={RANGES.map((r) => ({ value: r.value, label: tr(r.label) }))}
            />
            <div className="flex items-center gap-2 pl-1">
              <Switch id="auto-refresh" checked={auto} onCheckedChange={setAuto} />
              <Label
                htmlFor="auto-refresh"
                className="text-muted-foreground text-xs font-normal"
              >{t`30초 자동 새로고침`}</Label>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void reload();
                void reloadAlerts();
              }}
              disabled={loading}
            >
              <RefreshCw className={cn(loading && 'animate-spin')} />
              {t`새로고침`}
            </Button>
          </>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {open.length > 0 && (
        <Notice tone="error">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium">{t`진행 중인 알림 ${open.length}건`}</span>
            {open.map((a) => (
              <span key={a.id}>
                {a.label} {fmtAlertValue(a.rule, a.lastValue)}{' '}
                <span className="text-muted-foreground">
                  ({t`기준 ${fmtAlertValue(a.rule, a.threshold)}`} · {fmtAgo(a.openedAt)})
                </span>
              </span>
            ))}
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setTab('alerts')}>
              {t`알림 보기`}
            </Button>
          </div>
        </Notice>
      )}
      {!data ? (
        <LoadingSkeleton />
      ) : (
        <TrafficBody
          data={data}
          rangeLong={rangeLong}
          drill={drill}
          tab={tab}
          setTab={setTab}
          alerts={
            <AlertsPanel
              state={alerts.data}
              error={alerts.error}
              onSaved={(s) => alerts.setData(s)}
              drill={drill}
            />
          }
          openAlerts={open.length}
        />
      )}
    </>
  );
}

function LoadingSkeleton() {
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8'].map((k) => (
          <Skeleton key={k} className="h-[108px] rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-[340px] rounded-xl" />
    </div>
  );
}

function TrafficBody({
  data,
  rangeLong,
  drill,
  tab,
  setTab,
  alerts,
  openAlerts,
}: {
  data: TrafficOverview;
  rangeLong: string;
  drill: Drill;
  tab: TabKey;
  setTab: (t: TabKey) => void;
  alerts: ReactNode;
  openAlerts: number;
}) {
  const s = data.summary;
  const p = data.previous;
  const nothing = s.requests === 0 && s.authFailures === 0 && s.discovery === 0;
  const clientErrors = s.errors - s.serverErrors;
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="text-muted-foreground -mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span>
          {rangeLong} · {new Date(data.from).toLocaleString(intlLocale())} ~{' '}
          {/* The last bucket ends in the future; show the period up to now. */}
          {new Date(Math.min(Date.parse(data.to), Date.parse(data.generatedAt))).toLocaleString(intlLocale())}
        </span>
        <span aria-hidden="true">·</span>
        <span>{t`갱신 ${new Date(data.generatedAt).toLocaleTimeString(intlLocale())}`}</span>
        <span aria-hidden="true">·</span>
        <span>
          {p
            ? t`증감은 직전 같은 길이 기간 대비`
            : t`직전 기간은 보관 기간(${data.retentionDays ?? '–'}일)을 벗어나 증감을 표시하지 않습니다`}
        </span>
      </div>

      <section aria-label={t`핵심 지표`} className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi
          icon={<Activity />}
          label={t`요청`}
          value={fmtNum(s.requests)}
          delta={delta(s.requests, p?.requests)}
          hint={t`분당 ${data.perMinuteNow.toFixed(1)}건 (최근 5분)`}
          onClick={() => drill({})}
        />
        <Kpi
          icon={<ServerCrash />}
          label={t`오류율`}
          value={fmtPct(s.errorRate, 2)}
          delta={pointDelta(s.errorRate, p?.errorRate)}
          upIsBad
          hint={t`서버 ${fmtNum(s.serverErrors)} · 요청·입력 ${fmtNum(clientErrors)}`}
          onClick={() => drill({ status: 'errors' })}
        />
        <Kpi
          icon={<ShieldAlert />}
          label={t`서버 오류율`}
          value={fmtPct(s.serverErrorRate, 2)}
          delta={pointDelta(s.serverErrorRate, p?.serverErrorRate)}
          upIsBad
          hint={t`서버 오류 ${fmtNum(s.serverErrors)}건 · 한도 초과 ${fmtNum(s.rateLimited)}건`}
          onClick={() => drill({ status: 'server' })}
        />
        <Kpi
          icon={<Clock />}
          label={t`p95 응답 시간`}
          value={fmtMs(s.p95)}
          delta={delta(s.p95, p?.p95)}
          upIsBad
          hint={t`도구 실행·화면 읽기 기준 · p50 ${fmtMs(s.p50)} · p99 ${fmtMs(s.p99)}`}
          onClick={() => drill({ minMs: '1000' })}
        />
        <Kpi
          icon={<Users />}
          label={t`활성 사용자`}
          value={fmtNum(s.activeUsers)}
          delta={delta(s.activeUsers, p?.activeUsers)}
          hint={t`연결 클라이언트 ${fmtNum(s.clients)}`}
          onClick={() => setTab('users')}
        />
        <Kpi
          icon={<Wrench />}
          label={t`도구 호출`}
          value={fmtNum(s.toolCalls)}
          delta={delta(s.toolCalls, p?.toolCalls)}
          hint={t`앱 화면 로드 ${fmtNum(s.viewLoads)}회`}
          onClick={() => drill({ method: 'tools/call' })}
        />
        <Kpi
          icon={<KeyRound />}
          label={t`인증 실패`}
          value={fmtNum(s.authFailures)}
          delta={delta(s.authFailures, p?.authFailures)}
          upIsBad
          hint={t`토큰 없는 탐색 요청 ${fmtNum(s.discovery)}건 (정상)`}
          onClick={() => drill({ status: 'auth' })}
        />
        <Kpi
          icon={<Gauge />}
          label={t`수신 / 송신`}
          value={`${fmtBytes(s.bytesIn)} / ${fmtBytes(s.bytesOut)}`}
          delta={delta(s.bytesOut, p?.bytesOut)}
          hint={t`요청 본문 / 응답 본문 합계`}
          small
        />
      </section>

      {nothing && (
        <Notice
          tone="info"
          className="mb-0"
        >{t`이 기간에 기록된 MCP 요청이 없습니다. Claude·ChatGPT에서 커넥터를 연결해 사용하면 여기에 표시됩니다.`}</Notice>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <RequestsCard data={data} drill={drill} className="xl:col-span-2" />
        <ClientsCard data={data} drill={drill} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <LatencyCard data={data} drill={drill} />
        <MethodsCard data={data} drill={drill} />
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)} className="gap-3">
        <TabsList>
          <TabsTrigger value="tools">{t`도구 (${data.tools.length})`}</TabsTrigger>
          <TabsTrigger value="users">{t`사용자 (${data.users.length})`}</TabsTrigger>
          <TabsTrigger value="views">{t`앱 화면 (${data.views.length})`}</TabsTrigger>
          <TabsTrigger value="errors">{t`오류 (${fmtNum(s.errors + s.authFailures)})`}</TabsTrigger>
          <TabsTrigger value="alerts">
            <BellRing className={cn('size-3.5', openAlerts > 0 && 'text-destructive')} />
            {openAlerts > 0 ? t`알림 (${openAlerts})` : t`알림`}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="tools">
          <ToolsTable data={data} drill={drill} />
        </TabsContent>
        <TabsContent value="users">
          <UsersTable data={data} drill={drill} />
        </TabsContent>
        <TabsContent value="views">
          <ViewsTable data={data} drill={drill} />
        </TabsContent>
        <TabsContent value="errors">
          <ErrorsPanel data={data} drill={drill} />
        </TabsContent>
        <TabsContent value="alerts">{alerts}</TabsContent>
      </Tabs>
    </div>
  );
}

interface Delta {
  text: string;
  dir: 'up' | 'down' | 'flat';
}
function delta(cur: number | null, prev: number | null | undefined): Delta | null {
  if (cur === null || prev === null || prev === undefined) return null;
  if (prev === 0) return cur === 0 ? { text: t`변화 없음`, dir: 'flat' } : { text: t`신규`, dir: 'up' };
  const pct = ((cur - prev) / prev) * 100;
  if (Math.abs(pct) < 0.5) return { text: t`변화 없음`, dir: 'flat' };
  const abs = Math.abs(pct);
  return { text: `${abs >= 100 ? abs.toFixed(0) : abs.toFixed(1)}%`, dir: pct > 0 ? 'up' : 'down' };
}
function pointDelta(cur: number | null, prev: number | null | undefined): Delta | null {
  if (cur === null || prev === null || prev === undefined) return null;
  const pp = (cur - prev) * 100;
  if (Math.abs(pp) < 0.01) return { text: t`변화 없음`, dir: 'flat' };
  return { text: `${Math.abs(pp).toFixed(2)}%p`, dir: pp > 0 ? 'up' : 'down' };
}

function Kpi({
  icon,
  label,
  value,
  delta: d,
  hint,
  upIsBad,
  small,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  delta: Delta | null;
  hint: string;
  upIsBad?: boolean;
  small?: boolean;
  /** Opens the matching request log (or tab). */
  onClick?: () => void;
}) {
  const Arrow = d?.dir === 'up' ? ArrowUpRight : d?.dir === 'down' ? ArrowDownRight : Minus;
  const bad = d && d.dir !== 'flat' && (d.dir === 'up') === Boolean(upIsBad);
  const good = d && d.dir !== 'flat' && !bad;
  const card = (
    <Card className={cn('h-full gap-0 py-4', onClick && 'hover:border-ring/60 transition-colors')}>
      <CardContent className="px-4">
        <div className="text-muted-foreground flex items-center justify-between text-xs font-medium [&_svg]:size-4">
          {label}
          {icon}
        </div>
        <div className={cn('tabular mt-2 font-semibold tracking-tight', small ? 'text-lg' : 'text-2xl')}>
          {value}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {d && (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 font-medium',
                bad && 'text-destructive',
                good && 'text-success',
                !bad && !good && 'text-muted-foreground',
              )}
              title={t`직전 같은 길이 기간 대비`}
            >
              <Arrow className="size-3.5" aria-hidden="true" />
              {d.dir === 'down' ? t`감소 ` : d.dir === 'up' && d.text !== t`신규` ? t`증가 ` : ''}
              {d.text}
            </span>
          )}
          <span className="text-muted-foreground truncate" title={hint}>
            {hint}
          </span>
        </div>
      </CardContent>
    </Card>
  );
  if (!onClick) return card;
  return (
    <button
      type="button"
      onClick={onClick}
      title={t`${label} 자세히 보기`}
      className="focus-visible:ring-ring/50 rounded-xl text-left outline-none focus-visible:ring-[3px]"
    >
      {card}
    </button>
  );
}

function ChartOrTable({ chart, table, label }: { chart: ReactNode; table: ReactNode; label: string }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <>
      <CardAction>
        <Segmented
          label={t`${label} 보기 방식`}
          value={view}
          onValueChange={setView}
          options={[
            { value: 'chart', label: t`차트` },
            { value: 'table', label: t`표` },
          ]}
          className="[&>button]:h-7 [&>button]:px-2.5 [&>button]:text-xs"
        />
      </CardAction>
      <div className="col-span-full">{view === 'chart' ? chart : table}</div>
    </>
  );
}

type SeriesRow = TrafficOverview['series'][number] & { clientFailed: number };
const withClientFailed = (data: TrafficOverview): SeriesRow[] =>
  data.series.map((r) => ({ ...r, clientFailed: Math.max(0, r.failed - r.serverFailed) }));

/** The request log for one bucket of the series. */
function bucketFilters(iso: string, bucketSec: number): LogFilters {
  const from = new Date(iso);
  return { from: from.toISOString(), to: new Date(from.getTime() + bucketSec * 1000).toISOString() };
}

function RequestsCard({
  data,
  drill,
  className,
}: {
  data: TrafficOverview;
  drill: Drill;
  className?: string;
}) {
  const tick = tickFormatter(data.bucketSec);
  const unit = data.bucketSec >= 3600 ? t`${data.bucketSec / 3600}시간` : t`${data.bucketSec / 60}분`;
  const rows = withClientFailed(data);
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{t`요청 추이`}</CardTitle>
        <CardDescription>{t`${unit} 단위 요청 수 · 막대를 누르면 그 구간의 요청 로그를 엽니다`}</CardDescription>
        <ChartOrTable
          label={t`요청 추이`}
          chart={
            <div className="grid gap-3 pt-2">
              <Legend config={requestsConfig()} />
              <ChartContainer
                config={requestsConfig()}
                className="aspect-auto h-[260px] w-full [&_.recharts-bar-rectangle]:cursor-pointer"
              >
                <BarChart
                  data={rows}
                  margin={{ left: 0, right: 4, top: 4 }}
                  barCategoryGap={1}
                  onClick={(state) => {
                    const label = state?.activeLabel;
                    if (label !== undefined && label !== null)
                      drill(bucketFilters(String(label), data.bucketSec));
                  }}
                >
                  <CartesianGrid vertical={false} stroke="var(--grid)" />
                  <XAxis
                    dataKey="t"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={32}
                    tickFormatter={tick}
                  />
                  <YAxis tickLine={false} axisLine={false} allowDecimals={false} width={40} tickMargin={4} />
                  <ChartTooltip
                    cursor={{ fill: 'var(--muted)' }}
                    content={<ChartTooltipContent labelFormatter={(l) => bucketLabel(l, data.bucketSec)} />}
                  />
                  {/* 2px surface gap between stacked segments, rounded data end on the top segment only. */}
                  <Bar dataKey="ok" stackId="a" fill="var(--color-ok)" stroke="var(--card)" strokeWidth={1} />
                  <Bar
                    dataKey="clientFailed"
                    stackId="a"
                    fill="var(--color-clientFailed)"
                    stroke="var(--card)"
                    strokeWidth={1}
                  />
                  <Bar
                    dataKey="serverFailed"
                    stackId="a"
                    fill="var(--color-serverFailed)"
                    stroke="var(--card)"
                    strokeWidth={1}
                  />
                  <Bar
                    dataKey="unauthorized"
                    stackId="a"
                    fill="var(--color-unauthorized)"
                    stroke="var(--card)"
                    strokeWidth={1}
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ChartContainer>
            </div>
          }
          table={<SeriesTable data={data} drill={drill} />}
        />
      </CardHeader>
    </Card>
  );
}

function SeriesTable({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  const rows = withClientFailed(data)
    .filter((r) => r.ok + r.failed + r.unauthorized > 0)
    .reverse();
  return (
    <div className="max-h-[296px] overflow-y-auto pt-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`구간`}</TableHead>
            <TableHead className="text-right">{t`정상`}</TableHead>
            <TableHead className="text-right">{t`요청·입력 오류`}</TableHead>
            <TableHead className="text-right">{t`서버 오류`}</TableHead>
            <TableHead className="text-right">{t`인증 실패`}</TableHead>
            <TableHead className="text-right">p50</TableHead>
            <TableHead className="text-right">p95</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="tabular">
          {rows.length === 0 && <TableEmpty colSpan={7}>{t`요청이 없습니다.`}</TableEmpty>}
          {rows.map((r) => (
            <TableRow key={r.t}>
              <TableCell>
                <LinkButton onClick={() => drill(bucketFilters(r.t, data.bucketSec))}>
                  {bucketLabel(r.t, data.bucketSec)}
                </LinkButton>
              </TableCell>
              <TableCell className="text-right">{fmtNum(r.ok)}</TableCell>
              <TableCell className="text-right">{fmtNum(r.clientFailed)}</TableCell>
              <TableCell className="text-right">
                <ErrorCount n={r.serverFailed} />
              </TableCell>
              <TableCell className="text-right">{fmtNum(r.unauthorized)}</TableCell>
              <TableCell className="text-right">{fmtMs(r.p50)}</TableCell>
              <TableCell className="text-right">{fmtMs(r.p95)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * A point with no neighbour draws no line segment; give it a dot so a lone bucket of traffic
 * still shows up on the chart.
 */
function isolatedDot(rows: TrafficOverview['series'], key: 'p50' | 'p95', color: string) {
  return (props: { cx?: number; cy?: number; index?: number }): ReactElement => {
    const i = props.index ?? -1;
    const lone = rows[i]?.[key] !== null && rows[i - 1]?.[key] == null && rows[i + 1]?.[key] == null;
    if (!lone || props.cx === undefined || props.cy === undefined) return <g key={`${key}-${i}`} />;
    return <circle key={`${key}-${i}`} cx={props.cx} cy={props.cy} r={3} fill={color} />;
  };
}

function LatencyCard({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  const tick = tickFormatter(data.bucketSec);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`응답 시간`}</CardTitle>
        <CardDescription>{t`도구 실행·화면 읽기 요청의 구간별 p50 / p95 (목록 조회 같은 프로토콜 요청 제외)`}</CardDescription>
        <ChartOrTable
          label={t`응답 시간`}
          chart={
            <div className="grid gap-3 pt-2">
              <Legend config={latencyConfig()} />
              <ChartContainer config={latencyConfig()} className="aspect-auto h-[240px] w-full">
                <LineChart data={data.series} margin={{ left: 0, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} stroke="var(--grid)" />
                  <XAxis
                    dataKey="t"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={32}
                    tickFormatter={tick}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={52}
                    tickFormatter={(v: number) => fmtMs(v)}
                  />
                  <ChartTooltip
                    cursor={{ stroke: 'var(--border)' }}
                    content={
                      <ChartTooltipContent
                        labelFormatter={(l) => bucketLabel(l, data.bucketSec)}
                        valueFormatter={(v) => fmtMs(v)}
                      />
                    }
                  />
                  <Line
                    dataKey="p50"
                    type="monotone"
                    stroke="var(--color-p50)"
                    strokeWidth={2}
                    dot={isolatedDot(data.series, 'p50', 'var(--color-p50)')}
                    activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }}
                  />
                  <Line
                    dataKey="p95"
                    type="monotone"
                    stroke="var(--color-p95)"
                    strokeWidth={2}
                    dot={isolatedDot(data.series, 'p95', 'var(--color-p95)')}
                    activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }}
                  />
                </LineChart>
              </ChartContainer>
            </div>
          }
          table={<SeriesTable data={data} drill={drill} />}
        />
      </CardHeader>
    </Card>
  );
}

function ShareBar({ value, max }: { value: number; max: number }) {
  return (
    <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full" aria-hidden="true">
      <div
        className="bg-chart-1 h-full rounded-full"
        style={{ width: `${max ? (value / max) * 100 : 0}%` }}
      />
    </div>
  );
}

/** Inline text button that opens a drill-down. */
function LinkButton({
  onClick,
  children,
  title,
}: {
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="hover:text-primary focus-visible:ring-ring/50 rounded-sm text-left underline-offset-2 outline-none hover:underline focus-visible:ring-[3px]"
    >
      {children}
    </button>
  );
}

function ClientsCard({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  const total = data.hosts.reduce((a, h) => a + h.requests, 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MonitorSmartphone className="text-muted-foreground size-4" />
          {t`MCP 클라이언트`}
        </CardTitle>
        <CardDescription>{t`호스트별 요청 비중과 상태`}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data.hosts.length === 0 && (
          <p className="text-muted-foreground py-8 text-center text-sm">{t`연결 기록이 없습니다.`}</p>
        )}
        {data.hosts.map((h) => (
          <div key={h.host} className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <div className="min-w-0">
                <LinkButton onClick={() => drill({ host: h.host })}>
                  <span className="font-medium">{h.label}</span>
                </LinkButton>
                {h.clientName && (
                  <span className="text-muted-foreground ml-1.5 truncate font-mono text-xs">
                    {h.clientName}
                    {h.clientVersion ? ` ${h.clientVersion}` : ''}
                  </span>
                )}
              </div>
              <span className="tabular text-sm font-medium">{fmtPct(total ? h.requests / total : 0, 0)}</span>
            </div>
            <ShareBar value={h.requests} max={total} />
            <div className="text-muted-foreground tabular flex flex-wrap gap-x-3 text-xs">
              <span>{t`요청 ${fmtNum(h.requests)}`}</span>
              <span>{t`사용자 ${fmtNum(h.users)}`}</span>
              {h.errors > 0 ? (
                <LinkButton onClick={() => drill({ host: h.host, status: 'errors' })}>
                  <span className={cn(h.serverErrors > 0 && 'text-destructive')}>
                    {t`오류 ${fmtNum(h.errors)}`}
                    {h.serverErrors > 0 ? t` (서버 ${fmtNum(h.serverErrors)})` : ''}
                  </span>
                </LinkButton>
              ) : (
                <span>{t`오류 0`}</span>
              )}
              <span>p95 {fmtMs(h.p95)}</span>
              <span>{t`최근 ${fmtAgo(h.lastSeen)}`}</span>
            </div>
          </div>
        ))}
        <AuthMethods data={data} />
      </CardContent>
    </Card>
  );
}

const AUTH_LABELS: Record<string, string> = localized({ oauth: 'OAuth (SSO)', pat: '개인 액세스 토큰' });

/** OAuth vs personal access tokens (ADR-0021). */
function AuthMethods({ data }: { data: TrafficOverview }) {
  const rows = data.authMethods ?? [];
  const total = rows.reduce((a, r) => a + r.requests, 0);
  if (!rows.length) return null;
  return (
    <div className="grid gap-3 border-t pt-4">
      <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
        <KeyRound className="size-3.5" />
        {t`인증 방식`}
      </div>
      {rows.map((r) => (
        <div key={r.method} className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium">{AUTH_LABELS[r.method] ?? r.method}</span>
            <span className="tabular text-sm font-medium">{fmtPct(total ? r.requests / total : 0, 0)}</span>
          </div>
          <ShareBar value={r.requests} max={total} />
          <div className="text-muted-foreground tabular flex flex-wrap gap-x-3 text-xs">
            <span>{t`요청 ${fmtNum(r.requests)}`}</span>
            <span>{t`사용자 ${fmtNum(r.users)}`}</span>
            {r.method === 'pat' && <span>{t`토큰 ${fmtNum(r.tokens)}`}</span>}
            <span>{t`오류 ${fmtNum(r.errors)}`}</span>
            <span>{t`인증 거부 ${fmtNum(r.rejected)}`}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

const METHOD_LABELS: Record<string, string> = localized({
  initialize: '세션 시작',
  'notifications/initialized': '초기화 완료 알림',
  'tools/list': '도구 목록',
  'tools/call': '도구 실행',
  'resources/list': '리소스 목록',
  'resources/read': '리소스·화면 읽기',
  'resources/templates/list': '리소스 템플릿 목록',
  'prompts/list': '프롬프트 목록',
  'prompts/get': '프롬프트 가져오기',
  ping: '연결 확인',
});

function MethodsCard({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`JSON-RPC 메서드`}</CardTitle>
        <CardDescription>{t`프로토콜 메서드별 요청량, 오류와 응답 크기`}</CardDescription>
      </CardHeader>
      <CardContent className="px-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`메서드`}</TableHead>
              <TableHead className="text-right">{t`요청`}</TableHead>
              <TableHead className="text-right">{t`오류`}</TableHead>
              <TableHead className="text-right">p50</TableHead>
              <TableHead className="text-right">p95</TableHead>
              <TableHead className="text-right">{t`평균 응답`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular">
            {data.methods.length === 0 && <TableEmpty colSpan={6}>{t`요청이 없습니다.`}</TableEmpty>}
            {data.methods.map((m) => (
              <TableRow key={m.method}>
                <TableCell>
                  <LinkButton onClick={() => drill({ method: m.method })}>
                    <Mono>{m.method}</Mono>
                  </LinkButton>
                  {METHOD_LABELS[m.method] && (
                    <div className="text-muted-foreground text-xs">{METHOD_LABELS[m.method]}</div>
                  )}
                </TableCell>
                <TableCell className="text-right">{fmtNum(m.requests)}</TableCell>
                <TableCell className="text-right">
                  <ErrorCount
                    n={m.errors}
                    server={m.serverErrors}
                    onClick={() => drill({ method: m.method, status: 'errors' })}
                  />
                </TableCell>
                <TableCell className="text-right">{fmtMs(m.p50)}</TableCell>
                <TableCell className="text-right">{fmtMs(m.p95)}</TableCell>
                <TableCell className="text-right">{fmtBytes(m.avgBytes)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** Error count; red only when the server caused some of them (a 4xx is the caller's to fix). */
function ErrorCount({ n, server, onClick }: { n: number; server?: number; onClick?: () => void }) {
  if (!n) return <span className="text-muted-foreground">0</span>;
  const own = server ?? n;
  const body = (
    <span className={cn('font-medium', own > 0 ? 'text-destructive' : 'text-foreground')}>
      {fmtNum(n)}
      {server !== undefined && server > 0 && server !== n && (
        <span className="text-muted-foreground font-normal">{t` (서버 ${fmtNum(server)})`}</span>
      )}
    </span>
  );
  return onClick ? <LinkButton onClick={onClick}>{body}</LinkButton> : body;
}

function ToolsTable({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  const max = Math.max(1, ...data.tools.map((t) => t.calls));
  return (
    <Card className="py-2">
      <CardContent className="px-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`도구`}</TableHead>
              <TableHead>{t`그룹`}</TableHead>
              <TableHead className="w-[18%]">{t`호출`}</TableHead>
              <TableHead className="text-right">{t`오류`}</TableHead>
              <TableHead className="text-right">{t`권한 거부`}</TableHead>
              <TableHead className="text-right">{t`사용자`}</TableHead>
              <TableHead className="text-right">p50</TableHead>
              <TableHead className="text-right">p95</TableHead>
              <TableHead className="text-right">{t`최대`}</TableHead>
              <TableHead className="text-right">{t`최근`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular">
            {data.tools.length === 0 && (
              <TableEmpty colSpan={10}>{t`이 기간에 도구 호출이 없습니다.`}</TableEmpty>
            )}
            {data.tools.map((tool) => (
              <TableRow key={tool.tool}>
                <TableCell>
                  <LinkButton onClick={() => drill({ method: 'tools/call', target: tool.tool })}>
                    <div className="font-medium">{tool.title}</div>
                  </LinkButton>
                  <Mono className="text-muted-foreground block">{tool.tool}</Mono>
                </TableCell>
                <TableCell>
                  <Badge variant="secondary">{tool.group}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="w-10 shrink-0 text-right">{fmtNum(tool.calls)}</span>
                    <ShareBar value={tool.calls} max={max} />
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <ErrorCount
                    n={tool.errors}
                    server={tool.serverErrors}
                    onClick={() => drill({ method: 'tools/call', target: tool.tool, status: 'errors' })}
                  />
                </TableCell>
                <TableCell className="text-right">
                  {tool.denied ? fmtNum(tool.denied) : <span className="text-muted-foreground">0</span>}
                </TableCell>
                <TableCell className="text-right">{fmtNum(tool.users)}</TableCell>
                <TableCell className="text-right">{fmtMs(tool.p50)}</TableCell>
                <TableCell className="text-right">{fmtMs(tool.p95)}</TableCell>
                <TableCell className="text-right">{fmtMs(tool.max)}</TableCell>
                <TableCell className="text-muted-foreground text-right whitespace-nowrap">
                  {fmtAgo(tool.last)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function UsersTable({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  return (
    <Card className="py-2">
      <CardContent className="px-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`사용자`}</TableHead>
              <TableHead>{t`부서`}</TableHead>
              <TableHead>{t`클라이언트`}</TableHead>
              <TableHead className="text-right">{t`요청`}</TableHead>
              <TableHead className="text-right">{t`도구 호출`}</TableHead>
              <TableHead className="text-right">{t`오류`}</TableHead>
              <TableHead className="text-right">{t`최근 활동`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular">
            {data.users.length === 0 && (
              <TableEmpty colSpan={7}>{t`인증된 사용자 요청이 없습니다.`}</TableEmpty>
            )}
            {data.users.map((u) => (
              <TableRow key={u.userId}>
                <TableCell>
                  <LinkButton onClick={() => drill({ user: u.userId })} title={t`이 사용자의 요청 로그`}>
                    <div className="font-medium">{u.name}</div>
                  </LinkButton>
                  {u.email && <div className="text-muted-foreground text-xs">{u.email}</div>}
                </TableCell>
                <TableCell>{u.department ?? <span className="text-muted-foreground">–</span>}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {u.hosts.map((h) => (
                      <Badge key={h} variant="outline">
                        {h}
                      </Badge>
                    ))}
                    {u.authMethods?.includes('pat') && <Badge variant="info">PAT</Badge>}
                  </div>
                </TableCell>
                <TableCell className="text-right">{fmtNum(u.requests)}</TableCell>
                <TableCell className="text-right">{fmtNum(u.toolCalls)}</TableCell>
                <TableCell className="text-right">
                  <ErrorCount n={u.errors} onClick={() => drill({ user: u.userId, status: 'errors' })} />
                </TableCell>
                <TableCell className="text-muted-foreground text-right whitespace-nowrap">
                  {fmtAgo(u.last)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function ViewsTable({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  const max = Math.max(1, ...data.views.map((v) => v.loads));
  return (
    <Card className="py-2">
      <CardContent className="px-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`MCP 앱 화면`}</TableHead>
              <TableHead className="w-[30%]">{t`로드`}</TableHead>
              <TableHead className="text-right">p95</TableHead>
              <TableHead className="text-right">{t`평균 크기`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular">
            {data.views.length === 0 && (
              <TableEmpty colSpan={4}>{t`이 기간에 로드된 앱 화면이 없습니다.`}</TableEmpty>
            )}
            {data.views.map((v) => (
              <TableRow key={v.uri}>
                <TableCell>
                  <LinkButton onClick={() => drill({ method: 'resources/read', target: v.uri })}>
                    <div className="font-medium">{v.view}</div>
                  </LinkButton>
                  <Mono className="text-muted-foreground block">{v.uri}</Mono>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="w-10 shrink-0 text-right">{fmtNum(v.loads)}</span>
                    <ShareBar value={v.loads} max={max} />
                  </div>
                </TableCell>
                <TableCell className="text-right">{fmtMs(v.p95)}</TableCell>
                <TableCell className="text-right">{fmtBytes(v.avgBytes)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** `label` is a message id: show it with `tr()`. */
const STAGE_LABELS = { request: msg('요청'), tool: msg('도구 실행'), auth: msg('인증') } as const;

function ErrorsPanel({ data, drill }: { data: TrafficOverview; drill: Drill }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-5">
      <Card className="py-4 xl:col-span-2">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">{t`오류 코드별`}</CardTitle>
          <CardDescription>{t`인증·요청·도구 실행 단계의 실패 원인 · 코드를 누르면 해당 요청만 봅니다`}</CardDescription>
        </CardHeader>
        <CardContent className="px-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`코드`}</TableHead>
                <TableHead>{t`단계`}</TableHead>
                <TableHead className="text-right">{t`건수`}</TableHead>
                <TableHead className="text-right">{t`최근`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular">
              {data.errorCodes.length === 0 && <TableEmpty colSpan={4}>{t`오류가 없습니다.`}</TableEmpty>}
              {data.errorCodes.map((e) => (
                <TableRow key={`${e.stage}:${e.code}`}>
                  <TableCell className="max-w-[220px]">
                    <LinkButton
                      onClick={() => drill({ code: e.code, status: e.stage === 'auth' ? 'auth' : 'errors' })}
                    >
                      <Mono>{e.code}</Mono>
                    </LinkButton>
                    {e.server && (
                      <Badge variant="destructive" className="ml-1.5">
                        {t`서버`}
                      </Badge>
                    )}
                    {CODE_LABELS[e.code] && (
                      <div className="text-muted-foreground truncate text-xs">{CODE_LABELS[e.code]}</div>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">{tr(STAGE_LABELS[e.stage])}</TableCell>
                  <TableCell className="text-right">{fmtNum(e.count)}</TableCell>
                  <TableCell className="text-muted-foreground text-right text-xs whitespace-nowrap">
                    {fmtAgo(e.last)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card className="py-4 xl:col-span-3">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">{t`최근 오류`}</CardTitle>
          <CardDescription>{t`가장 최근 25건 · 토큰 없는 탐색 요청(정상 OAuth 절차)은 제외 · 행을 누르면 요청 상세`}</CardDescription>
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => drill({ status: 'errors' })}>
              {t`전체 오류 로그`}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="px-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`시각`}</TableHead>
                <TableHead>{t`유형`}</TableHead>
                <TableHead>{t`대상`}</TableHead>
                <TableHead>{t`코드 · 메시지`}</TableHead>
                <TableHead>{t`사용자`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.recentErrors.length === 0 && <TableEmpty colSpan={5}>{t`오류가 없습니다.`}</TableEmpty>}
              {data.recentErrors.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="tabular text-xs whitespace-nowrap">
                    <LinkButton onClick={() => drill({ id: String(e.id) })} title={t`요청 상세`}>
                      {fmtTimeSec(e.at)}
                    </LinkButton>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Badge variant={e.kind === 'unauthorized' ? 'warning' : 'destructive'}>
                        {STATUS_LABELS[e.kind as keyof typeof STATUS_LABELS] ?? e.kind}
                      </Badge>
                      {e.server && <Badge variant="outline">{t`서버`}</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-[220px]">
                    <Mono>{e.method}</Mono>
                    {e.target && (
                      <div className="text-muted-foreground truncate font-mono text-xs" title={e.target}>
                        {e.target}
                      </div>
                    )}
                    {e.host && (
                      <div className="text-muted-foreground text-xs whitespace-nowrap">{e.host}</div>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[320px]">
                    <Mono>
                      {e.code ?? '–'}
                      {e.httpStatus ? ` · HTTP ${e.httpStatus}` : ''}
                    </Mono>
                    {(e.message || (e.code && CODE_LABELS[e.code])) && (
                      <div className="text-muted-foreground truncate text-xs" title={e.message ?? undefined}>
                        {e.message ?? (e.code ? CODE_LABELS[e.code] : '')}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">
                    {e.user ?? <span className="text-muted-foreground">–</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ alerts (ADR-0029) */

type RuleKey = 'serverErrorRate' | 'authFailures' | 'slowP95' | 'rateLimited';
/** `label`/`hint` are message ids: show them with `tr()`. */
const RULE_FIELDS: { key: RuleKey; rule: AlertRule; label: string; hint: string; unit: string }[] = [
  {
    key: 'serverErrorRate',
    rule: 'server_error_rate',
    label: msg('서버 오류율'),
    hint: msg('창 안 요청 중 서버 원인 실패(5xx·내부 오류)의 비율'),
    unit: '%',
  },
  {
    key: 'authFailures',
    rule: 'auth_failures',
    label: msg('인증 실패'),
    hint: msg('토큰 없는 탐색 요청을 뺀 인증 실패 건수 (토큰 만료 폭증, IdP 장애)'),
    unit: msg('건'),
  },
  {
    key: 'slowP95',
    rule: 'slow_p95',
    label: msg('응답 지연 (p95)'),
    hint: msg('도구 실행·화면 읽기 요청의 p95 응답 시간'),
    unit: 'ms',
  },
  {
    key: 'rateLimited',
    rule: 'rate_limited',
    label: msg('요청 한도 초과'),
    hint: msg('요청 한도(429)에 걸린 건수'),
    unit: msg('건'),
  },
];

/** Thresholds as typed: percent for the error rate, whole numbers for the rest. */
type Draft = Omit<AlertRules, RuleKey> & Record<RuleKey, { enabled: boolean; threshold: string }>;
const toDraft = (r: AlertRules): Draft => ({
  ...r,
  serverErrorRate: {
    enabled: r.serverErrorRate.enabled,
    threshold: String(Number((r.serverErrorRate.threshold * 100).toFixed(2))),
  },
  authFailures: { enabled: r.authFailures.enabled, threshold: String(r.authFailures.threshold) },
  slowP95: { enabled: r.slowP95.enabled, threshold: String(r.slowP95.threshold) },
  rateLimited: { enabled: r.rateLimited.enabled, threshold: String(r.rateLimited.threshold) },
});
const fromDraft = (d: Draft): AlertRules => ({
  enabled: d.enabled,
  windowMinutes: Number(d.windowMinutes),
  minRequests: Number(d.minRequests),
  serverErrorRate: {
    enabled: d.serverErrorRate.enabled,
    threshold: Number(d.serverErrorRate.threshold) / 100,
  },
  authFailures: { enabled: d.authFailures.enabled, threshold: Number(d.authFailures.threshold) },
  slowP95: { enabled: d.slowP95.enabled, threshold: Number(d.slowP95.threshold) },
  rateLimited: { enabled: d.rateLimited.enabled, threshold: Number(d.rateLimited.threshold) },
});

function duration(fromIso: string, toIso: string | null) {
  const ms = (toIso ? new Date(toIso).getTime() : Date.now()) - new Date(fromIso).getTime();
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? t`${m}분` : t`${Math.floor(m / 60)}시간 ${m % 60}분`;
}

function AlertsPanel({
  state,
  error,
  onSaved,
  drill,
}: {
  state: AlertState | null;
  error: string | null;
  onSaved: (s: AlertState) => void;
  drill: Drill;
}) {
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!state) return <Skeleton className="h-[320px] rounded-xl" />;
  const openByRule = new Map(state.open.map((a) => [a.rule, a]));
  const ruleDrill: Record<AlertRule, LogFilters> = {
    server_error_rate: { status: 'server' },
    auth_failures: { status: 'auth' },
    slow_p95: { minMs: String(state.rules.slowP95.threshold) },
    rate_limited: { code: 'rate_limited', status: 'errors' },
  };
  const windowFilters = (): LogFilters => ({
    from: new Date(Date.now() - state.rules.windowMinutes * 60_000).toISOString(),
    to: new Date().toISOString(),
  });
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-5">
      <div className="grid gap-4 xl:col-span-3">
        <Card className="py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-sm">{t`현재 상태`}</CardTitle>
            <CardDescription>
              {state.rules.enabled
                ? t`최근 ${state.rules.windowMinutes}분 기준 · 서버가 1분마다 평가합니다`
                : t`알림이 꺼져 있습니다. 아래 규칙에서 켤 수 있습니다.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t`규칙`}</TableHead>
                  <TableHead className="text-right">{t`현재 값`}</TableHead>
                  <TableHead className="text-right">{t`기준`}</TableHead>
                  <TableHead>{t`상태`}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="tabular">
                {state.measures.map((m) => {
                  const open = openByRule.get(m.rule);
                  return (
                    <TableRow key={m.rule}>
                      <TableCell>
                        <LinkButton onClick={() => drill({ ...windowFilters(), ...ruleDrill[m.rule] })}>
                          {m.label}
                        </LinkButton>
                      </TableCell>
                      <TableCell className="text-right">{fmtAlertValue(m.rule, m.value)}</TableCell>
                      <TableCell className="text-muted-foreground text-right">
                        {fmtAlertValue(m.rule, m.threshold)}
                      </TableCell>
                      <TableCell>
                        {!state.rules.enabled || !m.enabled ? (
                          <Badge variant="secondary">{t`꺼짐`}</Badge>
                        ) : open ? (
                          <Badge variant="destructive">{t`발생 중 · ${duration(open.openedAt, null)}`}</Badge>
                        ) : m.breached ? (
                          <Badge variant="warning">{t`기준 초과 (다음 평가에서 발생)`}</Badge>
                        ) : m.value === null ? (
                          <Badge variant="outline">{t`표본 부족`}</Badge>
                        ) : (
                          <Badge variant="success">{t`정상`}</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card className="py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-sm">{t`알림 이력`}</CardTitle>
            <CardDescription>{t`최근 30건 · 발생과 해소 때 MCP 관리 권한(admin:mcp)이 있는 사용자에게 메일을 보냅니다`}</CardDescription>
          </CardHeader>
          <CardContent className="px-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t`규칙`}</TableHead>
                  <TableHead>{t`발생`}</TableHead>
                  <TableHead>{t`해소`}</TableHead>
                  <TableHead className="text-right">{t`최고 값`}</TableHead>
                  <TableHead className="text-right">{t`기준`}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="tabular">
                {state.history.length === 0 && (
                  <TableEmpty colSpan={5}>{t`발생한 알림이 없습니다.`}</TableEmpty>
                )}
                {state.history.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>{a.label}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      <LinkButton
                        onClick={() =>
                          drill({
                            from: new Date(
                              new Date(a.openedAt).getTime() - state.rules.windowMinutes * 60_000,
                            ).toISOString(),
                            to: a.resolvedAt ?? new Date().toISOString(),
                            ...ruleDrill[a.rule],
                          })
                        }
                      >
                        {fmtTimeSec(a.openedAt)}
                      </LinkButton>
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {a.resolvedAt ? (
                        <>
                          {fmtTimeSec(a.resolvedAt)}{' '}
                          <span className="text-muted-foreground">
                            ({duration(a.openedAt, a.resolvedAt)})
                          </span>
                        </>
                      ) : (
                        <Badge variant="destructive">{t`진행 중`}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">{fmtAlertValue(a.rule, a.peakValue)}</TableCell>
                    <TableCell className="text-muted-foreground text-right">
                      {fmtAlertValue(a.rule, a.threshold)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
      <AlertRulesCard state={state} onSaved={onSaved} />
    </div>
  );
}

function AlertRulesCard({ state, onSaved }: { state: AlertState; onSaved: (s: AlertState) => void }) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(state.rules));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(fromDraft(draft)) !== JSON.stringify(state.rules);
  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const next = await api.put<AlertState>('/mcp/alert-rules', fromDraft(draft));
      onSaved(next);
      setDraft(toDraft(next.rules));
      setMessage({ ok: true, text: t`저장했습니다. 다음 평가(1분 이내)부터 적용됩니다.` });
    } catch (err) {
      setMessage({ ok: false, text: errorText(err) });
    } finally {
      setSaving(false);
    }
  };
  const setRule = (key: RuleKey, patch: Partial<Draft[RuleKey]>) =>
    setDraft((d) => ({ ...d, [key]: { ...d[key], ...patch } }));
  return (
    <Card className="py-4 xl:col-span-2">
      <CardHeader className="px-4">
        <CardTitle className="text-sm">{t`알림 규칙`}</CardTitle>
        <CardDescription>{t`최근 N분 동안의 값이 기준을 넘으면 알림이 발생하고, 기준 아래로 내려가면 해소됩니다.`}</CardDescription>
        <CardAction>
          <div className="flex items-center gap-2">
            <Switch
              id="alerts-enabled"
              checked={draft.enabled}
              onCheckedChange={(v) => setDraft((d) => ({ ...d, enabled: v }))}
            />
            <Label htmlFor="alerts-enabled" className="text-xs font-normal">
              {draft.enabled ? t`켜짐` : t`꺼짐`}
            </Label>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4 px-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t`평가 창 (분)`} htmlFor="alerts-window" hint={t`5–120분`}>
            <Input
              id="alerts-window"
              type="number"
              min={5}
              max={120}
              value={draft.windowMinutes}
              onChange={(e) => setDraft((d) => ({ ...d, windowMinutes: Number(e.target.value) }))}
            />
          </Field>
          <Field
            label={t`최소 요청 수`}
            htmlFor="alerts-min"
            hint={t`비율·p95 규칙은 이보다 적으면 판단하지 않음`}
          >
            <Input
              id="alerts-min"
              type="number"
              min={1}
              value={draft.minRequests}
              onChange={(e) => setDraft((d) => ({ ...d, minRequests: Number(e.target.value) }))}
            />
          </Field>
        </div>
        {RULE_FIELDS.map((f) => (
          <div key={f.key} className="grid gap-2 border-t pt-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`rule-${f.key}`} className="text-sm">
                {tr(f.label)}
              </Label>
              <Switch
                id={`rule-${f.key}`}
                checked={draft[f.key].enabled}
                onCheckedChange={(v) => setRule(f.key, { enabled: v })}
                aria-label={t`${tr(f.label)} 규칙 사용`}
              />
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={0}
                step={f.unit === '%' ? 0.1 : 1}
                className="w-32"
                aria-label={t`${tr(f.label)} 기준`}
                value={draft[f.key].threshold}
                disabled={!draft[f.key].enabled}
                onChange={(e) => setRule(f.key, { threshold: e.target.value })}
              />
              <span className="text-muted-foreground text-sm">{tr(f.unit)}</span>
            </div>
            <p className="text-muted-foreground text-xs">{tr(f.hint)}</p>
          </div>
        ))}
        {message && (
          <Notice tone={message.ok ? 'success' : 'error'} className="mb-0">
            {message.text}
          </Notice>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDraft(toDraft(state.defaults))}
            disabled={saving}
          >
            {t`기본값으로`}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDraft(toDraft(state.rules))}
            disabled={saving || !dirty}
          >
            {t`되돌리기`}
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={saving || !dirty}>
            {t`저장`}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
