import { OAuthError, OAuthErrorCode, type OAuthTokenVerifier } from '@modelcontextprotocol/server';
import { auditEvents, mcpAccessTokens, mcpRequests, roles, userRoles, users } from '@zaidentia/db';
import { and, eq, like } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  combineVerifiers,
  createPatVerifier,
  DEFAULT_PAT_POLICY,
  generatePat,
  hashPat,
  isPatToken,
  PAT_MAX_ACTIVE_PER_USER,
  PatService,
} from '../src/auth/pat.js';
import { registerMcpEndpoint } from '../src/http/mcp.js';
import { createLogger } from '../src/logger.js';
import { createMcpServerFactory } from '../src/mcp/server.js';
import { McpTrafficRecorder } from '../src/mcp/traffic.js';
import { McpTrafficMetrics } from '../src/mcp/traffic-metrics.js';
import type { AppContext } from '../src/platform/context.js';
import { createServices } from '../src/services.js';
import { describeDb, testDb } from './helpers.js';

describe('PAT format', () => {
  it('generates prefixed, high-entropy tokens and stores only a hash', () => {
    const a = generatePat();
    const b = generatePat();
    expect(a.token).toMatch(/^zsrm_pat_[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.prefix).toBe(a.token.slice(0, 15));
    expect(a.hash).toBe(hashPat(a.token));
    expect(a.hash).not.toContain(a.token.slice(9));
    expect(isPatToken(a.token)).toBe(true);
    expect(isPatToken('eyJhbGciOi...')).toBe(false);
  });
});

describeDb('Personal access tokens', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let app: FastifyInstance;
  let recorder: McpTrafficRecorder;
  let service: PatService;
  const stamp = Date.now();
  const ACCEPT = 'application/json, text/event-stream';

  const newUser = async (roleCode: string | null, tag: string) => {
    const [u] = await db
      .insert(users)
      .values({ email: `pat.${tag}.${stamp}@test.example`, name: `PAT ${tag}`, userType: 'internal' })
      .returning();
    if (roleCode) {
      const [role] = await db.select().from(roles).where(eq(roles.code, roleCode));
      await db.insert(userRoles).values({ userId: u!.id, roleId: role!.id });
    }
    return u!.id;
  };

  const call = (token: string | null, body: unknown = { jsonrpc: '2.0', id: 1, method: 'tools/list' }) =>
    app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        'content-type': 'application/json',
        accept: ACCEPT,
        'mcp-protocol-version': '2025-06-18',
        'user-agent': 'claude-code/2.0',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      payload: body as object,
    });

  const toolNames = (body: string) => {
    const json = JSON.parse(body.startsWith('{') ? body : (/data: (.*)/.exec(body)?.[1] ?? '{}'));
    return (json.result?.tools ?? []).map((t: { name: string }) => t.name) as string[];
  };

  beforeAll(async () => {
    db = (await testDb()).db;
    service = new PatService(db, { policyCacheMs: 0 });
    const oauth: OAuthTokenVerifier = {
      verifyAccessToken: async () => {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'oauth not used here');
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
      views: new Map(),
      logger,
      version: 'test',
    });
    recorder = new McpTrafficRecorder(db, logger, { flushMs: 60_000 });
    const pat = createPatVerifier({ db, service, resourceUrl: 'http://localhost/mcp' });
    app = Fastify();
    await registerMcpEndpoint(app, ctx, { verifier: oauth, pat, factory, recorder });
    await app.ready();
  });
  afterAll(async () => {
    await service.setPolicy(DEFAULT_PAT_POLICY, { userId: await newUser(null, 'cleanup') });
    await app.close();
    await (await testDb()).close();
  });

  it('lets a user with mcp:pat create, list and revoke their own tokens', async () => {
    const owner = await newUser('buyer', 'owner');
    const other = await newUser('buyer', 'other');
    const created = await service.create(
      owner,
      { name: 'Claude Code', expiresInDays: 30 },
      { userId: owner },
    );
    expect(created.token).toMatch(/^zsrm_pat_/);
    expect(created.item).toMatchObject({ name: 'Claude Code', status: 'active', lastUsedAt: null });

    const [stored] = await db.select().from(mcpAccessTokens).where(eq(mcpAccessTokens.id, created.item.id));
    expect(stored!.tokenHash).toBe(hashPat(created.token));
    expect(JSON.stringify(stored)).not.toContain(created.token);
    const days = (stored!.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);

    expect((await service.listMine(owner)).map((t) => t.id)).toEqual([created.item.id]);
    expect(await service.listMine(other)).toEqual([]);

    // Another user cannot revoke it through the self-service path.
    await expect(service.revoke(created.item.id, { userId: other }, other)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const revoked = await service.revoke(created.item.id, { userId: owner }, owner);
    expect(revoked.status).toBe('revoked');

    const audit = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, created.item.id), like(auditEvents.action, 'mcp.pat.%')));
    expect(audit.map((a) => a.action).sort()).toEqual(['mcp.pat.create', 'mcp.pat.revoke']);
  });

  it('enforces the policy, the permission and the active-token limit', async () => {
    const owner = await newUser('buyer', 'limits');
    const noPerm = await newUser(null, 'noperm');
    await expect(
      service.create(
        owner,
        { name: 'too long', expiresInDays: DEFAULT_PAT_POLICY.maxDays + 1 },
        { userId: owner },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(
      service.create(noPerm, { name: 'x', expiresInDays: 7 }, { userId: noPerm }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await Promise.all(
      Array.from({ length: PAT_MAX_ACTIVE_PER_USER + 2 }, (_, i) =>
        service.create(owner, { name: `t${i}`, expiresInDays: 7 }, { userId: owner }).catch((e) => e),
      ),
    );
    const active = (await service.listMine(owner)).filter((t) => t.status === 'active');
    expect(active).toHaveLength(PAT_MAX_ACTIVE_PER_USER);

    await expect(
      service.setPolicy({ enabled: true, maxDays: 30, defaultDays: 90 }, { userId: owner }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('authenticates MCP requests as the owner and rejects tokens that lost their standing', async () => {
    const owner = await newUser('buyer', 'mcp');
    const { token, item } = await service.create(
      owner,
      { name: 'script', expiresInDays: 7 },
      { userId: owner },
    );

    const ok = await call(token);
    expect(ok.statusCode).toBe(200);
    const tools = toolNames(ok.body);
    expect(tools).toContain('rfx_list');
    // The token carries the owner's roles, nothing more (buyers cannot act on approvals).
    expect(tools).not.toContain('approval_delegation_create');

    await recorder.flush();
    const [row] = await db
      .select()
      .from(mcpRequests)
      .where(eq(mcpRequests.clientId, `pat:${item.tokenPrefix}`));
    expect(row).toMatchObject({ authMethod: 'pat', userId: owner, status: 'ok' });
    const [used] = await db.select().from(mcpAccessTokens).where(eq(mcpAccessTokens.id, item.id));
    expect(used!.lastUsedAt).not.toBeNull();

    // Unknown token, made-up secret with the right prefix.
    expect((await call(`zsrm_pat_${'x'.repeat(43)}`)).statusCode).toBe(401);

    // Expired.
    const expiring = await service.create(owner, { name: 'old', expiresInDays: 1 }, { userId: owner });
    await db
      .update(mcpAccessTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(mcpAccessTokens.id, expiring.item.id));
    expect((await call(expiring.token)).statusCode).toBe(401);

    // Permission removed from the user's roles.
    const [custom] = await db
      .insert(roles)
      .values({ code: `pat_noperm_${stamp}`, name: 'no pat', permissions: ['po:read'] })
      .returning();
    const demoted = await newUser(null, 'demoted');
    await db.insert(userRoles).values({ userId: demoted, roleId: custom!.id });
    const [buyer] = await db.select().from(roles).where(eq(roles.code, 'buyer'));
    await db.insert(userRoles).values({ userId: demoted, roleId: buyer!.id });
    const demotedToken = await service.create(demoted, { name: 'd', expiresInDays: 7 }, { userId: demoted });
    expect((await call(demotedToken.token)).statusCode).toBe(200);
    await db.delete(userRoles).where(and(eq(userRoles.userId, demoted), eq(userRoles.roleId, buyer!.id)));
    expect((await call(demotedToken.token)).statusCode).toBe(401);

    // Policy switched off, then back on.
    await service.setPolicy({ ...DEFAULT_PAT_POLICY, enabled: false }, { userId: owner });
    expect((await call(token)).statusCode).toBe(401);
    await expect(
      service.create(owner, { name: 'blocked', expiresInDays: 7 }, { userId: owner }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await service.setPolicy(DEFAULT_PAT_POLICY, { userId: owner });
    expect((await call(token)).statusCode).toBe(200);

    // Owner disabled.
    await db.update(users).set({ status: 'disabled' }).where(eq(users.id, owner));
    expect((await call(token)).statusCode).toBe(401);
    await db.update(users).set({ status: 'active' }).where(eq(users.id, owner));

    // Revoked by an administrator.
    await service.revoke(item.id, { userId: demoted });
    const res = await call(token);
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toContain('invalid_token');

    await recorder.flush();
    const rejected = await db
      .select()
      .from(mcpRequests)
      .where(and(eq(mcpRequests.status, 'unauthorized'), eq(mcpRequests.authMethod, 'pat')));
    const messages = new Set(rejected.map((r) => r.errorMessage));
    for (const m of [
      'token expired',
      'token revoked',
      'user disabled',
      'personal access tokens are disabled',
    ]) {
      expect(messages).toContain(m);
    }
  });

  it('lists tokens for administrators and splits traffic by auth method', async () => {
    const owner = await newUser('buyer', 'admin-list');
    const { item } = await service.create(owner, { name: 'admin view', expiresInDays: 7 }, { userId: owner });
    const all = await service.listAll({ status: 'active', q: `pat.admin-list.${stamp}` });
    expect(all.items.map((t) => t.id)).toEqual([item.id]);
    expect(all.items[0]).toMatchObject({ userName: 'PAT admin-list', status: 'active' });
    expect(all.summary.active).toBeGreaterThanOrEqual(1);

    const overview = await new McpTrafficMetrics(db).overview('1h');
    const pat = overview.authMethods.find((a) => a.method === 'pat');
    expect(pat?.requests).toBeGreaterThan(0);
    expect(pat?.rejected).toBeGreaterThan(0);
    expect(pat?.tokens).toBeGreaterThan(0);
  });

  it('routes tokens to the right verifier', async () => {
    const seen: string[] = [];
    const v = combineVerifiers(
      {
        verifyAccessToken: async (t) => {
          seen.push(`oauth:${t}`);
          return {} as never;
        },
      },
      {
        verifyAccessToken: async (t) => {
          seen.push(`pat:${t}`);
          return {} as never;
        },
      },
    );
    await v.verifyAccessToken('eyJ.jwt');
    await v.verifyAccessToken('zsrm_pat_abc');
    expect(seen).toEqual(['oauth:eyJ.jwt', 'pat:zsrm_pat_abc']);
  });
});
