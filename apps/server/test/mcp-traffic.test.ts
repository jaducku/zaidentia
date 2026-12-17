import rateLimit from '@fastify/rate-limit';
import { OAuthError, OAuthErrorCode, type OAuthTokenVerifier } from '@modelcontextprotocol/server';
import { mcpAlerts, mcpRequests, mcpToolCalls, notifications, roles, userRoles, users } from '@zaidentia/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccessTokenVerifier, type McpAuthInfo } from '../src/auth/access-token.js';
import type { OidcDiscovery } from '../src/auth/oidc.js';
import { TokenRejected } from '../src/auth/token-rejection.js';
import { registerMcpEndpoint } from '../src/http/mcp.js';
import { createLogger } from '../src/logger.js';
import { DEFAULT_ALERT_RULES, McpAlerts } from '../src/mcp/alerts.js';
import { TOOL_CATALOG } from '../src/mcp/catalog.js';
import { McpRequestLog, requestLogQuery } from '../src/mcp/request-log.js';
import { createMcpServerFactory } from '../src/mcp/server.js';
import {
  describeRequest,
  hostOf,
  McpTrafficRecorder,
  outcomeOf,
  purgeMcpTraffic,
} from '../src/mcp/traffic.js';
import { McpTrafficMetrics } from '../src/mcp/traffic-metrics.js';
import type { AppContext } from '../src/platform/context.js';
import { createServices } from '../src/services.js';
import { describeDb, testDb } from './helpers.js';

describe('MCP traffic helpers', () => {
  it('classifies clients, requests and outcomes', () => {
    expect(hostOf('claude-ai', undefined)).toBe('claude');
    expect(hostOf(null, 'openai-mcp/1.0.0')).toBe('chatgpt');
    expect(hostOf(null, 'curl/8')).toBe('other');
    expect(hostOf(null, undefined)).toBe('unknown');
    expect(describeRequest('POST', { method: 'tools/call', params: { name: 'agenda_get' } })).toMatchObject({
      method: 'tools/call',
      target: 'agenda_get',
    });
    expect(
      describeRequest('POST', {
        method: 'initialize',
        params: { clientInfo: { name: 'claude-ai', version: '0.1' } },
      }),
    ).toMatchObject({ clientName: 'claude-ai', clientVersion: '0.1' });
    expect(describeRequest('GET', undefined).method).toBe('http:GET');
    expect(outcomeOf(200, 'application/json', '{"jsonrpc":"2.0","id":1,"result":{}}').status).toBe('ok');
    expect(
      outcomeOf(
        200,
        'text/event-stream',
        'event: message\ndata: {"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found"}}\n\n',
      ),
    ).toMatchObject({ status: 'rpc_error', errorCode: '-32601', errorMessage: 'Method not found' });
    expect(
      outcomeOf(
        200,
        'application/json',
        JSON.stringify({
          id: 2,
          result: {
            isError: true,
            content: [{ text: '없음' }],
            structuredContent: { error: { code: 'NOT_FOUND' } },
          },
        }),
      ),
    ).toMatchObject({ status: 'tool_error', errorCode: 'NOT_FOUND' });
    expect(outcomeOf(405, 'text/plain', 'nope').status).toBe('http_error');
  });

  it('gives errors the SDK raises before a tool handler runs stable codes (ADR-0029)', () => {
    const sse = (msg: object) => `event: message\ndata: ${JSON.stringify(msg)}\n\n`;
    expect(
      outcomeOf(
        200,
        'text/event-stream',
        sse({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Tool fx_rate_set not found' } }),
        'tools/call',
      ),
    ).toMatchObject({ status: 'rpc_error', errorCode: 'TOOL_UNAVAILABLE', source: 'protocol' });
    expect(
      outcomeOf(
        200,
        'text/event-stream',
        sse({
          jsonrpc: '2.0',
          id: 1,
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Input validation error: name: too short' }],
          },
        }),
        'tools/call',
      ),
    ).toMatchObject({ status: 'tool_error', errorCode: 'VALIDATION', source: 'protocol' });
    // The stateless server answers GET with 405: no SSE stream, which clients expect.
    expect(
      outcomeOf(
        405,
        'application/json',
        '{"jsonrpc":"2.0","error":{"code":-32000,"message":"Method not allowed."}}',
        'http:GET',
      ),
    ).toMatchObject({ status: 'ok', errorCode: null });
  });

  it('tells an unreachable identity provider from a bad token', async () => {
    const verifier = createAccessTokenVerifier({
      db: {} as never,
      discovery: {
        getMetadata: () => Promise.reject(new Error('connect ECONNREFUSED')),
      } as unknown as OidcDiscovery,
      issuer: 'http://idp.invalid/realms/x',
      audience: 'http://localhost/mcp',
      resourceUrl: 'http://localhost/mcp',
      algorithms: ['RS256'],
    });
    const err = await verifier.verifyAccessToken('a.b.c').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TokenRejected);
    expect((err as TokenRejected).reason).toBe('idp_unreachable');
  });
});

