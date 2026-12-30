import { OAuthError, OAuthErrorCode, type OAuthTokenVerifier } from '@modelcontextprotocol/server';
import { mcpRequests, roles, userRoles, users } from '@zaidentia/db';
import { eq, inArray } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { McpAuthInfo } from '../src/auth/access-token.js';
import { registerMcpEndpoint } from '../src/http/mcp.js';
import { createLogger } from '../src/logger.js';
import { createMcpServerFactory } from '../src/mcp/server.js';
import {
  describeRequest,
  hostOf,
  McpTrafficRecorder,
  outcomeOf,
  purgeMcpRequests,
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
    ).toEqual({ status: 'rpc_error', errorCode: '-32601', errorMessage: 'Method not found' });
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
});

describeDb('MCP traffic recording and metrics', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let app: FastifyInstance;
  let recorder: McpTrafficRecorder;
  let userId: string;
  let englishUserId: string;
  const clientId = `traffic-${Date.now()}`;
  const ACCEPT = 'application/json, text/event-stream';

  const post = (body: unknown, token: string | null = 'good', ua = 'Claude-User', url = '/mcp') =>
    app.inject({
      method: 'POST',
      url,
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
    const [english] = await db
      .insert(users)
      .values({
        email: `traffic.en.${Date.now()}@test.example`,
        name: 'Traffic test',
        userType: 'internal',
        locale: 'en',
      } as never)
      .returning();
    englishUserId = english!.id;
    await db.insert(userRoles).values({ userId: englishUserId, roleId: role!.id });

    const verifier: OAuthTokenVerifier = {
      verifyAccessToken: async (token: string) => {
        if (token !== 'good' && token !== 'english') {
          throw new OAuthError(OAuthErrorCode.InvalidToken, 'token expired');
        }
        const who = token === 'english' ? englishUserId : userId;
        return {
          token,
          clientId,
          scopes: ['srm'],
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          resource: new URL('http://localhost/mcp'),
          extra: { userId: who, subject: who },
        } as McpAuthInfo;
      },
    };
    const logger = createLogger('silent', false);
    const ctx = {
      db,
      logger,
      config: {
        mcpResourceUrl: 'http://localhost/mcp',
        OIDC_ISSUER: 'http://localhost/realms/test',
        MCP_ADVERTISED_SCOPES: ['srm'],
      },
    } as unknown as AppContext;
    const factory = createMcpServerFactory({
      db,
      services: createServices(db),
      views: new Map([['notifications', '<html>notifications</html>']]),
      logger,
      version: 'test',
    });
    recorder = new McpTrafficRecorder(db, logger, { flushMs: 60_000 });
    app = Fastify();
    await registerMcpEndpoint(app, ctx, { verifier, factory, recorder });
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
    expect(anon.some((r) => r.errorCode === 'invalid_token' && r.errorMessage === 'token expired')).toBe(
      true,
    );
  });

  it('aggregates traffic for the console', async () => {
    const m = await new McpTrafficMetrics(db).overview('1h');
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
    expect(m.users.find((u) => u.userId === userId)).toMatchObject({ name: '트래픽 테스트', toolCalls: 2 });
    expect(m.views.find((v) => v.view === 'notifications')?.loads).toBeGreaterThanOrEqual(1);
    expect(m.recentErrors.some((e) => e.subject === 'no/such/method' && e.code === '-32601')).toBe(true);
    expect(m.errorCodes.some((e) => e.code === 'NOT_FOUND')).toBe(true);
  });

  it('purges traffic past the retention period', async () => {
    await db.insert(mcpRequests).values({
      occurredAt: new Date(Date.now() - 40 * 86_400_000),
      method: 'tools/list',
      status: 'ok',
      httpStatus: 200,
      durationMs: 3,
    });
    expect(await purgeMcpRequests(db, 30)).toBeGreaterThanOrEqual(1);
  });

  it('narrows a connection by its URL and refuses a profile it does not know (ADR-0032)', async () => {
    const listTools = async (query: string) => {
      const res = await post(
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        'good',
        'goose/1.0',
        `/mcp${query}`,
      );
      expect(res.statusCode).toBe(200);
      const data = res.body.split('\n').find((line) => line.startsWith('data:'));
      const reply = JSON.parse(data ? data.slice(5) : res.body) as {
        result: { tools: Array<{ name: string; _meta?: { ui?: unknown } }> };
      };
      return reply.result.tools;
    };
    const all = await listTools('');
    const narrowed = await listTools('?profile=compact&toolsets=notifications&ui=off');
    expect(all.length).toBeGreaterThan(narrowed.length);
    expect(narrowed.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['srm_whoami', 'agenda_get', 'notification_list']),
    );
    expect(narrowed.map((tool) => tool.name)).not.toContain('supplier_search');
    expect(narrowed.every((tool) => !tool._meta?.ui)).toBe(true);

    // Discovery comes first: without a token the answer is still the OAuth challenge.
    const anonymous = await post(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      null,
      'goose/1.0',
      '/mcp?profile=tiny',
    );
    expect(anonymous.statusCode).toBe(401);
    const refused = await post(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      'good',
      'goose/1.0',
      '/mcp?profile=tiny&toolsets=orders',
    );
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32602 } });
    expect(refused.json().error.message).toContain('tiny');
    await recorder.flush();
    const rows = await db.select().from(mcpRequests).where(eq(mcpRequests.errorCode, 'invalid_profile'));
    expect(rows.at(-1)).toMatchObject({
      status: 'http_error',
      httpStatus: 400,
      method: 'tools/list',
      userId,
    });
  });

  it('reads the options of a URL strictly and only once (ADR-0032)', async () => {
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const toolsOf = (body: string) => {
      const data = body.split('\n').find((line) => line.startsWith('data:'));
      return (
        JSON.parse(data ? data.slice(5) : body) as {
          result: { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> };
        }
      ).result.tools;
    };
    const writable = toolsOf((await post(list, 'good', 'goose/1.0', '/mcp')).body);
    expect(writable.some((tool) => tool.annotations?.readOnlyHint === false)).toBe(true);

    // A capital letter is read as meant; a misspelling is refused, not answered with everything.
    const camel = await post(list, 'good', 'goose/1.0', '/mcp?readOnly=1');
    expect(camel.statusCode).toBe(200);
    expect(toolsOf(camel.body).every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    const typo = await post(list, 'good', 'goose/1.0', '/mcp?readonyl=1');
    expect(typo.statusCode).toBe(400);
    expect(typo.json().error.message).toContain('readonyl');
    // A name every object answers to is an unknown option too, said in the same words.
    const inherited = await post(list, 'good', 'goose/1.0', '/mcp?constructor=1');
    expect(inherited.statusCode).toBe(400);
    expect(inherited.json().error.message).toBe(typo.json().error.message.replace('readonyl', 'constructor'));
    // `toolsets=` names nothing; it is not read as every toolset.
    const empty = await post(list, 'good', 'goose/1.0', '/mcp?profile=compact&toolsets=');
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.message).toContain('toolsets');

    // The profile is the one the route read. A Host header with a query of its own used to
    // make the SDK's copy of the URL read differently, and wider.
    const odd = await app.inject({
      method: 'POST',
      url: '/mcp?readonly=1',
      headers: {
        'content-type': 'application/json',
        accept: ACCEPT,
        'mcp-protocol-version': '2025-06-18',
        authorization: 'Bearer good',
        host: 'x?readonly=0&',
      },
      payload: list,
    });
    expect(odd.statusCode).toBe(200);
    expect(toolsOf(odd.body).every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);

    // The refusal is written in the account's language, whatever the request headers say.
    const english = await post(list, 'english', 'goose/1.0', '/mcp?toolsets=order');
    expect(english.statusCode).toBe(400);
    expect(english.json().error.message).toMatch(/^Unknown toolsets 'order'/);
    const korean = await app.inject({
      method: 'POST',
      url: '/mcp?toolsets=order',
      headers: {
        'content-type': 'application/json',
        accept: ACCEPT,
        'accept-language': 'en-US',
        authorization: 'Bearer good',
      },
      payload: list,
    });
    expect(korean.json().error.message).toContain('알 수 없습니다');

    // A NUL byte in a value cannot be stored as text; it must not cost the other records.
    await recorder.flush();
    const before = await db.select({ id: mcpRequests.id }).from(mcpRequests);
    const known = new Set(before.map((row) => row.id));
    await post(list, 'good', 'goose/1.0', '/mcp');
    const nul = await post(list, 'good', 'goose/1.0', '/mcp?profile=%00x');
    expect(nul.statusCode).toBe(400);
    await post({ jsonrpc: '2.0', id: 7, method: 'tools/\u0000list' }, 'good', 'goose/1.0', '/mcp');
    // The name a client gives itself is stored too.
    const named = {
      jsonrpc: '2.0',
      id: 8,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'nul\u0000client', version: '1\u0000' },
      },
    };
    expect((await post(named, 'good', 'nul-agent/1.0', '/mcp')).statusCode).toBe(200);
    await recorder.flush();
    const stored = (await db.select().from(mcpRequests)).filter((row) => !known.has(row.id));
    expect(stored.map((row) => row.status).sort()).toEqual(['http_error', 'ok', 'ok', 'rpc_error']);
    expect(stored.map((row) => row.clientName)).toContain('nulclient');
  });
});
