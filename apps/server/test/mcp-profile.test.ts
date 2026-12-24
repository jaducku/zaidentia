import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { roles, userRoles, users } from '@zaidentia/db';
import { ALL_PERMISSIONS } from '@zaidentia/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { McpAuthInfo } from '../src/auth/access-token.js';
import { createLogger } from '../src/logger.js';
import { COMPACT_TEXT_TOKENS, estimateTokens, fitText } from '../src/mcp/budget.js';
import { TOOL_CATALOG } from '../src/mcp/catalog.js';
import {
  exposureOf,
  ProfileError,
  parseProfile,
  profileOfUrl,
  STANDARD_PROFILE,
  TOOLSET_NAMES,
  toolsetOf,
} from '../src/mcp/profile.js';
import { slimJsonSchema } from '../src/mcp/schema-diet.js';
import { createMcpServerFactory, toResult } from '../src/mcp/server.js';
import { createServices } from '../src/services.js';
import { describeDb, testDb } from './helpers.js';

const profile = (query: string) => parseProfile(new URLSearchParams(query));

/**
 * Budgets for the tool list a model reads, in estimated tokens (`estimateTokens`, within about
 * 1% of the Gemma tokenizer for a tool list), a little above what the catalog costs today. A
 * change that crosses one has to earn it: shorten a description, split a schema, or raise the
 * budget on purpose in the same change.
 */
const STANDARD_LIST_BUDGET = 35_000;
const COMPACT_LIST_BUDGET = 30_500;
/** One work area plus the core tools, on a compact connection. */
const TOOLSET_BUDGET = 4_500;

describe('MCP connection profile (ADR-0032)', () => {
  it('reads the profile from the endpoint URL', () => {
    expect(profile('')).toEqual(STANDARD_PROFILE);
    expect(profile('profile=standard&toolsets=all')).toEqual(STANDARD_PROFILE);
    expect(profile('profile=Compact')).toMatchObject({ compact: true, toolsets: null, ui: true });
    const narrowed = profile('profile=compact&toolsets=Orders,%20quality&toolsets=items&readonly=1&ui=off');
    expect(narrowed).toMatchObject({ compact: true, readOnly: true, ui: false });
    // The tools without a view (who am I, reference codes) come with every toolset.
    expect([...narrowed.toolsets!].sort()).toEqual(['core', 'items', 'orders', 'quality']);
    expect(profile('readonly=off&ui=TRUE&utm_source=x')).toEqual(STANDARD_PROFILE);
  });

  it('rejects what it does not know instead of listing something else', () => {
    expect(() => profile('profile=tiny')).toThrow(ProfileError);
    expect(() => profile('toolsets=orders,order')).toThrow(/order/);
    expect(() => profile('readonly=maybe')).toThrow(ProfileError);
    expect(() => profile('ui=none')).toThrow(ProfileError);
    // The handler only sees URLs the route accepted; anything else falls back to the standard profile.
    expect(profileOfUrl('http://localhost/mcp?profile=tiny')).toEqual(STANDARD_PROFILE);
    expect(profileOfUrl('http://localhost/mcp?profile=compact').compact).toBe(true);
    expect(profileOfUrl(undefined)).toEqual(STANDARD_PROFILE);
  });

  it('gives every tool a toolset and says whether it changes data', () => {
    for (const def of TOOL_CATALOG) {
      expect(TOOLSET_NAMES, def.name).toContain(toolsetOf(def));
      // `readonly=1` relies on this hint; a tool without it would silently count as a write.
      expect(typeof def.annotations?.readOnlyHint, def.name).toBe('boolean');
    }
  });

  it('decides who may call a tool', () => {
    const read = { ui: { view: 'orders' }, annotations: { readOnlyHint: true } };
    const write = { ui: { view: 'orders' }, annotations: { readOnlyHint: false } };
    const appOnly = {
      ui: { view: 'orders', visibility: ['app' as const] },
      annotations: { readOnlyHint: true },
    };
    const core = { annotations: { readOnlyHint: true } };
    const form = { ui: { view: 'forms' }, annotations: { readOnlyHint: true } };

    expect(exposureOf(read, STANDARD_PROFILE)).toBe('model');
    expect(exposureOf(appOnly, STANDARD_PROFILE)).toBe('app');

    // Outside the chosen toolsets a tool stays callable from views: they open records of other areas.
    const quality = profile('toolsets=quality');
    expect(exposureOf(read, quality)).toBe('app');
    expect(exposureOf(core, quality)).toBe('model');
    expect(exposureOf(read, profile('toolsets=orders'))).toBe('model');

    // Without views there is nobody left to call it.
    const textOnly = profile('toolsets=quality&ui=off');
    expect(exposureOf(read, textOnly)).toBe('none');
    expect(exposureOf(appOnly, profile('ui=off'))).toBe('none');
    expect(exposureOf(form, profile('ui=off'))).toBe('none');

    const readOnly = profile('readonly=1');
    expect(exposureOf(write, readOnly)).toBe('none');
    expect(exposureOf(read, readOnly)).toBe('model');
    expect(exposureOf(form, readOnly)).toBe('none');
  });
});