describeDb('MCP traffic recording and metrics', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let app: FastifyInstance;
  let recorder: McpTrafficRecorder;
  let factory: ReturnType<typeof createMcpServerFactory>;
  let goodVerifier: OAuthTokenVerifier;
  let userId: string;
  const ctxOf = (database: typeof db) =>
    ({
      db: database,
      logger: createLogger('silent', false),
      config: {
        mcpResourceUrl: 'http://localhost/mcp',
        OIDC_ISSUER: 'http://localhost/realms/test',
        MCP_ADVERTISED_SCOPES: ['srm'],
      },
    }) as unknown as AppContext;
  const clientId = `traffic-${Date.now()}`;
  const ACCEPT = 'application/json, text/event-stream';

  const post = (body: unknown, token: string | null = 'good', ua = 'Claude-User') =>
    app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        'content-type': 'application/json',
        accept: ACCEPT,
        'mcp-protocol-version': '2025-06-18',
        'user-agent': ua,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      payload: body as object,
    });

  beforeAll(async () => {
    db = (await testDb()).db;
    const [u] = await db
      .insert(users)
      .values({ email: `traffic.${Date.now()}@test.example`, name: '트래픽 테스트', userType: 'internal' })
      .returning();
    userId = u!.id;
    const [role] = await db.select().from(roles).where(eq(roles.code, 'buyer'));
    await db.insert(userRoles).values({ userId, roleId: role!.id });

    goodVerifier = {
      verifyAccessToken: async (token: string) => {
        if (token !== 'good') throw new OAuthError(OAuthErrorCode.InvalidToken, 'token expired');
        return {
          token,
          clientId,
          scopes: ['srm'],
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          resource: new URL('http://localhost/mcp'),
          extra: { userId, subject: userId },
        } as McpAuthInfo;
      },
    };
    const logger = createLogger('silent', false);
    factory = createMcpServerFactory({
      db,
      services: createServices(db),
      views: new Map([['notifications', '<html>notifications</html>']]),
      logger,
      version: 'test',
    });
    recorder = new McpTrafficRecorder(db, logger, { flushMs: 60_000 });
    app = Fastify();
    await registerMcpEndpoint(app, ctxOf(db), { verifier: goodVerifier, factory, recorder });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await (await testDb()).close();
  });

  it('records every request with its method, client and outcome', async () => {
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, null)).statusCode).toBe(401);
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'expired')).statusCode).toBe(401);
    const init = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'claude-ai', version: '0.1.0' },
      },
    });
    expect(init.statusCode).toBe(200);
    await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    await post({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'agenda_get', arguments: {} },
    });
    await post({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'approval_get', arguments: { requestId: '00000000-0000-0000-0000-000000000000' } },
    });
    await post({
      jsonrpc: '2.0',
      id: 5,
      method: 'resources/read',
      params: { uri: 'ui://zaidentia/notifications.html' },
    });
    await post({ jsonrpc: '2.0', id: 6, method: 'no/such/method' });
    await recorder.flush();

    const rows = await db
      .select()
      .from(mcpRequests)
      .where(inArray(mcpRequests.clientId, [clientId]))
      .orderBy(mcpRequests.id);
    expect(rows.map((r) => [r.method, r.target, r.status])).toEqual([
      ['initialize', null, 'ok'],
      ['tools/list', null, 'ok'],
      ['tools/call', 'agenda_get', 'ok'],
      ['tools/call', 'approval_get', 'tool_error'],
      ['resources/read', 'ui://zaidentia/notifications.html', 'ok'],
      ['no/such/method', null, 'rpc_error'],
    ]);
    // The client name learned at initialize labels the later requests.
    expect(
      rows.every((r) => r.host === 'claude' && r.clientName === 'claude-ai' && r.userId === userId),
    ).toBe(true);
    expect(rows[3]!.errorCode).toBe('NOT_FOUND');
    expect(rows[5]!.errorCode).toBe('-32601');
    expect(rows.every((r) => r.durationMs >= 0 && r.responseBytes > 0 && r.requestBytes > 0)).toBe(true);
    const anon = await db.select().from(mcpRequests).where(eq(mcpRequests.status, 'unauthorized'));
    expect(anon.some((r) => r.errorCode === 'no_token')).toBe(true);
    expect(anon.some((r) => r.errorCode === 'token_expired' && r.errorMessage === 'token expired')).toBe(
      true,
    );
    expect(anon.every((r) => r.ip && r.requestId)).toBe(true);
  });

  it('links a request to its tool call and records calls the SDK refused', async () => {
    const [buyer] = await db.select().from(roles).where(eq(roles.code, 'buyer'));
    const forbidden = TOOL_CATALOG.find((d) => !buyer!.permissions.includes(d.permission))!.name;
    const ok = await post({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'agenda_get', arguments: {} },
    });
    const requestId = ok.headers['x-request-id'] as string;
    expect(requestId).toBeTruthy();
    await post({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'approval_get', arguments: { requestId: 42 } },
    });
    await post({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: forbidden, arguments: {} } });
    await post({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'no_such_tool', arguments: {} },
    });
    const get = await app.inject({
      method: 'GET',
      url: '/mcp',
      headers: { authorization: 'Bearer good', accept: 'text/event-stream' },
    });
    expect(get.statusCode).toBe(405);
    await recorder.flush();

    const [req] = await db.select().from(mcpRequests).where(eq(mcpRequests.requestId, requestId));
    expect(req, JSON.stringify(req)).toMatchObject({ target: 'agenda_get', status: 'ok', ip: '127.0.0.1' });
    const [call] = await db.select().from(mcpToolCalls).where(eq(mcpToolCalls.requestId, requestId));
    expect(call).toMatchObject({ toolName: 'agenda_get', outcome: 'success', userId });

    const calls = await db
      .select()
      .from(mcpToolCalls)
      .where(
        and(
          eq(mcpToolCalls.userId, userId),
          inArray(mcpToolCalls.toolName, ['approval_get', forbidden, 'no_such_tool']),
        ),
      );
    const byTool = new Map(calls.map((c) => [c.toolName, c]));
    expect(byTool.get('approval_get')).toMatchObject({ outcome: 'error', errorCode: 'VALIDATION' });
    expect(byTool.get(forbidden)).toMatchObject({ outcome: 'denied', errorCode: 'TOOL_UNAVAILABLE' });
    expect(byTool.get('no_such_tool')).toMatchObject({ outcome: 'error', errorCode: 'TOOL_UNAVAILABLE' });
    expect(calls.every((c) => c.requestId)).toBe(true);
    const [getRow] = await db
      .select()
      .from(mcpRequests)
      .where(and(eq(mcpRequests.clientId, clientId), eq(mcpRequests.method, 'http:GET')));
    expect(getRow).toMatchObject({ status: 'ok', httpStatus: 405 });
  });

  it('records requests answered before the endpoint runs', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer good',
        'user-agent': 'broken-client',
      },
      payload: '{oops',
    });
    expect(bad.statusCode).toBe(400);

    const limited = Fastify();
    await limited.register(rateLimit, { global: true, max: 1, timeWindow: '1 minute' });
    const limitedRecorder = new McpTrafficRecorder(db, createLogger('silent', false), { flushMs: 60_000 });
    await registerMcpEndpoint(limited, ctxOf(db), {
      verifier: goodVerifier,
      factory,
      recorder: limitedRecorder,
    });
    const send = () =>
      limited.inject({
        method: 'POST',
        url: '/mcp',
        headers: { 'content-type': 'application/json', accept: ACCEPT, 'user-agent': 'limited-client' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      });
    await send();
    expect((await send()).statusCode).toBe(429);
    await limitedRecorder.flush();
    await limited.close();
    await recorder.flush();

    const rows = await db
      .select()
      .from(mcpRequests)
      .where(inArray(mcpRequests.userAgent, ['broken-client', 'limited-client']));
    expect(rows.find((r) => r.userAgent === 'broken-client')).toMatchObject({
      method: 'http:POST',
      status: 'http_error',
      errorCode: 'bad_request',
      httpStatus: 400,
    });
    expect(rows.find((r) => r.httpStatus === 429)).toMatchObject({
      status: 'http_error',
      errorCode: 'rate_limited',
    });
    // Each request is recorded once: by the endpoint, or (when it never ran) by the response hook.
    expect(rows.filter((r) => r.userAgent === 'limited-client')).toHaveLength(2);
  });

  it('aggregates traffic for the console', async () => {
    const m = await new McpTrafficMetrics(db, { retentionDays: 30 }).overview('1h');
    expect(Number.isNaN(Date.parse(m.to))).toBe(false);
    expect(m.previous).not.toBeNull();
    expect(m.summary.requests).toBeGreaterThanOrEqual(6);
    expect(m.summary.errors).toBeGreaterThanOrEqual(2);
    expect(m.summary.authFailures).toBeGreaterThanOrEqual(1);
    expect(m.summary.discovery).toBeGreaterThanOrEqual(1);
    expect(m.summary.viewLoads).toBeGreaterThanOrEqual(1);
    expect(m.summary.p95).not.toBeNull();
    expect(m.series).toHaveLength(60);
    expect(m.series.reduce((a, p) => a + p.ok + p.failed, 0)).toBe(m.summary.requests);
    expect(m.methods.find((x) => x.method === 'tools/call')?.requests).toBeGreaterThanOrEqual(2);
    expect(m.hosts.find((h) => h.host === 'claude')).toMatchObject({
      label: 'Claude',
      clientName: 'claude-ai',
    });
    expect(m.tools.find((t) => t.tool === 'agenda_get')).toMatchObject({ title: '내 할 일' });
    expect(m.users.find((u) => u.userId === userId)).toMatchObject({ name: '트래픽 테스트' });
    expect(m.views.find((v) => v.view === 'notifications')?.loads).toBeGreaterThanOrEqual(1);
    expect(m.recentErrors.some((e) => e.method === 'no/such/method' && e.code === '-32601')).toBe(true);
    expect(m.recentErrors.some((e) => e.target === 'no_such_tool' && e.code === 'TOOL_UNAVAILABLE')).toBe(
      true,
    );
    expect(m.errorCodes.some((e) => e.code === 'NOT_FOUND' && e.stage === 'tool' && !e.server)).toBe(true);
    expect(m.errorCodes.some((e) => e.code === 'VALIDATION')).toBe(true);
    expect(m.errorCodes.some((e) => e.code === 'token_expired' && e.stage === 'auth')).toBe(true);
    expect(m.summary.serverErrors).toBeLessThanOrEqual(m.summary.errors);
    expect(m.series.reduce((a, p) => a + p.serverFailed, 0)).toBe(m.summary.serverErrors);
    // 30 days back from a 30-day window is past the retention period: no comparison.
    expect((await new McpTrafficMetrics(db, { retentionDays: 30 }).overview('30d')).previous).toBeNull();
  });

  it('lists requests with filters and shows what one did', async () => {
    const log = new McpRequestLog(db);
    const calls = await log.list(requestLogQuery.parse({ range: '1h', target: 'agenda_get', user: userId }));
    expect(calls.total).toBeGreaterThanOrEqual(1);
    expect(calls.user).toMatchObject({ id: userId, name: '트래픽 테스트' });
    expect(calls.items.every((r) => r.target === 'agenda_get' && r.userId === userId)).toBe(true);
    expect(calls.items[0]).toMatchObject({ targetTitle: '내 할 일', host: 'claude' });

    const failures = await log.list(requestLogQuery.parse({ range: '1h', status: 'client', user: userId }));
    expect(failures.items.length).toBeGreaterThanOrEqual(3);
    expect(failures.items.every((r) => r.status !== 'ok' && !r.server)).toBe(true);
    const auth = await log.list(requestLogQuery.parse({ range: '1h', status: 'auth' }));
    expect(auth.items.some((r) => r.errorCode === 'token_expired')).toBe(true);
    expect(auth.items.every((r) => r.errorCode !== 'no_token')).toBe(true);

    const page = await log.list(requestLogQuery.parse({ range: '1h', user: userId, limit: 2 }));
    expect(page.items).toHaveLength(2);
    const next = await log.list(
      requestLogQuery.parse({ range: '1h', user: userId, limit: 2, before: page.next }),
    );
    expect(next.items[0]!.id).toBeLessThan(page.items[1]!.id);

    const detail = await log.get(calls.items[0]!.id);
    expect(detail.toolCalls).toEqual([
      expect.objectContaining({ toolName: 'agenda_get', outcome: 'success' }),
    ]);
  });

  it('opens an alert once, notifies MCP administrators and resolves it', async () => {
    const [admin] = await db
      .insert(users)
      .values({ email: `mcp.ops.${Date.now()}@test.example`, name: 'MCP 운영자', userType: 'internal' })
      .returning();
    const [role] = await db
      .insert(roles)
      .values({ code: `mcp-ops-${Date.now()}`, name: 'MCP 운영', permissions: ['admin:mcp'] })
      .returning();
    await db.insert(userRoles).values({ userId: admin!.id, roleId: role!.id });
    // A moment of its own, so traffic from other tests does not count.
    const now = new Date('2099-01-01T00:00:00Z');
    const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000);
    const rows = Array.from({ length: 40 }, (_, i) => ({
      occurredAt: at(1 + (i % 10)),
      method: 'tools/call',
      target: 'agenda_get',
      status: (i < 8 ? 'tool_error' : 'ok') as 'tool_error' | 'ok',
      errorCode: i < 8 ? 'INTERNAL' : null,
      httpStatus: 200,
      durationMs: 20,
    }));
    await db.insert(mcpRequests).values(rows);

    const alerts = new McpAlerts(db, { consoleUrl: 'https://srm.example' });
    const state = await alerts.state(now);
    expect(state.rules).toEqual(DEFAULT_ALERT_RULES);
    expect(state.measures.find((m) => m.rule === 'server_error_rate')).toMatchObject({
      value: 0.2,
      breached: true,
    });
    const first = await alerts.evaluate(now);
    expect(first.opened.map((a) => a.rule)).toEqual(['server_error_rate']);
    expect((await alerts.evaluate(now)).opened).toEqual([]);
    const sent = await db.select().from(notifications).where(eq(notifications.userId, admin!.id));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.title).toContain('서버 오류율');
    expect(sent[0]!.body).toContain('https://srm.example/console/mcp/traffic');

    // Fifteen minutes later the window holds no errors.
    const later = new Date(now.getTime() + 20 * 60_000);
    const second = await alerts.evaluate(later);
    expect(second.resolved.map((a) => a.rule)).toEqual(['server_error_rate']);
    expect(await db.select().from(mcpAlerts).where(isNull(mcpAlerts.resolvedAt))).toEqual([]);
    expect(await db.select().from(notifications).where(eq(notifications.userId, admin!.id))).toHaveLength(2);
    await db.delete(mcpRequests).where(
      inArray(
        mcpRequests.occurredAt,
        rows.map((r) => r.occurredAt),
      ),
    );
  });

  it('purges traffic past the retention period', async () => {
    await db.insert(mcpRequests).values({
      occurredAt: new Date(Date.now() - 40 * 86_400_000),
      method: 'tools/list',
      status: 'ok',
      httpStatus: 200,
      durationMs: 3,
    });
    await db.insert(mcpToolCalls).values({
      occurredAt: new Date(Date.now() - 40 * 86_400_000),
      toolName: 'agenda_get',
      outcome: 'success',
      durationMs: 3,
    });
    const purged = await purgeMcpTraffic(db, 30);
    expect(purged.requests).toBeGreaterThanOrEqual(1);
    expect(purged.toolCalls).toBeGreaterThanOrEqual(1);
  });
});
