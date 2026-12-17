import type { Db } from '@zaidentia/db';
import { t } from '@zaidentia/shared/i18n';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { notFound } from '../platform/errors.js';
import { toolTitle } from '../platform/i18n.js';
import { TOOL_CATALOG } from './catalog.js';
import { TRAFFIC_RANGES, trafficSql } from './traffic-metrics.js';

export const REQUEST_LOG_STATUSES = ['all', 'ok', 'errors', 'server', 'client', 'auth', 'discovery'] as const;
const HOSTS = ['claude', 'chatgpt', 'other', 'unknown'] as const;

/** Filters of the console's MCP request log (ADR-0029). Every filter narrows; none is required. */
export const requestLogQuery = z.object({
  range: z.enum(Object.keys(TRAFFIC_RANGES) as [keyof typeof TRAFFIC_RANGES]).default('24h'),
  /** An explicit window (e.g. one bucket of the traffic chart) replaces `range`. */
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  status: z.enum(REQUEST_LOG_STATUSES).default('all'),
  host: z.enum(HOSTS).optional(),
  method: z.string().max(80).optional(),
  /** Tool name, resource URI or prompt name. */
  target: z.string().max(300).optional(),
  user: z.uuid().optional(),
  code: z.string().max(100).optional(),
  /** Only requests at least this slow. */
  minMs: z.coerce.number().int().min(0).max(3_600_000).optional(),
  /** A request id, IP address, part of a tool name, or part of a user's name or e-mail. */
  q: z.string().trim().max(200).optional(),
  /** Paging: rows with a smaller id than this. */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type RequestLogQuery = z.infer<typeof requestLogQuery>;

const STATUS_FILTERS: Record<(typeof REQUEST_LOG_STATUSES)[number], string> = {
  // Token-less discovery requests are part of every OAuth connection; they have their own filter.
  all: `coalesce(r.error_code, '') <> 'no_token'`,
  ok: `r.status = 'ok'`,
  errors: trafficSql.failed('r.'),
  server: trafficSql.serverFailed('r.'),
  client: `(${trafficSql.failed('r.')} and not ${trafficSql.serverFailed('r.')})`,
  auth: trafficSql.authFailed('r.'),
  discovery: `(r.status = 'unauthorized' and r.error_code = 'no_token')`,
};
const SERVER = sql.raw(trafficSql.serverFailed('r.'));

const toolTitles = new Map(TOOL_CATALOG.map((d) => [d.name, d.title]));
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

function rowView(r: Record<string, unknown>) {
  const target = (r.target as string | null) ?? null;
  const title = target && toolTitles.has(target) ? toolTitle(toolTitles.get(target) as string) : null;
  return {
    id: Number(r.id),
    occurredAt: iso(r.occurred_at),
    requestId: (r.request_id as string | null) ?? null,
    method: String(r.method),
    target,
    targetTitle: title,
    status: String(r.status),
    server: r.server === true,
    httpStatus: Number(r.http_status),
    errorCode: (r.error_code as string | null) ?? null,
    errorMessage: (r.error_message as string | null) ?? null,
    durationMs: Number(r.duration_ms),
    requestBytes: Number(r.request_bytes),
    responseBytes: Number(r.response_bytes),
    host: String(r.host),
    clientName: (r.client_name as string | null) ?? null,
    clientVersion: (r.client_version as string | null) ?? null,
    clientId: (r.client_id as string | null) ?? null,
    authMethod: (r.auth_method as 'oauth' | 'pat' | null) ?? null,
    userId: (r.user_id as string | null) ?? null,
    userName: (r.user_name as string | null) ?? null,
    userEmail: (r.user_email as string | null) ?? null,
    ip: (r.ip as string | null) ?? null,
    userAgent: (r.user_agent as string | null) ?? null,
  };
}
export type RequestLogRow = ReturnType<typeof rowView>;

const COLUMNS = sql`r.id, r.occurred_at, r.request_id, r.method, r.target, r.status, r.http_status, r.error_code,
  r.error_message, r.duration_ms, r.request_bytes, r.response_bytes, r.host, r.client_name, r.client_version,
  r.client_id, r.auth_method, r.user_id, r.ip, r.user_agent, u.name as user_name, u.email as user_email,
  ${SERVER} as server`;

/** The console's view of individual `/mcp` requests, with what each one did (ADR-0029). */
export class McpRequestLog {
  constructor(private readonly db: Db) {}

  async list(input: RequestLogQuery, now = new Date()) {
    const to = input.to ? new Date(input.to) : now;
    const from = input.from
      ? new Date(input.from)
      : new Date(to.getTime() - TRAFFIC_RANGES[input.range].spanSec * 1000);
    const where: SQL[] = [
      sql`r.occurred_at >= ${from.toISOString()}::timestamptz`,
      sql`r.occurred_at < ${to.toISOString()}::timestamptz`,
      sql.raw(STATUS_FILTERS[input.status]),
    ];
    if (input.host) where.push(sql`r.host = ${input.host}`);
    if (input.method) where.push(sql`r.method = ${input.method}`);
    if (input.target) where.push(sql`r.target = ${input.target}`);
    if (input.user) where.push(sql`r.user_id = ${input.user}`);
    if (input.code) where.push(sql`coalesce(r.error_code, r.status) = ${input.code}`);
    if (input.minMs !== undefined) where.push(sql`r.duration_ms >= ${input.minMs}`);
    if (input.q) {
      const like = `%${input.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(sql`(r.request_id = ${input.q} or r.ip = ${input.q} or r.target ilike ${like}
        or r.client_id ilike ${like} or u.name ilike ${like} or u.email ilike ${like})`);
    }
    const filter = sql.join(where, sql` and `);
    const page = input.before ? sql` and r.id < ${input.before}` : sql``;

    const [rows, [totals], user] = await Promise.all([
      this.db.execute<Record<string, unknown>>(sql`
        select ${COLUMNS}
          from mcp_requests r left join users u on u.id = r.user_id
         where ${filter}${page}
         order by r.id desc limit ${input.limit + 1}`),
      this.db.execute<Record<string, unknown>>(sql`
        select count(*)::int as n,
               count(*) filter (where ${sql.raw(STATUS_FILTERS.errors)})::int as errors,
               percentile_cont(0.95) within group (order by r.duration_ms) as p95
          from mcp_requests r left join users u on u.id = r.user_id
         where ${filter}`),
      input.user
        ? this.db.execute<Record<string, unknown>>(
            sql`select id, name, email from users where id = ${input.user}`,
          )
        : Promise.resolve([]),
    ]);
    const items = rows.slice(0, input.limit).map(rowView);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      total: Number(totals?.n ?? 0),
      errors: Number(totals?.errors ?? 0),
      p95: totals?.p95 === null || totals?.p95 === undefined ? null : Math.round(Number(totals.p95)),
      items,
      next: rows.length > input.limit ? items[items.length - 1]!.id : null,
      user: user[0]
        ? { id: String(user[0].id), name: String(user[0].name), email: String(user[0].email) }
        : null,
    };
  }

  /** One request with the tool call it made and the changes it recorded in the audit trail. */
  async get(id: number) {
    const [row] = await this.db.execute<Record<string, unknown>>(sql`
      select ${COLUMNS}
        from mcp_requests r left join users u on u.id = r.user_id
       where r.id = ${id}`);
    if (!row) throw notFound(t`MCP 요청`, String(id));
    const request = rowView(row);
    const [toolCalls, audit] = request.requestId
      ? await Promise.all([
          this.db.execute<Record<string, unknown>>(sql`
            select id, occurred_at, tool_name, outcome, duration_ms, error_code, error_message
              from mcp_tool_calls where request_id = ${request.requestId} order by id`),
          this.db.execute<Record<string, unknown>>(sql`
            select id, occurred_at, action, entity_type, entity_id, outcome, summary
              from audit_events where request_id = ${request.requestId} order by id limit 50`),
        ])
      : [[], []];
    return {
      request,
      toolCalls: toolCalls.map((c) => ({
        id: Number(c.id),
        occurredAt: iso(c.occurred_at),
        toolName: String(c.tool_name),
        outcome: String(c.outcome) as 'success' | 'error' | 'denied',
        durationMs: Number(c.duration_ms),
        errorCode: (c.error_code as string | null) ?? null,
        errorMessage: (c.error_message as string | null) ?? null,
      })),
      audit: audit.map((a) => ({
        id: Number(a.id),
        occurredAt: iso(a.occurred_at),
        action: String(a.action),
        entityType: (a.entity_type as string | null) ?? null,
        entityId: (a.entity_id as string | null) ?? null,
        outcome: String(a.outcome),
        summary: (a.summary as string | null) ?? null,
      })),
    };
  }
}