describe('listed schemas (ADR-0032)', () => {
  const uuid = '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$';
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid', pattern: uuid },
      code: { type: 'string', pattern: '^[A-Z0-9-]{2,40}$', minLength: 2, maxLength: 40 },
      page: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, default: 1 },
      delta: { type: 'integer', minimum: -Number.MAX_SAFE_INTEGER, maximum: 100 },
      // Property names that are also keywords must survive.
      pattern: { type: 'string', description: '무늬' },
      maxLength: { type: 'number', exclusiveMinimum: 0 },
      lines: {
        type: 'array',
        minItems: 1,
        maxItems: 200,
        items: {
          type: 'object',
          properties: {
            dueDate: {
              anyOf: [
                { type: 'string', format: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
                { type: 'null' },
              ],
            },
          },
          required: ['dueDate'],
        },
      },
    },
    required: ['id'],
  };

  it('drops only what says nothing new, for every host', () => {
    const before = JSON.stringify(schema);
    const listed = slimJsonSchema(schema) as typeof schema;
    expect(JSON.stringify(schema)).toBe(before);
    expect(listed).not.toHaveProperty('$schema');
    expect(listed.properties.id).toEqual({ type: 'string', format: 'uuid' });
    // An expression without a format is information; so are real limits.
    expect(listed.properties.code).toEqual(schema.properties.code);
    expect(listed.properties.page).toEqual({ type: 'integer', minimum: 1, default: 1 });
    expect(listed.properties.delta).toEqual({ type: 'integer', maximum: 100 });
    expect(listed.properties.pattern).toEqual(schema.properties.pattern);
    expect(listed.properties.maxLength).toEqual(schema.properties.maxLength);
    expect(listed.properties.lines.items.properties.dueDate.anyOf[0]).toEqual({
      type: 'string',
      format: 'date',
    });
    expect(listed.properties.lines).toMatchObject({ minItems: 1, maxItems: 200 });
    expect(listed.required).toEqual(['id']);
  });

  it('also drops lengths and upper limits on a compact connection, keeps lower limits', () => {
    const listed = slimJsonSchema(schema, 'compact') as typeof schema;
    expect(listed.properties.code).toEqual({ type: 'string', pattern: '^[A-Z0-9-]{2,40}$' });
    expect(listed.properties.delta).toEqual({ type: 'integer' });
    expect(listed.properties.lines).toMatchObject({ minItems: 1 });
    expect(listed.properties.lines).not.toHaveProperty('maxItems');
    expect(listed.properties.maxLength).toEqual({ type: 'number', exclusiveMinimum: 0 });
    expect(listed.properties).toHaveProperty('pattern');
  });
});

