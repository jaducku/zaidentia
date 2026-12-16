import type { Db } from '@zaidentia/db';
import { localized, t, tr } from '@zaidentia/shared/i18n';
import { sql } from 'drizzle-orm';
import { toolTitle } from '../platform/i18n.js';
import { TOOL_CATALOG, toolGroup } from './catalog.js';

export const TRAFFIC_RANGES = {
  '1h': { spanSec: 3600, bucketSec: 60 },
  '6h': { spanSec: 6 * 3600, bucketSec: 5 * 60 },
  '24h': { spanSec: 24 * 3600, bucketSec: 15 * 60 },
  '7d': { spanSec: 7 * 86400, bucketSec: 2 * 3600 },
  '30d': { spanSec: 30 * 86400, bucketSec: 12 * 3600 },
} as const;
export type TrafficRange = keyof typeof TRAFFIC_RANGES;

const HOST_LABELS: Record<string, string> = localized({
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  other: '기타 클라이언트',
  unknown: '알 수 없음',
});

/** Failures that count against the error rate (authentication failures are reported apart). */
const FAILED = sql.raw(`status in ('rpc_error', 'tool_error', 'http_error')`);
const AUTHED = sql.raw(`status <> 'unauthorized'`);

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));

export interface TrafficSummary {
  requests: number;
  toolCalls: number;
  errors: number;
  errorRate: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  activeUsers: number;
  clients: number;
  authFailures: number;
  /** Token-less requests: clients discovering the authorization server. */
  discovery: number;
  viewLoads: number;
  bytesIn: number;
  bytesOut: number;
}

/**
 * Read-side aggregates over `mcp_requests` and `mcp_tool_calls` for the console (ADR-0020).
 * Everything is computed per request; at on-prem volumes (thousands of calls a day) the
 * indexed range scans are cheap.
 */
export class McpTrafficMetrics {
  constructor(private readonly db: Db) {}

  private async summary(from: Date, to: Date): Promise<TrafficSummary> {
    const f = from.toISOString();
    const toIso = to.toISOString();
    const [r] = await this.db.execute<Record<string, unknown>>(sql`
      select count(*) filter (where ${AUTHED})::int as requests,
             count(*) filter (where ${FAILED})::int as errors,
             percentile_cont(0.5) within group (order by duration_ms) filter (where ${AUTHED}) as p50,
             percentile_cont(0.95) within group (order by duration_ms) filter (where ${AUTHED}) as p95,
             percentile_cont(0.99) within group (order by duration_ms) filter (where ${AUTHED}) as p99,
             count(distinct user_id)::int as users,
             count(distinct coalesce(client_id, host))
               filter (where ${AUTHED})::int as clients,
             count(*) filter (where status = 'unauthorized' and error_code <> 'no_token')::int as auth_failures,
             count(*) filter (where status = 'unauthorized' and error_code = 'no_token')::int as discovery,
             count(*) filter (where method = 'resources/read' and target like 'ui://%')::int as view_loads,
             coalesce(sum(request_bytes), 0)::bigint as bytes_in,
             coalesce(sum(response_bytes), 0)::bigint as bytes_out
        from mcp_requests
       where occurred_at >= ${f}::timestamptz and occurred_at < ${toIso}::timestamptz`);
    const [c] = await this.db.execute<{ n: number }>(sql`
      select count(*)::int as n from mcp_tool_calls
       where occurred_at >= ${f}::timestamptz and occurred_at < ${toIso}::timestamptz`);
    const requests = num(r?.requests);
    const errors = num(r?.errors);
    return {
      requests,
      toolCalls: num(c?.n),
      errors,
      errorRate: requests ? errors / requests : null,
      p50: numOrNull(r?.p50),
      p95: numOrNull(r?.p95),
      p99: numOrNull(r?.p99),
      activeUsers: num(r?.users),
      clients: num(r?.clients),
      authFailures: num(r?.auth_failures),
      discovery: num(r?.discovery),
      viewLoads: num(r?.view_loads),
      bytesIn: num(r?.bytes_in),
      bytesOut: num(r?.bytes_out),
    };
  }

