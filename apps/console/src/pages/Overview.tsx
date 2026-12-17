import { intlLocale, t } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import { Activity, ArrowRight, Building2, ScrollText, ServerCrash, Users, Wrench } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { api, type Me, type Overview } from '../api';
import { fmtNum, Mono, Notice, PageHeader, StatCard } from '../components/app';
import { Button } from '../components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  Legend,
} from '../components/ui/chart';
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { fmtAgo, fmtAlertValue, logPath } from '../lib/mcp-format';

const hourlyConfig = () =>
  ({
    ok: { label: t`성공`, color: 'var(--chart-1)' },
    errors: { label: t`실패`, color: 'var(--status-critical)' },
  }) satisfies ChartConfig;

export function OverviewPage({ me, go }: { me: Me; go: (to: string) => void }) {
  const { data, error } = useLoad(() => api.get<Overview>('/overview'));
  const failRate = data?.toolCalls24h ? (data.toolFailures24h / data.toolCalls24h) * 100 : 0;
  const canMcp = me.permissions.includes('admin:mcp');
  const hourly = data?.hourly.map((h) => ({ t: h.t, ok: h.calls - h.errors, errors: h.errors })) ?? [];
  const anyCalls = hourly.some((h) => h.ok + h.errors > 0);
  // Hours in the viewer's time zone (the server sends whole UTC hours as ISO instants).
  const hourOf = (iso: string) =>
    new Date(iso).toLocaleTimeString(intlLocale(), { hour: '2-digit', hour12: false });
  const hourRange = (iso: string) => {
    const d = new Date(iso);
    const f = (x: Date) =>
      x.toLocaleString(intlLocale(), {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    return `${f(d)} – ${new Date(d.getTime() + 3600_000).toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  };
  const openAlerts = data?.openAlerts ?? [];
  const maxTool = Math.max(1, ...(data?.topTools.map((t) => t.n) ?? [1]));
  return (
    <>
      <PageHeader
        title={t`대시보드`}
        description={t`최근 24시간 MCP 사용 현황과 시스템 상태`}
        actions={
          canMcp && (
            <Button variant="outline" size="sm" onClick={() => go('/mcp/traffic')}>
              <Activity />
              {t`트래픽 관측 열기`}
              <ArrowRight />
            </Button>
          )
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {openAlerts.length > 0 && (
        <Notice tone="error">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium">{t`MCP 알림 ${openAlerts.length}건 진행 중`}</span>
            {openAlerts.map((a) => (
              <span key={a.id}>
                {a.label} {fmtAlertValue(a.rule, a.lastValue)}{' '}
                <span className="text-muted-foreground">({fmtAgo(a.openedAt)})</span>
              </span>
            ))}
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => go('/mcp/traffic')}>
              {t`트래픽 관측에서 보기`}
            </Button>
          </div>
        </Notice>
      )}
      <div className="mb-4 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <StatCard icon={<Users />} label={t`활성 사용자`} value={fmtNum(data?.activeUsers)} />
        <StatCard icon={<Building2 />} label={t`등록 협력사`} value={fmtNum(data?.suppliers)} />
        <StatCard icon={<Wrench />} label={t`MCP 도구 호출 (24h)`} value={fmtNum(data?.toolCalls24h)} />
        <StatCard
          icon={<ServerCrash />}
          label={t`도구 실패율 (24h)`}
          value={data ? `${failRate.toFixed(1)}%` : '–'}
          hint={data ? t`실패 ${fmtNum(data.toolFailures24h)}건` : undefined}
        />
        <StatCard icon={<ScrollText />} label={t`감사 이벤트 (24h)`} value={fmtNum(data?.auditEvents24h)} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>{t`시간대별 도구 호출`}</CardTitle>
            <CardDescription>
              {canMcp
                ? t`최근 24시간 · 1시간 단위 · 막대를 누르면 그 시간의 요청 로그`
                : t`최근 24시간 · 1시간 단위`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {anyCalls ? (
              <div className="grid gap-3">
                <ChartContainer config={hourlyConfig()} className="aspect-auto h-[240px] w-full">
                  <BarChart
                    data={hourly}
                    margin={{ left: 0, right: 4, top: 4 }}
                    barCategoryGap={2}
                    onClick={(state) => {
                      const label = state?.activeLabel;
                      if (!canMcp || label === undefined || label === null) return;
                      const from = new Date(String(label));
                      go(
                        logPath({
                          from: from.toISOString(),
                          to: new Date(from.getTime() + 3600_000).toISOString(),
                          method: 'tools/call',
                        }),
                      );
                    }}
                  >
                    <CartesianGrid vertical={false} stroke="var(--grid)" />
                    <XAxis
                      dataKey="t"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      minTickGap={24}
                      tickFormatter={(v: string) => hourOf(v)}
                    />
                    <YAxis tickLine={false} axisLine={false} allowDecimals={false} width={40} />
                    <ChartTooltip
                      cursor={{ fill: 'var(--muted)' }}
                      content={<ChartTooltipContent labelFormatter={(l) => hourRange(String(l))} />}
                    />
                    <Bar
                      dataKey="ok"
                      stackId="a"
                      fill="var(--color-ok)"
                      stroke="var(--card)"
                      strokeWidth={1}
                    />
                    <Bar
                      dataKey="errors"
                      stackId="a"
                      fill="var(--color-errors)"
                      stroke="var(--card)"
                      strokeWidth={1}
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ChartContainer>
                <Legend config={hourlyConfig()} />
              </div>
            ) : (
              <p className="text-muted-foreground py-16 text-center text-sm">{t`최근 24시간 호출이 없습니다.`}</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t`많이 쓰인 도구`}</CardTitle>
            <CardDescription>{t`최근 24시간 호출 수`}</CardDescription>
            {canMcp && (
              <CardAction>
                <Button variant="ghost" size="sm" onClick={() => go('/mcp/tools')}>{t`카탈로그`}</Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="px-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t`도구`}</TableHead>
                  <TableHead className="w-[40%] text-right">{t`호출`}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="tabular">
                {!data?.topTools.length && <TableEmpty colSpan={2}>{t`데이터 없음`}</TableEmpty>}
                {data?.topTools.map((t) => (
                  <TableRow key={t.tool}>
                    <TableCell>
                      {canMcp ? (
                        <button
                          type="button"
                          className="hover:text-primary hover:underline"
                          onClick={() => go(logPath({ range: '24h', method: 'tools/call', target: t.tool }))}
                        >
                          <Mono>{t.tool}</Mono>
                        </button>
                      ) : (
                        <Mono>{t.tool}</Mono>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div
                          className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full"
                          aria-hidden="true"
                        >
                          <div
                            className="bg-chart-1 h-full rounded-full"
                            style={{ width: `${(t.n / maxTool) * 100}%` }}
                          />
                        </div>
                        <span className="w-10 text-right">{fmtNum(t.n)}</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