describe('result budget (ADR-0032)', () => {
  const row = (i: number) =>
    `- 협력사 ${i} (SUP-${String(i).padStart(6, '0')}, 승인) id=01a2a5da-0484-7845-af88-${String(i).padStart(12, '0')}`;
  const long = ['협력사 200건 중 60건을 표시합니다.', ...Array.from({ length: 60 }, (_, i) => row(i))].join(
    '\n',
  );

  it('estimates tokens from the kinds of characters', () => {
    expect(estimateTokens('')).toBe(0);
    // The Gemma tokenizer counts 15 and 35 tokens for these; the estimate has to stay near.
    const sentence = estimateTokens('협력사를 이름/코드/사업자등록번호로 검색합니다.');
    expect(sentence).toBeGreaterThanOrEqual(12);
    expect(sentence).toBeLessThanOrEqual(20);
    // An id costs about a token per character, a word about a token per four or five letters.
    const id = estimateTokens('id=01a2a5da-0484-7845-af88-a70e26ee2870');
    expect(id).toBeGreaterThanOrEqual(30);
    expect(id).toBeLessThanOrEqual(40);
    expect(estimateTokens('supplier evaluation scorecard')).toBeLessThan(10);
    // Quotes and spaces join their neighbours, so JSON punctuation is not counted twice.
    expect(estimateTokens('"type": "string"')).toBe(estimateTokens('type:string'));
  });

  it('cuts a long text at a line and says what is missing', () => {
    expect(fitText('짧은 결과', 800, true)).toBe('짧은 결과');
    const cut = fitText(long, 400, true);
    const lines = cut.split('\n');
    expect(lines[0]).toBe('협력사 200건 중 60건을 표시합니다.');
    expect(lines.at(-1)).toContain('화면');
    const kept = lines.length - 2;
    expect(kept).toBeGreaterThan(3);
    expect(kept).toBeLessThan(60);
    expect(lines.at(-1)).toContain(String(60 - kept));
    // Whole rows only: a cut id would be worse than no id.
    expect(lines.slice(1, -1).every((line) => /-\d{12}$/.test(line))).toBe(true);
    expect(estimateTokens(lines.slice(0, -1).join('\n'))).toBeLessThanOrEqual(400);
    expect(fitText(long, 400, false).split('\n').at(-1)).not.toContain('화면');
    // One line longer than the budget is cut by characters.
    const oneLine = fitText('가'.repeat(5000), 100, true).split('\n');
    expect(oneLine[0]!.length).toBeLessThan(200);
    expect(oneLine[1]).toContain('뒷부분');
  });

  it('keeps the whole result for the view and trims only what the model reads', () => {
    const out = { text: long, data: { kind: 'supplier_list', items: [1, 2, 3] }, viewOnly: { schema: {} } };
    const standard = toResult(out, 'ko', STANDARD_PROFILE);
    expect((standard.content[0] as { text: string }).text).toBe(long);
    expect(standard.structuredContent).toEqual(out.data);

    const compact = toResult(out, 'ko', profile('profile=compact'));
    const text = (compact.content[0] as { text: string }).text;
    expect(estimateTokens(text)).toBeLessThan(COMPACT_TEXT_TOKENS + 60);
    expect(compact.structuredContent).toEqual(out.data);
    expect(compact._meta).toMatchObject({ locale: 'ko', viewOnly: { schema: {} } });

    // Nothing renders the structured result on a text-only connection.
    const textOnly = toResult(out, 'ko', profile('profile=compact&ui=off'));
    expect(textOnly).not.toHaveProperty('structuredContent');
    expect(textOnly._meta).toEqual({ locale: 'ko' });
    expect(toResult(out, 'ko', profile('ui=off')).structuredContent).toEqual(out.data);
  });
});

