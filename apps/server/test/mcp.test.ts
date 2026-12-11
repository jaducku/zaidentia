import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { mcpToolCalls, mcpToolPolicies, roles, userRoles, users } from '@zaidentia/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { McpAuthInfo } from '../src/auth/access-token.js';
import { createLogger } from '../src/logger.js';
import { createMcpServerFactory } from '../src/mcp/server.js';
import { createServices } from '../src/services.js';
import { describeDb, testDb } from './helpers.js';

describeDb('MCP server (RBAC-filtered tools)', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let factory: ReturnType<typeof createMcpServerFactory>;

  async function userWithRole(roleCode: string, userType: 'internal' | 'supplier' = 'internal') {
    const [u] = await db
      .insert(users)
      .values({ email: `${roleCode}.${Date.now()}${Math.random()}@test.example`, name: roleCode, userType })
      .returning();
    const [role] = await db.select().from(roles).where(eq(roles.code, roleCode));
    await db.insert(userRoles).values({ userId: u!.id, roleId: role!.id });
    return u!.id;
  }

  async function connect(userId: string) {
    const authInfo = {
      token: 't',
      clientId: 'test-client',
      scopes: ['srm'],
      extra: { userId, subject: userId },
    } as unknown as McpAuthInfo;
    const server = await factory.build(authInfo);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientSide);
    return client;
  }

  beforeAll(async () => {
    db = (await testDb()).db;
    factory = createMcpServerFactory({
      db,
      services: createServices(db),
      views: new Map([
        ['suppliers', '<html>suppliers</html>'],
        ['items', '<html>items</html>'],
      ]),
      logger: createLogger('silent', false),
      version: 'test',
    });
  });
  afterAll(async () => (await testDb()).close());

  it('exposes only the tools a role is permitted to use', async () => {
    const engineer = await connect(await userWithRole('engineer'));
    const names = (await engineer.listTools()).tools.map((t) => t.name);
    expect(names).toContain('supplier_search');
    expect(names).toContain('item_create');
    expect(names).not.toContain('supplier_create');

    const buyer = await connect(await userWithRole('buyer'));
    const buyerNames = (await buyer.listTools()).tools.map((t) => t.name);
    expect(buyerNames).toContain('supplier_create');
    expect(buyerNames).not.toContain('item_create');
  });

  it('serves MCP App views for UI tools', async () => {
    const client = await connect(await userWithRole('buyer'));
    const tool = (await client.listTools()).tools.find((t) => t.name === 'supplier_search');
    const uri = (tool?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri;
    expect(uri).toBe('ui://zaidentia/suppliers.html');
    const res = await client.readResource({ uri: uri! });
    expect(res.contents[0]?.mimeType).toBe('text/html;profile=mcp-app');
  });

  it('gives supplier (portal) users no MCP tools', async () => {
    const client = await connect(await userWithRole('supplier_user', 'supplier'));
    expect((await client.listTools()).tools).toHaveLength(0);
  });

  it('runs tools as the user, maps domain errors, and logs every call', async () => {
    const userId = await userWithRole('buyer');
    const client = await connect(userId);
    const created = await client.callTool({
      name: 'supplier_create',
      arguments: { name: 'MCP테스트(주)', bizRegNo: '1018204019' },
    });
    expect(created.isError).toBeFalsy();
    const dup = await client.callTool({
      name: 'supplier_create',
      arguments: { name: 'MCP테스트2', bizRegNo: '101-82-04019' },
    });
    expect(dup.isError).toBe(true);
    const bad = await client.callTool({
      name: 'supplier_create',
      arguments: { name: 'x', bizRegNo: '1234567890' },
    });
    expect(bad.isError).toBe(true);

    // Schema validation failures are rejected by the SDK before the handler, so only the
    // two executed calls are recorded (asynchronously, off the response path).
    const calls = await vi.waitFor(async () => {
      const rows = await db.select().from(mcpToolCalls).where(eq(mcpToolCalls.userId, userId));
      expect(rows).toHaveLength(2);
      return rows;
    });
    expect(calls.map((c) => c.outcome).sort()).toEqual(['error', 'success']);
    expect(calls.find((c) => c.outcome === 'error')?.errorCode).toBe('CONFLICT');
  });

  it('hides tools disabled by the administrator', async () => {
    await db.insert(mcpToolPolicies).values({ toolName: 'supplier_search', enabled: false });
    factory.invalidate();
    const client = await connect(await userWithRole('buyer'));
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('supplier_search');
    await db.delete(mcpToolPolicies).where(eq(mcpToolPolicies.toolName, 'supplier_search'));
    factory.invalidate();
  });
});
