import { intlLocale, localized, msg, t, tr } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  Gauge,
  KeyRound,
  LayoutPanelTop,
  Minus,
  MonitorSmartphone,
  RefreshCw,
  ServerCrash,
  Users,
  Wrench,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { api, type TrafficOverview, type TrafficRange } from '../api';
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
import { Label } from '../components/ui/label';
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
    failed: { label: t`오류`, color: 'var(--status-critical)' },
    unauthorized: { label: t`인증 실패`, color: 'var(--status-warning)' },
  }) satisfies ChartConfig;
const latencyConfig = () =>
  ({
    p50: { label: t`p50 (중앙값)`, color: 'var(--chart-1)' },
    p95: { label: 'p95', color: 'var(--chart-2)' },
  }) satisfies ChartConfig;

const fmtMs = (v: number | null | undefined) =>
  v === null || v === undefined ? '–' : v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}s` : `${v}ms`;
const fmtPct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined ? '–' : `${(v * 100).toFixed(digits)}%`;
function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}
function fmtAgo(iso: string | null) {
  if (!iso) return '–';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return t`방금`;
  if (s < 3600) return t`${Math.floor(s / 60)}분 전`;
  if (s < 86_400) return t`${Math.floor(s / 3600)}시간 전`;
  return t`${Math.floor(s / 86_400)}일 전`;
}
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

export function TrafficPage() {
  const [range, setRange] = useState<TrafficRange>('24h');
  const [auto, setAuto] = useState(true);
  const { data, error, loading, reload } = useLoad(
    () => api.get<TrafficOverview>(`/mcp/traffic?range=${range}`),
    [range],
  );
  useEffect(() => {
    if (!auto) return;
    const id = window.setInterval(() => void reload(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [auto, reload]);
  const rangeLong = tr(RANGES.find((r) => r.value === range)!.long);

  return (
    <>
      <PageHeader
        title={t`MCP 트래픽 관측`}
        description={t`Claude·ChatGPT 등 MCP 클라이언트가 /mcp 엔드포인트로 보낸 모든 요청의 처리량, 오류, 지연 시간과 사용 현황입니다.`}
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
            <Button variant="outline" size="sm" onClick={() => void reload()} disabled={loading}>
              <RefreshCw className={cn(loading && 'animate-spin')} />
              {t`새로고침`}
            </Button>
          </>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {!data ? <LoadingSkeleton /> : <TrafficBody data={data} rangeLong={rangeLong} />}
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

function TrafficBody({ data, rangeLong }: { data: TrafficOverview; rangeLong: string }) {
  const s = data.summary;
  const p = data.previous;
  const nothing = s.requests === 0 && s.authFailures === 0 && s.discovery === 0;
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="text-muted-foreground -mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span>
          {rangeLong} · {new Date(data.from).toLocaleString(intlLocale())} ~{' '}
          {new Date(data.to).toLocaleString(intlLocale())}
        </span>
        <span aria-hidden="true">·</span>
        <span>{t`갱신 ${new Date(data.generatedAt).toLocaleTimeString(intlLocale())}`}</span>
        <span aria-hidden="true">·</span>
        <span>{t`증감은 직전 같은 길이 기간 대비`}</span>
      </div>

      <section aria-label={t`핵심 지표`} className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi
          icon={<Activity />}
          label={t`요청`}
          value={fmtNum(s.requests)}
          delta={delta(s.requests, p.requests)}
          hint={t`분당 ${data.perMinuteNow.toFixed(1)}건 (최근 5분)`}
        />
        <Kpi
          icon={<ServerCrash />}
          label={t`오류율`}
          value={fmtPct(s.errorRate, 2)}
          delta={pointDelta(s.errorRate, p.errorRate)}
          upIsBad
          hint={t`오류 ${fmtNum(s.errors)}건`}
        />
        <Kpi
          icon={<Clock />}
          label={t`p95 응답 시간`}
          value={fmtMs(s.p95)}
          delta={delta(s.p95, p.p95)}
          upIsBad
          hint={`p50 ${fmtMs(s.p50)} · p99 ${fmtMs(s.p99)}`}
        />
        <Kpi
          icon={<Users />}
          label={t`활성 사용자`}
          value={fmtNum(s.activeUsers)}
          delta={delta(s.activeUsers, p.activeUsers)}
          hint={t`연결 클라이언트 ${fmtNum(s.clients)}`}
        />
        <Kpi
          icon={<Wrench />}
          label={t`도구 호출`}
          value={fmtNum(s.toolCalls)}
          delta={delta(s.toolCalls, p.toolCalls)}
          hint={t`앱 화면 로드 ${fmtNum(s.viewLoads)}회`}
        />
        <Kpi
          icon={<KeyRound />}
          label={t`인증 실패`}
          value={fmtNum(s.authFailures)}
          delta={delta(s.authFailures, p.authFailures)}
          upIsBad
          hint={t`토큰 없는 탐색 요청 ${fmtNum(s.discovery)}건 (정상)`}
        />
        <Kpi
          icon={<Gauge />}
          label={t`수신 / 송신`}
          value={`${fmtBytes(s.bytesIn)} / ${fmtBytes(s.bytesOut)}`}
          delta={delta(s.bytesOut, p.bytesOut)}
          hint={t`요청 본문 / 응답 본문 합계`}
          small
        />
        <Kpi
          icon={<LayoutPanelTop />}
          label={t`MCP 앱 화면`}
          value={fmtNum(s.viewLoads)}
          delta={delta(s.viewLoads, p.viewLoads)}
          hint={t`화면 종류 ${data.views.length}개`}
        />
      </section>

      {nothing && (
        <Notice
          tone="info"
          className="mb-0"
        >{t`이 기간에 기록된 MCP 요청이 없습니다. Claude·ChatGPT에서 커넥터를 연결해 사용하면 여기에 표시됩니다.`}</Notice>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <RequestsCard data={data} className="xl:col-span-2" />
        <ClientsCard data={data} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <LatencyCard data={data} />
        <MethodsCard data={data} />
      </div>

      <Tabs defaultValue="tools" className="gap-3">
        <TabsList>
          <TabsTrigger value="tools">{t`도구 (${data.tools.length})`}</TabsTrigger>
          <TabsTrigger value="users">{t`사용자 (${data.users.length})`}</TabsTrigger>
          <TabsTrigger value="views">{t`앱 화면 (${data.views.length})`}</TabsTrigger>
          <TabsTrigger value="errors">{t`오류 (${data.recentErrors.length})`}</TabsTrigger>
        </TabsList>
        <TabsContent value="tools">
          <ToolsTable data={data} />
        </TabsContent>
        <TabsContent value="users">
          <UsersTable data={data} />
        </TabsContent>
        <TabsContent value="views">
          <ViewsTable data={data} />
        </TabsContent>
        <TabsContent value="errors">
          <ErrorsPanel data={data} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

interface Delta {
  text: string;
  dir: 'up' | 'down' | 'flat';
}
function delta(cur: number | null, prev: number | null): Delta | null {
  if (cur === null || prev === null) return null;
  if (prev === 0) return cur === 0 ? { text: t`변화 없음`, dir: 'flat' } : { text: t`신규`, dir: 'up' };
  const pct = ((cur - prev) / prev) * 100;
  if (Math.abs(pct) < 0.5) return { text: t`변화 없음`, dir: 'flat' };
  const abs = Math.abs(pct);
  return { text: `${abs >= 100 ? abs.toFixed(0) : abs.toFixed(1)}%`, dir: pct > 0 ? 'up' : 'down' };
}
function pointDelta(cur: number | null, prev: number | null): Delta | null {
  if (cur === null || prev === null) return null;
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
}: {
  icon: ReactNode;
  label: string;
  value: string;
  delta: Delta | null;
  hint: string;
  upIsBad?: boolean;
  small?: boolean;
}) {
  const Arrow = d?.dir === 'up' ? ArrowUpRight : d?.dir === 'down' ? ArrowDownRight : Minus;
  const bad = d && d.dir !== 'flat' && (d.dir === 'up') === Boolean(upIsBad);
  const good = d && d.dir !== 'flat' && !bad;
  return (
    <Card className="gap-0 py-4">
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
          <span className="text-muted-foreground truncate">{hint}</span>
        </div>
      </CardContent>
    </Card>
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

function RequestsCard({ data, className }: { data: TrafficOverview; className?: string }) {
  const tick = tickFormatter(data.bucketSec);
  const unit = data.bucketSec >= 3600 ? t`${data.bucketSec / 3600}시간` : t`${data.bucketSec / 60}분`;
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{t`요청 추이`}</CardTitle>
        <CardDescription>{t`${unit} 단위 요청 수 · 정상 / 오류 / 인증 실패`}</CardDescription>
        <ChartOrTable
          label={t`요청 추이`}
          chart={
            <div className="grid gap-3 pt-2">
              <Legend config={requestsConfig()} />
              <ChartContainer config={requestsConfig()} className="aspect-auto h-[260px] w-full">
                <BarChart data={data.series} margin={{ left: 0, right: 4, top: 4 }} barCategoryGap={1}>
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
                    dataKey="failed"
                    stackId="a"
                    fill="var(--color-failed)"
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
          table={<SeriesTable data={data} />}
        />
      </CardHeader>
    </Card>
  );
}

function SeriesTable({ data }: { data: TrafficOverview }) {
  const rows = data.series.filter((r) => r.ok + r.failed + r.unauthorized > 0).reverse();
  return (
    <div className="max-h-[296px] overflow-y-auto pt-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`구간`}</TableHead>
            <TableHead className="text-right">{t`정상`}</TableHead>
            <TableHead className="text-right">{t`오류`}</TableHead>
            <TableHead className="text-right">{t`인증 실패`}</TableHead>
            <TableHead className="text-right">p50</TableHead>
            <TableHead className="text-right">p95</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="tabular">
          {rows.length === 0 && <TableEmpty colSpan={6}>{t`요청이 없습니다.`}</TableEmpty>}
          {rows.map((r) => (
            <TableRow key={r.t}>
              <TableCell>{bucketLabel(r.t, data.bucketSec)}</TableCell>
              <TableCell className="text-right">{fmtNum(r.ok)}</TableCell>
              <TableCell className="text-right">{fmtNum(r.failed)}</TableCell>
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

function LatencyCard({ data }: { data: TrafficOverview }) {
  const tick = tickFormatter(data.bucketSec);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`응답 시간`}</CardTitle>
        <CardDescription>{t`인증된 요청의 구간별 p50 / p95 (밀리초)`}</CardDescription>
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
                    dot={false}
                    activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }}
                    connectNulls
                  />
                  <Line
                    dataKey="p95"
                    type="monotone"
                    stroke="var(--color-p95)"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }}
                    connectNulls
                  />
                </LineChart>
              </ChartContainer>
            </div>
          }
          table={<SeriesTable data={data} />}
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

function ClientsCard({ data }: { data: TrafficOverview }) {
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
                <span className="font-medium">{h.label}</span>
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
              <span>{t`오류 ${fmtNum(h.errors)}`}</span>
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

function MethodsCard({ data }: { data: TrafficOverview }) {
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
                  <Mono>{m.method}</Mono>
                  {METHOD_LABELS[m.method] && (
                    <div className="text-muted-foreground text-xs">{METHOD_LABELS[m.method]}</div>
                  )}
                </TableCell>
                <TableCell className="text-right">{fmtNum(m.requests)}</TableCell>
                <TableCell className="text-right">
                  <ErrorCount n={m.errors} />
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

function ErrorCount({ n }: { n: number }) {
  return n ? (
    <span className="text-destructive font-medium">{fmtNum(n)}</span>
  ) : (
    <span className="text-muted-foreground">0</span>
  );
}

function ToolsTable({ data }: { data: TrafficOverview }) {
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
            {data.tools.map((t) => (
              <TableRow key={t.tool}>
                <TableCell>
                  <div className="font-medium">{t.title}</div>
                  <Mono className="text-muted-foreground">{t.tool}</Mono>
                </TableCell>
                <TableCell>
                  <Badge variant="secondary">{t.group}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="w-10 shrink-0 text-right">{fmtNum(t.calls)}</span>
                    <ShareBar value={t.calls} max={max} />
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <ErrorCount n={t.errors} />
                </TableCell>
                <TableCell className="text-right">
                  {t.denied ? fmtNum(t.denied) : <span className="text-muted-foreground">0</span>}
                </TableCell>
                <TableCell className="text-right">{fmtNum(t.users)}</TableCell>
                <TableCell className="text-right">{fmtMs(t.p50)}</TableCell>
                <TableCell className="text-right">{fmtMs(t.p95)}</TableCell>
                <TableCell className="text-right">{fmtMs(t.max)}</TableCell>
                <TableCell className="text-muted-foreground text-right whitespace-nowrap">
                  {fmtAgo(t.last)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function UsersTable({ data }: { data: TrafficOverview }) {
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
                  <div className="font-medium">{u.name}</div>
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
                  <ErrorCount n={u.errors} />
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

function ViewsTable({ data }: { data: TrafficOverview }) {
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
                  <div className="font-medium">{v.view}</div>
                  <Mono className="text-muted-foreground">{v.uri}</Mono>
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
const KIND_LABELS: Record<string, { label: string; variant: 'destructive' | 'warning' | 'secondary' }> = {
  rpc_error: { label: msg('RPC 오류'), variant: 'destructive' },
  http_error: { label: msg('HTTP 오류'), variant: 'destructive' },
  tool_error: { label: msg('도구 오류'), variant: 'destructive' },
  error: { label: msg('도구 오류'), variant: 'destructive' },
  unauthorized: { label: msg('인증 실패'), variant: 'warning' },
  denied: { label: msg('권한 거부'), variant: 'warning' },
};

function ErrorsPanel({ data }: { data: TrafficOverview }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
      <Card className="py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">{t`오류 코드별`}</CardTitle>
          <CardDescription>{t`요청 단계와 도구 실행 단계의 실패 원인`}</CardDescription>
        </CardHeader>
        <CardContent className="px-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`코드`}</TableHead>
                <TableHead>{t`단계`}</TableHead>
                <TableHead className="text-right">{t`건수`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular">
              {data.errorCodes.length === 0 && <TableEmpty colSpan={3}>{t`오류가 없습니다.`}</TableEmpty>}
              {data.errorCodes.map((e) => (
                <TableRow key={`${e.source}:${e.code}`}>
                  <TableCell>
                    <Mono>{e.code}</Mono>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {e.source === 'tool' ? t`도구 실행` : t`요청`}
                  </TableCell>
                  <TableCell className="text-right">{fmtNum(e.count)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card className="py-4 xl:col-span-2">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">{t`최근 오류`}</CardTitle>
          <CardDescription>{t`가장 최근 25건 · 토큰 없는 탐색 요청(정상 OAuth 절차)은 제외`}</CardDescription>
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
              {data.recentErrors.map((e, i) => {
                const k = KIND_LABELS[e.kind] ?? { label: e.kind, variant: 'secondary' as const };
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id; order is stable per response
                  <TableRow key={i}>
                    <TableCell className="tabular text-muted-foreground text-xs whitespace-nowrap">
                      {e.at
                        ? new Date(e.at).toLocaleString(intlLocale(), {
                            dateStyle: 'short',
                            timeStyle: 'medium',
                          })
                        : '–'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={k.variant}>{tr(k.label)}</Badge>
                    </TableCell>
                    <TableCell>
                      <Mono>{e.subject}</Mono>
                      {e.host && <div className="text-muted-foreground text-xs">{e.host}</div>}
                    </TableCell>
                    <TableCell className="max-w-[320px]">
                      <Mono>
                        {e.code ?? '–'}
                        {e.httpStatus ? ` · HTTP ${e.httpStatus}` : ''}
                      </Mono>
                      {e.message && (
                        <div className="text-muted-foreground truncate text-xs" title={e.message}>
                          {e.message}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {e.user ?? <span className="text-muted-foreground">–</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