describeDb('MCP server per connection profile (ADR-0032)', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let factory: ReturnType<typeof createMcpServerFactory>;
  let everything: string;

  type Listed = Awaited<ReturnType<Client['listTools']>>['tools'][number];
  const visibility = (tool: Listed) =>
    (tool._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility;
  const forModel = (tools: Listed[]) => tools.filter((tool) => visibility(tool)?.includes('model') ?? true);
  /** The tool list as an OpenAI-style host hands it to a model. */
  const cost = (tools: Listed[]) =>
    estimateTokens(
      JSON.stringify(
        tools.map((tool) => ({
          type: 'function',
          function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
        })),
      ),
    );

  async function connect(userId: string, query = '') {
    const authInfo = {
      token: 't',
      clientId: 'test-client',
      scopes: ['srm'],
      extra: { userId, subject: userId },
    } as unknown as McpAuthInfo;
    const server = await factory.build(authInfo, profile(query));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientSide);
    return client;
  }
  const tools = async (query = '', userId = everything) =>
    (await (await connect(userId, query)).listTools()).tools;

  beforeAll(async () => {
    db = (await testDb()).db;
    factory = createMcpServerFactory({
      db,
      services: createServices(db),
      views: new Map(),
      logger: createLogger('silent', false),
      version: 'test',
    });
    const code = `profile_all_${Date.now()}`;
    const [role] = await db
      .insert(roles)
      .values({ code, name: code, permissions: [...ALL_PERMISSIONS] } as never)
      .returning();
    const [user] = await db
      .insert(users)
      .values({ email: `${code}@test.example`, name: '프로필 테스트', userType: 'internal' })
      .returning();
    await db.insert(userRoles).values({ userId: user!.id, roleId: role!.id });
    everything = user!.id;
  });
  afterAll(async () => (await testDb()).close());

  it('lists the same tools with smaller schemas, and validates as before', async () => {
    const client = await connect(everything);
    const listed = (await client.listTools()).tools;
    expect(listed.map((tool) => tool.name).sort()).toEqual(TOOL_CATALOG.map((def) => def.name).sort());
    const json = JSON.stringify(listed);
    expect(json).not.toContain('"$schema"');
    expect(json).not.toContain(String(Number.MAX_SAFE_INTEGER));
    const supplierGet = listed.find((tool) => tool.name === 'supplier_get')!;
    expect((supplierGet.inputSchema.properties as Record<string, unknown>).id).toEqual({
      type: 'string',
      format: 'uuid',
      description: '협력사 ID',
    });
    // The listing is thinner; zod still refuses what it refused.
    await expect(
      client.callTool({ name: 'supplier_get', arguments: { id: 'not-a-uuid' } }),
    ).resolves.toMatchObject({
      isError: true,
    });
  });

  it('keeps the tool list a model reads within budget', async () => {
    // Estimated tokens for an account with every permission. Measured with the Gemma tokenizer
    // when these were set: 58,775 before ADR-0032, 33,034 standard, 28,640 compact.
    const standard = forModel(await tools());
    const compact = forModel(await tools('profile=compact'));
    expect(standard.map((tool) => tool.name)).toEqual(compact.map((tool) => tool.name));
    expect(cost(standard)).toBeLessThan(STANDARD_LIST_BUDGET);
    expect(cost(compact)).toBeLessThan(COMPACT_LIST_BUDGET);

    // One work area has to fit a 16K window with room left for the conversation.
    for (const toolset of TOOLSET_NAMES) {
      const area = forModel(await tools(`profile=compact&ui=off&toolsets=${toolset}`));
      expect(cost(area), toolset).toBeLessThan(TOOLSET_BUDGET);
    }
  });

  it('gives a compact connection short instructions that name the tools by work area', async () => {
    const standard = (await connect(everything)).getInstructions()!;
    const compact = (await connect(everything, 'profile=compact')).getInstructions()!;
    expect(estimateTokens(compact)).toBeLessThan(estimateTokens(standard) * 0.8);
    expect(compact).toContain('발주 po_*');
    expect(compact).toContain('form_open');

    const orders = (
      await connect(everything, 'profile=compact&toolsets=orders&readonly=1&ui=off')
    ).getInstructions()!;
    expect(orders).toContain('발주 po_*');
    expect(orders).not.toContain('contract_*');
    expect(orders).not.toContain('form_open');
    expect(orders).toContain('조회 전용');
    expect(orders).not.toContain('화면에 표시');

    const listed = await tools('profile=compact');
    const formOpen = listed.find((tool) => tool.name === 'form_open')!;
    expect(formOpen.description).not.toContain('supplier_create');
    expect((formOpen.inputSchema.properties as { tool: { enum: string[] } }).tool.enum).toContain(
      'supplier_create',
    );
  });

  it('offers the model the chosen toolsets and keeps the rest for views', async () => {
    const all = await tools();
    const narrowed = await tools('toolsets=orders');
    // Nothing disappears: views still call tools of other areas.
    expect(narrowed.map((tool) => tool.name).sort()).toEqual(all.map((tool) => tool.name).sort());
    const offered = forModel(narrowed).map((tool) => tool.name);
    expect(offered).toEqual(
      expect.arrayContaining(['po_list', 'po_create', 'asn_list', 'srm_whoami', 'masterdata_reference']),
    );
    expect(offered).not.toContain('supplier_search');
    expect(offered).not.toContain('form_open');
    expect(visibility(narrowed.find((tool) => tool.name === 'supplier_search')!)).toEqual(['app']);
    expect(offered.length).toBeLessThan(forModel(all).length / 5);

    const client = await connect(everything, 'toolsets=orders');
    const viaView = await client.callTool({ name: 'supplier_search', arguments: {} });
    expect(viaView.isError).toBeFalsy();
    expect(viaView.structuredContent).toMatchObject({ kind: 'supplier_list' });
  });

  it('lists only the chosen tools on a text-only connection', async () => {
    const client = await connect(everything, 'profile=compact&toolsets=suppliers&ui=off');
    const listed = (await client.listTools()).tools;
    expect(listed.map((tool) => tool.name).sort()).toEqual(
      [
        'masterdata_reference',
        'srm_preferences_set',
        'srm_whoami',
        'supplier_create',
        'supplier_get',
        'supplier_search',
        'supplier_update',
      ].sort(),
    );
    expect(listed.every((tool) => !(tool._meta as { ui?: unknown } | undefined)?.ui)).toBe(true);
    expect(client.getServerCapabilities()?.resources).toBeUndefined();

    const found = await client.callTool({ name: 'supplier_search', arguments: {} });
    expect(found.isError).toBeFalsy();
    expect(found).not.toHaveProperty('structuredContent');
    // The same call with views keeps the structured result they render.
    const withViews = await (await connect(everything, 'profile=compact')).callTool({
      name: 'supplier_search',
      arguments: {},
    });
    expect(withViews.structuredContent).toMatchObject({ kind: 'supplier_list' });
  });

  it('offers no tool that changes data on a read-only connection', async () => {
    const client = await connect(everything, 'readonly=1');
    const listed = (await client.listTools()).tools;
    expect(listed.length).toBeGreaterThan(40);
    expect(listed.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    const names = listed.map((tool) => tool.name);
    expect(names).toContain('supplier_search');
    expect(names).not.toContain('supplier_create');
    expect(names).not.toContain('form_open');
    // Not hidden: gone. A view cannot change data over this connection either.
    const refused = await client
      .callTool({ name: 'supplier_create', arguments: { name: '읽기전용(주)', bizRegNo: '1018204019' } })
      .then(
        (result) => result.isError === true,
        () => true,
      );
    expect(refused).toBe(true);
  });

  it('tells the model which connection it is on, and what its text can stand in for', async () => {
    const client = await connect(everything, 'profile=compact&toolsets=orders,quality&readonly=1');
    const who = await client.callTool({ name: 'srm_whoami', arguments: {} });
    const text = (who.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('compact');
    expect(text).toContain('orders, quality');
    expect(text).toContain('조회 전용');
    expect(who.structuredContent).toMatchObject({
      connection: { profile: 'compact', toolsets: ['core', 'orders', 'quality'], readOnly: true, ui: true },
    });
    const plain = await (await connect(everything)).callTool({ name: 'srm_whoami', arguments: {} });
    expect(plain.structuredContent).not.toHaveProperty('connection');

    // Reference codes in the text itself: Goose and text-only hosts pass nothing else to the model.
    const reference = await client.callTool({ name: 'masterdata_reference', arguments: {} });
    const listedText = (reference.content as Array<{ text: string }>)[0]!.text;
    const { categories, uoms } = reference.structuredContent as {
      categories: Array<{ id: string; code: string }>;
      uoms: Array<{ code: string }>;
    };
    expect(uoms.length).toBeGreaterThan(0);
    expect(listedText).toContain(`${uoms[0]!.code}(`);
    if (categories.length) {
      expect(listedText).toContain(`${categories[0]!.code} `);
      expect(listedText).toContain(`id=${categories[0]!.id}`);
      const one = await client.callTool({
        name: 'masterdata_reference',
        arguments: { query: categories[0]!.code.toLowerCase() },
      });
      const matched = (one.structuredContent as { categories: Array<{ code: string }> }).categories;
      expect(matched.length).toBeGreaterThan(0);
      expect(matched.length).toBeLessThanOrEqual(categories.length);
      expect(matched.every((c) => c.code.toLowerCase().includes(categories[0]!.code.toLowerCase()))).toBe(
        true,
      );
    }
  });

  it('names in the text the ids the next call needs', async () => {
    // Goose and text-only hosts hand the model nothing but the text of a result.
    const client = await connect(everything);
    const created = await client.callTool({
      name: 'supplier_create',
      arguments: { name: `프로필 정밀(주) ${Date.now()}`, bizRegNo: '3148160250', allowSimilar: true },
    });
    expect(created.isError).toBeFalsy();
    const supplier = (created.structuredContent as { supplier: { id: string; code: string } }).supplier;
    expect((created.content as Array<{ text: string }>)[0]!.text).toContain(`id=${supplier.id}`);
    const got = await client.callTool({ name: 'supplier_get', arguments: { id: supplier.id } });
    const gotText = (got.content as Array<{ text: string }>)[0]!.text;
    expect(gotText).toContain(`id=${supplier.id}`);
    expect(gotText).toContain('314-81-60250');

    const clauses = await client.callTool({ name: 'contract_clause_list', arguments: {} });
    const items = (clauses.structuredContent as { page: { items: Array<{ id: string }> } }).page.items;
    expect(items.length).toBeGreaterThan(0);
    // `contract_clause_save` updates by clauseId and by nothing else.
    expect((clauses.content as Array<{ text: string }>)[0]!.text).toContain(`clauseId=${items[0]!.id}`);
  });

  it('answers in the account language on a compact connection too', async () => {
    const [user] = await db
      .insert(users)
      .values({
        email: `profile.en.${Date.now()}@test.example`,
        name: 'Profile test',
        userType: 'internal',
        locale: 'en',
      } as never)
      .returning();
    const [role] = await db.select().from(roles).where(eq(roles.code, 'buyer'));
    await db.insert(userRoles).values({ userId: user!.id, roleId: role!.id });
    const client = await connect(user!.id, 'profile=compact&toolsets=orders');
    const instructions = client.getInstructions()!;
    expect(instructions).not.toMatch(/[가-힣]/);
    expect(instructions).toContain('po_*');
    const formOpen = (await tools('profile=compact', user!.id)).find((tool) => tool.name === 'form_open')!;
    expect(formOpen.description).not.toMatch(/[가-힣]/);
  });
});