  async overview(range: TrafficRange, now = new Date()) {
    const { spanSec, bucketSec } = TRAFFIC_RANGES[range];
    // Align the window to whole buckets so successive refreshes do not shift the series.
    const end = new Date(Math.ceil(now.getTime() / (bucketSec * 1000)) * bucketSec * 1000);
    const from = new Date(end.getTime() - spanSec * 1000);
    const prevFrom = new Date(from.getTime() - spanSec * 1000);
    const f = from.toISOString();
    const toIso = end.toISOString();
    const window = sql`occurred_at >= ${f}::timestamptz and occurred_at < ${toIso}::timestamptz`;

    const [
      current,
      previous,
      series,
      methods,
      hosts,
      tools,
      users,
      views,
      errorCodes,
      recentErrors,
      lastFive,
      authMethods,
    ] = await Promise.all([
      this.summary(from, end),
      this.summary(prevFrom, from),
      this.db.execute<Record<string, unknown>>(sql`
          select floor(extract(epoch from occurred_at) / ${bucketSec})::bigint * ${bucketSec} as bucket,
                 count(*) filter (where status = 'ok')::int as ok,
                 count(*) filter (where ${FAILED})::int as failed,
                 count(*) filter (where status = 'unauthorized' and error_code <> 'no_token')::int as unauthorized,
                 percentile_cont(0.5) within group (order by duration_ms) filter (where ${AUTHED}) as p50,
                 percentile_cont(0.95) within group (order by duration_ms) filter (where ${AUTHED}) as p95
            from mcp_requests where ${window}
           group by 1 order by 1`),
      this.db.execute<Record<string, unknown>>(sql`
          select method, count(*)::int as n,
                 count(*) filter (where ${FAILED})::int as errors,
                 percentile_cont(0.5) within group (order by duration_ms) as p50,
                 percentile_cont(0.95) within group (order by duration_ms) as p95,
                 avg(response_bytes)::int as avg_bytes
            from mcp_requests where ${window} and ${AUTHED}
           group by method order by n desc limit 20`),
      this.db.execute<Record<string, unknown>>(sql`
          select host,
                 mode() within group (order by client_name) as client_name,
                 mode() within group (order by client_version) as client_version,
                 count(*)::int as n,
                 count(distinct user_id)::int as users,
                 count(*) filter (where ${FAILED})::int as errors,
                 percentile_cont(0.95) within group (order by duration_ms) as p95,
                 max(occurred_at) as last_seen
            from mcp_requests where ${window} and ${AUTHED}
           group by host order by n desc`),
      this.db.execute<Record<string, unknown>>(sql`
          select tool_name as tool, count(*)::int as calls,
                 count(*) filter (where outcome = 'error')::int as errors,
                 count(*) filter (where outcome = 'denied')::int as denied,
                 count(distinct user_id)::int as users,
                 percentile_cont(0.5) within group (order by duration_ms) as p50,
                 percentile_cont(0.95) within group (order by duration_ms) as p95,
                 max(duration_ms) as max,
                 max(occurred_at) as last
            from mcp_tool_calls where ${window}
           group by tool_name order by calls desc limit 50`),
      this.db.execute<Record<string, unknown>>(sql`
          select r.user_id, u.name, u.email, u.department,
                 count(*)::int as requests,
                 count(*) filter (where r.method = 'tools/call')::int as tool_calls,
                 count(*) filter (where ${sql.raw(`r.status in ('rpc_error', 'tool_error', 'http_error')`)})::int as errors,
                 array_agg(distinct r.host) as hosts,
                 array_agg(distinct coalesce(r.auth_method, 'oauth')) as auth_methods,
                 max(r.occurred_at) as last
            from mcp_requests r left join users u on u.id = r.user_id
           where r.occurred_at >= ${f}::timestamptz and r.occurred_at < ${toIso}::timestamptz and r.user_id is not null
           group by r.user_id, u.name, u.email, u.department
           order by requests desc limit 20`),
      this.db.execute<Record<string, unknown>>(sql`
          select target, count(*)::int as n,
                 percentile_cont(0.95) within group (order by duration_ms) as p95,
                 avg(response_bytes)::int as avg_bytes
            from mcp_requests
           where ${window} and method = 'resources/read' and target like 'ui://%'
           group by target order by n desc limit 30`),
      this.db.execute<Record<string, unknown>>(sql`
          select source, code, count(*)::int as n from (
            select 'request' as source, coalesce(error_code, status) as code
              from mcp_requests where ${window} and status <> 'ok' and coalesce(error_code, '') <> 'no_token'
                and status <> 'tool_error'
            union all
            select 'tool', coalesce(error_code, outcome)
              from mcp_tool_calls where ${window} and outcome <> 'success'
          ) e group by source, code order by n desc limit 20`),
      this.db.execute<Record<string, unknown>>(sql`
          select * from (
            select r.occurred_at as at, 'request' as source, r.method as subject, r.status as kind,
                   r.error_code as code, r.error_message as message, r.http_status, u.name as user_name, r.host
              from mcp_requests r left join users u on u.id = r.user_id
             where r.occurred_at >= ${f}::timestamptz and r.occurred_at < ${toIso}::timestamptz
               and r.status in ('rpc_error', 'http_error', 'unauthorized')
               and coalesce(r.error_code, '') <> 'no_token'
            union all
            select c.occurred_at, 'tool', c.tool_name, c.outcome, c.error_code, c.error_message, null, u.name, null
              from mcp_tool_calls c left join users u on u.id = c.user_id
             where c.occurred_at >= ${f}::timestamptz and c.occurred_at < ${toIso}::timestamptz and c.outcome <> 'success'
          ) e order by at desc limit 25`),
      this.db.execute<{ n: number }>(sql`
          select count(*)::int as n from mcp_requests
           where occurred_at >= ${new Date(now.getTime() - 5 * 60_000).toISOString()}::timestamptz
             and ${AUTHED}`),
      // OAuth vs personal access tokens (ADR-0021). Rows before auth_method existed are OAuth.
      this.db.execute<Record<string, unknown>>(sql`
          select coalesce(auth_method, 'oauth') as method,
                 count(*) filter (where status <> 'unauthorized')::int as n,
                 count(distinct user_id)::int as users,
                 count(distinct client_id) filter (where auth_method = 'pat')::int as tokens,
                 count(*) filter (where ${FAILED})::int as errors,
                 count(*) filter (where status = 'unauthorized')::int as rejected
            from mcp_requests
           where ${window} and coalesce(error_code, '') <> 'no_token'
           group by 1 order by n desc`),
    ]);

    const byBucket = new Map(series.map((r) => [Number(r.bucket), r]));
    const points = [];
    for (let b = from.getTime() / 1000; b < end.getTime() / 1000; b += bucketSec) {
      const r = byBucket.get(b);
      points.push({
        t: new Date(b * 1000).toISOString(),
        ok: num(r?.ok),
        failed: num(r?.failed),
        unauthorized: num(r?.unauthorized),
        p50: numOrNull(r?.p50),
        p95: numOrNull(r?.p95),
      });
    }
    const titles = new Map(TOOL_CATALOG.map((d) => [d.name, d.title]));
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

    return {
      range,
      from: f,
      to: t,
      bucketSec,
      generatedAt: now.toISOString(),
      perMinuteNow: num(lastFive[0]?.n) / 5,
      summary: current,
      previous,
      series: points,
      methods: methods.map((m) => ({
        method: String(m.method),
        requests: num(m.n),
        errors: num(m.errors),
        p50: numOrNull(m.p50),
        p95: numOrNull(m.p95),
        avgBytes: num(m.avg_bytes),
      })),
      hosts: hosts.map((h) => ({
        host: String(h.host),
        label: HOST_LABELS[String(h.host)] ?? String(h.host),
        clientName: (h.client_name as string | null) ?? null,
        clientVersion: (h.client_version as string | null) ?? null,
        requests: num(h.n),
        users: num(h.users),
        errors: num(h.errors),
        p95: numOrNull(h.p95),
        lastSeen: iso(h.last_seen),
      })),
      tools: tools.map((r) => ({
        tool: String(r.tool),
        title: titles.has(String(r.tool)) ? toolTitle(titles.get(String(r.tool)) as string) : String(r.tool),
        group: tr(toolGroup(String(r.tool))),
        calls: num(r.calls),
        errors: num(r.errors),
        denied: num(r.denied),
        users: num(r.users),
        p50: numOrNull(r.p50),
        p95: numOrNull(r.p95),
        max: numOrNull(r.max),
        last: iso(r.last),
      })),
      users: users.map((u) => ({
        userId: String(u.user_id),
        name: (u.name as string | null) ?? t`(삭제된 사용자)`,
        email: (u.email as string | null) ?? null,
        department: (u.department as string | null) ?? null,
        requests: num(u.requests),
        toolCalls: num(u.tool_calls),
        errors: num(u.errors),
        hosts: ((u.hosts as string[] | null) ?? []).map((h) => HOST_LABELS[h] ?? h),
        authMethods: ((u.auth_methods as string[] | null) ?? []).filter((m) => m === 'oauth' || m === 'pat'),
        last: iso(u.last),
      })),
      views: views.map((v) => ({
        view: String(v.target)
          .replace(/^ui:\/\/zaidentia\//, '')
          .replace(/\.html$/, ''),
        uri: String(v.target),
        loads: num(v.n),
        p95: numOrNull(v.p95),
        avgBytes: num(v.avg_bytes),
      })),
      authMethods: authMethods.map((a) => ({
        method: String(a.method) as 'oauth' | 'pat',
        requests: num(a.n),
        users: num(a.users),
        tokens: num(a.tokens),
        errors: num(a.errors),
        rejected: num(a.rejected),
      })),
      errorCodes: errorCodes.map((e) => ({
        source: String(e.source),
        code: String(e.code),
        count: num(e.n),
      })),
      recentErrors: recentErrors.map((e) => ({
        at: iso(e.at),
        source: String(e.source) as 'request' | 'tool',
        subject: String(e.subject),
        kind: String(e.kind),
        code: (e.code as string | null) ?? null,
        message: (e.message as string | null) ?? null,
        httpStatus: e.http_status === null ? null : num(e.http_status),
        user: (e.user_name as string | null) ?? null,
        host: e.host ? (HOST_LABELS[String(e.host)] ?? String(e.host)) : null,
      })),
    };
  }
}

export type TrafficOverview = Awaited<ReturnType<McpTrafficMetrics['overview']>>;
