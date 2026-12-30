import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { avlEntries, mcpToolCalls, mcpToolPolicies, roles, suppliers, userRoles, users } from '@zaidentia/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { McpAuthInfo } from '../src/auth/access-token.js';
import { createLogger } from '../src/logger.js';
import { createMcpServerFactory } from '../src/mcp/server.js';
import { createServices } from '../src/services.js';
import { bizRegNo, describeDb, testDb } from './helpers.js';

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
        ['bom', '<html>bom</html>'],
        ['avl', '<html>avl</html>'],
        ['onboarding', '<html>onboarding</html>'],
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
    // Arguments the schema refuses are answered like any other tool error: with a code, and
    // in the account's language (the SDK would answer first, in the language of the process).
    expect(bad.structuredContent).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(textOf(bad)).toContain('입력값 오류');

    // Every call is recorded (asynchronously, off the response path), refused ones included.
    const calls = await vi.waitFor(async () => {
      const rows = await db.select().from(mcpToolCalls).where(eq(mcpToolCalls.userId, userId));
      expect(rows).toHaveLength(3);
      return rows;
    });
    expect(calls.map((c) => c.outcome).sort()).toEqual(['error', 'error', 'success']);
    expect(
      calls
        .filter((c) => c.outcome === 'error')
        .map((c) => c.errorCode)
        .sort(),
    ).toEqual(['CONFLICT', 'VALIDATION']);
  });

  /** Registers an item as an engineer and returns its code. */
  async function itemCode(name: string) {
    const engineer = await connect(await userWithRole('engineer'));
    const r = await engineer.callTool({
      name: 'item_create',
      arguments: { name, itemType: 'component', uom: 'EA' },
    });
    return (r.structuredContent as { item: { code: string } }).item.code;
  }
  const textOf = (r: { content?: unknown }) => (r.content as Array<{ text: string }>)[0]!.text;

  it('checks for duplicates when registering, and goes on once a person confirmed', async () => {
    const buyer = await connect(await userWithRole('buyer'));
    const engineer = await connect(await userWithRole('engineer'));
    const create = (name: string, seed: number, extra = {}) =>
      buyer.callTool({ name: 'supplier_create', arguments: { name, bizRegNo: bizRegNo(seed), ...extra } });
    const first = await create('(주)가람누리정밀', 771_000_001);
    expect(first.isError).toBeFalsy();
    const code = (first.structuredContent as { supplier: { code: string } }).supplier.code;

    // The legal form and spaces do not hide a duplicate; the candidates are named.
    const similar = await create('가람 누리 정밀 주식회사', 771_000_002);
    expect(similar.isError).toBe(true);
    expect(textOf(similar)).toContain(code);
    // The legal form alone does not make two companies similar.
    expect((await create('(주)도솔', 771_000_003)).isError).toBeFalsy();
    // Confirmed by a person: registered. The same business number is refused all the same.
    expect((await create('가람누리정밀', 771_000_002, { allowSimilar: true })).isError).toBeFalsy();
    const exact = await create('전혀 다른 이름', 771_000_001, { allowSimilar: true });
    expect(exact.isError).toBe(true);
    expect(textOf(exact)).toContain(code);

    // Inviting runs the same check, unless the invitation is for that supplier.
    const invite = (extra = {}) =>
      buyer.callTool({
        name: 'onboarding_invite',
        arguments: {
          companyName: '가람누리정밀',
          email: `dup${Math.random()}@vendor.example`,
          contactName: '담당',
          ...extra,
        },
      });
    expect((await invite()).isError).toBe(true);
    expect((await invite({ allowSimilar: true })).isError).toBeFalsy();
    const id = (first.structuredContent as { supplier: { id: string } }).supplier.id;
    expect((await invite({ supplierId: id })).isError).toBeFalsy();

    // Items: same name and spec, drawing or maker part number stop; another size is only pointed out.
    const item = (args: Record<string, unknown>) =>
      engineer.callTool({
        name: 'item_create',
        arguments: { name: '가람육각볼트', itemType: 'component', ...args },
      });
    const bolt = await item({ spec: 'M6 x 20', makerPartNo: 'GR-620' });
    expect(bolt.isError).toBeFalsy();
    const boltCode = (bolt.structuredContent as { item: { code: string } }).item.code;
    expect(textOf(await item({ spec: 'm6x20' }))).toContain(boltCode);
    expect((await item({ spec: 'm6x20' })).isError).toBe(true);
    expect((await item({ name: '다른 이름', makerPartNo: 'gr-620' })).isError).toBe(true);
    const m8 = await item({ spec: 'M8 x 20' });
    expect(m8.isError).toBeFalsy();
    expect(textOf(m8)).toContain(boltCode);
    expect((await item({ spec: 'M6 x 20', allowSimilar: true })).isError).toBeFalsy();
  });

  it('keeps merged tools within their arguments and file links in the views', async () => {
    const manager = await connect(await userWithRole('purchasing_manager'));
    const tools = (await manager.listTools()).tools;
    for (const name of [
      'supplier_document_open',
      'car_attachment_open',
      'ncr_attachment_open',
      'ppap_file_open',
      'esg_file_open',
      'asn_packing_open',
      'asn_get',
      'price_get',
      'risk_recompute',
      'notification_read',
      'onboarding_invitation_resend',
    ]) {
      const meta = tools.find((t) => t.name === name)?._meta as { ui?: { visibility?: string[] } };
      expect(meta?.ui?.visibility, name).toEqual(['app']);
    }
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await manager.callTool({ name, arguments: args });
      expect(r.isError, `${name}: ${textOf(r)}`).toBeFalsy();
      return r;
    };
    const kind = async (name: string, args?: Record<string, unknown>) =>
      ((await call(name, args)).structuredContent as { kind: string }).kind;

    expect(await kind('contract_template_list')).toBe('contract_templates');
    expect(await kind('contract_template_list', { code: 'STD-MASTER' })).toBe('contract_template');
    expect(await kind('evaluation_template_list', { code: 'STD-ANNUAL' })).toBe('evaluation_template');
    expect(await kind('esg_questionnaire_list', { code: 'STD-ESG' })).toBe('esg_questionnaire');
    expect(await kind('analytics_performance')).toBe('delivery');
    expect(await kind('analytics_performance', { metric: 'quality' })).toBe('quality');

    // Settings: without arguments it only reads; with preferences it saves first.
    const email = async (args?: Record<string, unknown>) =>
      (
        (await call('notification_settings', args)).structuredContent as {
          preferences: Array<{ topic: string; email: string }>;
        }
      ).preferences.find((p) => p.topic === 'order')?.email;
    expect(await email()).toBe('immediate');
    expect(await email({ preferences: [{ topic: 'order', email: 'digest' }] })).toBe('digest');
    expect(await email()).toBe('digest');

    // One import batch opens from the list tool, with its rows for the view.
    const engineer = await connect(await userWithRole('engineer'));
    const staged = await engineer.callTool({
      name: 'import_stage',
      arguments: { kind: 'items', rows: [{ 품목명: `배치 ${Date.now()}`, 품목유형: '부품' }] },
    });
    const batchId = (staged.structuredContent as { batch: { id: string } }).batch.id;
    const batch = await engineer.callTool({ name: 'import_batches', arguments: { batchId } });
    expect(batch.structuredContent).toMatchObject({ kind: 'import_batch', batch: { id: batchId } });
    expect((batch._meta as { viewOnly: { rows: unknown[] } }).viewOnly.rows).toHaveLength(1);
  });

  it('suggests AVL suppliers on an RFx draft and shows sourcing in the BOM explosion', async () => {
    const buyer = await connect(await userWithRole('buyer'));
    const code = await itemCode(`MCP 추천 ${Date.now()}`);
    const draft = await buyer.callTool({
      name: 'rfx_create',
      arguments: {
        title: '추천 확인',
        dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        lines: [{ itemCode: code, qty: 10 }],
      },
    });
    expect(draft.isError, textOf(draft)).toBeFalsy();
    expect(textOf(draft)).toContain('AVL에 초대할 수 있는 협력사가 없습니다');

    const made = await buyer.callTool({
      name: 'supplier_create',
      arguments: { name: '새벽하늘테크', bizRegNo: bizRegNo(771_000_009) },
    });
    const supplierId = (made.structuredContent as { supplier: { id: string } }).supplier.id;
    await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, supplierId));
    const avl = await buyer.callTool({ name: 'avl_upsert', arguments: { supplierId, itemCode: code } });
    const avlId = (avl.structuredContent as { entry: { id: string } }).entry.id;
    await db.update(avlEntries).set({ status: 'approved' }).where(eq(avlEntries.id, avlId));
    const rfxId = (draft.structuredContent as { rfx: { id: string } }).rfx.id;
    const again = await buyer.callTool({ name: 'rfx_get', arguments: { rfxId } });
    expect(textOf(again)).toContain(`supplierId=${supplierId}`);
    // An invited supplier is named with its code and, while the draft can still drop it, its id:
    // rfx_update takes a supplier off by id, and the text is all a text-only host passes on.
    const invited = await buyer.callTool({
      name: 'rfx_update',
      arguments: { rfxId, addSupplierIds: [supplierId] },
    });
    expect(invited.isError, textOf(invited)).toBeFalsy();
    expect(textOf(invited)).toMatch(
      new RegExp(`협력사 1곳: 새벽하늘테크\\(SUP-\\d+\\) [^,\\n]+ supplierId=${supplierId}`),
    );
    const dropped = await buyer.callTool({
      name: 'rfx_update',
      arguments: { rfxId, removeSupplierIds: [supplierId] },
    });
    expect(textOf(dropped)).toContain('협력사 0곳');

    const engineer = await connect(await userWithRole('engineer'));
    const parent = await itemCode(`MCP 소싱 모품목 ${Date.now()}`);
    const bom = await engineer.callTool({
      name: 'bom_create',
      arguments: { itemCode: parent, lines: [{ itemCode: code, qty: 1 }] },
    });
    const bomId = (bom.structuredContent as { bom: { header: { id: string } } }).bom.header.id;
    await engineer.callTool({ name: 'bom_release', arguments: { bomId, reason: '시험 확정' } });
    const plain = await engineer.callTool({ name: 'bom_explode', arguments: { bomId } });
    expect(plain.structuredContent).toMatchObject({ kind: 'bom_explosion' });
    const cov = await engineer.callTool({ name: 'bom_explode', arguments: { bomId, sourcing: true } });
    expect(cov.structuredContent).toMatchObject({
      kind: 'bom_coverage',
      rows: [{ coverage: { risk: 'single' } }],
    });
  });

  it('lets engineers author BOMs and buyers maintain the AVL', async () => {
    const engineer = await connect(await userWithRole('engineer'));
    const engNames = (await engineer.listTools()).tools.map((t) => t.name);
    expect(engNames).toEqual(
      expect.arrayContaining(['bom_create', 'bom_edit_lines', 'avl_list', 'bom_explode']),
    );
    expect(engNames).not.toContain('avl_upsert');
    const buyerNames = (await (await connect(await userWithRole('buyer'))).listTools()).tools.map(
      (t) => t.name,
    );
    expect(buyerNames).toEqual(expect.arrayContaining(['bom_get', 'bom_explode', 'avl_upsert']));
    expect(buyerNames).not.toContain('bom_create');

    const release = (await engineer.listTools()).tools.find((t) => t.name === 'bom_release');
    expect((release?._meta as { ui?: { visibility?: string[] } })?.ui?.visibility).toEqual(['app']);

    const mk = async (name: string, itemType: string) => {
      const r = await engineer.callTool({ name: 'item_create', arguments: { name, itemType, uom: 'EA' } });
      return (r.structuredContent as { item: { code: string } }).item.code;
    };
    const parent = await mk(`MCP 완제품 ${Date.now()}`, 'finished');
    const child = await mk(`MCP 부품 ${Date.now()}`, 'component');
    const created = await engineer.callTool({
      name: 'bom_create',
      arguments: { itemCode: parent, lines: [{ itemCode: child, qty: 3 }] },
    });
    expect(created.isError).toBeFalsy();
    expect(
      (created.structuredContent as { kind: string; bom: { header: { status: string } } }).bom.header.status,
    ).toBe('draft');
    const text = (created.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain(child);

    // The BOM list finds the draft by its parent; one item opens by its code.
    const list = await engineer.callTool({ name: 'bom_list', arguments: { q: parent } });
    const page = (
      list.structuredContent as { kind: string; page: { items: Array<{ id: string; lineCount: number }> } }
    ).page;
    expect((list.structuredContent as { kind: string }).kind).toBe('bom_list');
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.lineCount).toBe(1);
    const none = await engineer.callTool({
      name: 'bom_list',
      arguments: { q: parent, statuses: ['released'] },
    });
    expect((none.structuredContent as { page: { total: number } }).page.total).toBe(0);
    const item = await engineer.callTool({ name: 'item_get', arguments: { item: child.toLowerCase() } });
    expect(item.structuredContent).toMatchObject({ kind: 'item_detail', item: { code: child } });
  });

  it('exposes onboarding review to buyers and keeps decisions in the view', async () => {
    const buyer = await connect(await userWithRole('buyer'));
    const tools = (await buyer.listTools()).tools;
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'onboarding_invite',
        'onboarding_queue',
        'onboarding_get',
        'supplier_documents',
      ]),
    );
    // buyers cannot approve: the account-number reveal needs supplier:approve
    expect(names).not.toContain('onboarding_reveal_account');
    const decide = tools.find((t) => t.name === 'onboarding_decide');
    expect((decide?._meta as { ui?: { visibility?: string[] } })?.ui?.visibility).toEqual(['app']);
    const engineerNames = (await (await connect(await userWithRole('engineer'))).listTools()).tools.map(
      (t) => t.name,
    );
    expect(engineerNames).not.toContain('onboarding_invite');
    expect(engineerNames).toContain('supplier_documents');

    const res = await buyer.callTool({
      name: 'onboarding_invite',
      arguments: {
        companyName: 'MCP 초대 테스트',
        email: `mcp${Date.now()}@vendor.example`,
        contactName: '담당',
      },
    });
    expect(res.isError).toBeFalsy();
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('/portal/register?token=');
    expect(text).toContain('메일 서버가 설정되지 않아');
  });

  it('stages pasted rows for import and leaves the commit to the view', async () => {
    const engineer = await connect(await userWithRole('engineer'));
    const tools = (await engineer.listTools()).tools;
    const meta = (name: string) =>
      (tools.find((t) => t.name === name)?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui;
    expect(meta('import_stage')?.visibility).toBeUndefined();
    expect(meta('import_commit')?.visibility).toEqual(['app']);
    expect(meta('import_stage_file')?.visibility).toEqual(['app']);

    const template = await engineer.callTool({ name: 'import_template', arguments: { kind: 'items' } });
    expect((template.content as Array<{ text: string }>)[0]!.text).toMatch(
      /품목명\*\(name\).*\/imports\/template\/items\?exp=/s,
    );

    const res = await engineer.callTool({
      name: 'import_stage',
      arguments: {
        kind: 'items',
        rows: [
          { 품목명: `MCP 붙여넣기 ${Date.now()}`, 품목유형: '부품' },
          { 품목명: '오류 행', 품목유형: '로켓' },
        ],
      },
    });
    expect(res.isError).toBeFalsy();
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('신규 1 · 수정 0 · 건너뜀 0 · 오류 1');
    expect(text).toContain('2행');
    expect(text).toContain('[반영]을 눌러야');
    // The full row report goes to the view only.
    expect((res._meta as { viewOnly?: { rows?: unknown[] } })?.viewOnly?.rows).toHaveLength(2);

    // Buyers can import suppliers but not BOMs.
    const buyer = await connect(await userWithRole('buyer'));
    const denied = await buyer.callTool({
      name: 'import_stage',
      arguments: { kind: 'bom', rows: [{ 모품목코드: 'X', 구성품코드: 'Y', 소요량: 1 }] },
    });
    expect(denied.isError).toBe(true);
  });

  it('lets buyers draft RFx by conversation and keeps outward actions and approvals in the views', async () => {
    const buyer = await connect(await userWithRole('buyer'));
    const tools = (await buyer.listTools()).tools;
    const ui = (name: string) =>
      (tools.find((t) => t.name === name)?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui;
    for (const name of ['rfx_create', 'rfx_get', 'rfx_compare', 'rfx_answer', 'approval_list']) {
      expect(ui(name)?.visibility, name).toBeUndefined();
    }
    for (const name of [
      'rfx_publish',
      'rfx_new_round',
      'rfx_cancel',
      'approval_withdraw',
      // Buyers may decide only as a delegate (대결); the engine checks who may decide.
      'approval_decide',
      'approval_delegation_revoke',
    ]) {
      expect(ui(name)?.visibility, name).toEqual(['app']);
    }
    // Opening and awarding belong to managers; only approvers delegate their authority.
    const names = tools.map((t) => t.name);
    expect(names).not.toContain('rfx_open');
    expect(names).toContain('approval_delegation_list');
    expect(names).not.toContain('approval_delegation_create');
    const manager = (await (await connect(await userWithRole('purchasing_manager'))).listTools()).tools.map(
      (t) => t.name,
    );
    expect(manager).toEqual(
      expect.arrayContaining([
        'rfx_open',
        'rfx_award_propose',
        'approval_decide',
        'approval_delegation_create',
      ]),
    );
    const executive = (await (await connect(await userWithRole('executive'))).listTools()).tools.map(
      (t) => t.name,
    );
    expect(executive).toEqual(expect.arrayContaining(['approval_list', 'approval_decide', 'rfx_get']));
    expect(executive).not.toContain('rfx_create');

    const list = await buyer.callTool({ name: 'rfx_list', arguments: {} });
    expect(list.isError).toBeFalsy();
    const inbox = await buyer.callTool({ name: 'approval_list', arguments: { box: 'requested' } });
    expect(inbox.isError).toBeFalsy();

    // Price master: buyers read and write prices by conversation; ending one happens in the view.
    for (const name of ['price_list', 'price_set', 'should_cost_set', 'should_cost_get']) {
      expect(ui(name)?.visibility, name).toBeUndefined();
    }
    expect(ui('price_end')?.visibility).toEqual(['app']);
    expect(executive).toEqual(expect.arrayContaining(['price_list', 'should_cost_get']));
    expect(executive).not.toContain('price_set');
    const prices = await buyer.callTool({ name: 'price_list', arguments: { expiringWithinDays: 30 } });
    expect(prices.isError).toBeFalsy();
    const allPrices = (await buyer.callTool({ name: 'price_list', arguments: {} })).structuredContent as {
      page: { items: Array<{ id: string }> };
    };
    if (allPrices.page.items[0]) {
      const one = await buyer.callTool({
        name: 'price_get',
        arguments: { priceId: allPrices.page.items[0].id },
      });
      expect(one.structuredContent).toMatchObject({
        kind: 'price',
        price: { id: allPrices.page.items[0].id },
      });
    }

    // Reverse auctions: drafting by conversation; announcing, cancelling and awarding in the view.
    for (const name of ['auction_list', 'auction_get', 'auction_create', 'auction_update']) {
      expect(ui(name)?.visibility, name).toBeUndefined();
    }
    for (const name of ['auction_publish', 'auction_extend', 'auction_cancel']) {
      expect(ui(name)?.visibility, name).toEqual(['app']);
    }
    expect(names).not.toContain('auction_award_propose');
    expect(manager).toContain('auction_award_propose');
    expect(executive).toContain('auction_get');
    expect(executive).not.toContain('auction_create');

    // Contracts: drafting, revising and comparing by conversation; submitting, cancelling and
    // terminating in the view. Executives read contracts but do not write them.
    for (const name of [
      'contract_list',
      'contract_get',
      'contract_create',
      'contract_update',
      'contract_diff',
      'contract_derive',
      'contract_clause_list',
      'contract_template_list',
    ]) {
      expect(ui(name)?.visibility, name).toBeUndefined();
    }
    for (const name of ['contract_submit', 'contract_cancel', 'contract_terminate']) {
      expect(ui(name)?.visibility, name).toEqual(['app']);
    }
    expect(executive).toEqual(expect.arrayContaining(['contract_list', 'contract_get', 'contract_diff']));
    expect(executive).not.toContain('contract_create');
    const templates = await buyer.callTool({ name: 'contract_template_list', arguments: {} });
    expect(templates.isError).toBeFalsy();
    expect(JSON.stringify(templates.content)).toContain('STD-MASTER');
    const expiring = await buyer.callTool({ name: 'contract_list', arguments: { expiringWithinDays: 90 } });
    expect(expiring.isError).toBeFalsy();

    // Evaluation and CARs: preparing cycles, scoring and drafting by conversation; starting,
    // closing, submitting, adjusting, resolving objections and issuing/reviewing CARs in the view.
    for (const name of [
      'evaluation_template_list',
      'evaluation_template_save',
      'evaluation_cycle_create',
      'evaluation_cycle_update',
      'evaluation_sheet',
      'evaluation_score_save',
      'evaluation_scorecard_get',
      'evaluation_feedback',
      'car_list',
      'car_get',
      'car_create',
      'car_update',
    ]) {
      expect(ui(name)?.visibility, name).toBeUndefined();
    }
    for (const name of [
      'evaluation_cycle_start',
      'evaluation_cycle_close',
      'evaluation_cycle_submit',
      'evaluation_cycle_cancel',
      'evaluation_adjust',
      'evaluation_objection_resolve',
      'car_issue',
      'car_review',
      'car_cancel',
    ]) {
      expect(ui(name)?.visibility, name).toEqual(['app']);
    }
    const quality = (await (await connect(await userWithRole('quality'))).listTools()).tools.map(
      (t) => t.name,
    );
    expect(quality).toEqual(
      expect.arrayContaining(['evaluation_sheet', 'evaluation_score_save', 'car_create']),
    );
    expect(quality).not.toContain('evaluation_cycle_create');
    expect(executive).toEqual(expect.arrayContaining(['evaluation_cycle_get', 'car_get']));
    expect(executive).not.toContain('evaluation_score_save');
    const sheets = await buyer.callTool({ name: 'evaluation_template_list', arguments: {} });
    expect(JSON.stringify(sheets.content)).toContain('STD-ANNUAL');

    // Purchase orders: drafting, editing and change requests by conversation; submitting,
    // cancelling, closing, deciding supplier proposals and receiving goods in the view.
    for (const name of [
      'po_list',
      'po_get',
      'po_delivery',
      'po_create',
      'po_update',
      'po_change_request',
      'asn_list',
    ]) {
      expect(ui(name)?.visibility, name).toBeUndefined();
    }
    for (const name of ['po_submit', 'po_cancel', 'po_close', 'po_change_decide', 'po_receive']) {
      expect(ui(name)?.visibility, name).toEqual(['app']);
    }
    expect(quality).toEqual(expect.arrayContaining(['po_get', 'asn_get', 'po_delivery']));
    expect(quality).not.toContain('po_create');
    expect(quality).not.toContain('po_receive');
    expect(executive).toContain('po_list');
    expect(executive).not.toContain('po_create');
    const orders = await buyer.callTool({ name: 'po_list', arguments: {} });
    expect(orders.isError).toBeFalsy();

    // Quality: plans, NCR drafting and PPAP drafting by conversation; recording results,
    // dispositions, notifying suppliers and PPAP decisions in the view.
    const qTools = (await (await connect(await userWithRole('quality'))).listTools()).tools;
    const qui = (name: string) =>
      (qTools.find((t) => t.name === name)?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui;
    for (const name of [
      'inspection_plan_list',
      'inspection_plan_get',
      'inspection_plan_save',
      'inspection_list',
      'inspection_get',
      'ncr_list',
      'ncr_get',
      'ncr_create',
      'ncr_update',
      'ppap_list',
      'ppap_get',
      'ppap_create',
      'ppap_update',
    ]) {
      expect(qui(name)?.visibility, name).toBeUndefined();
    }
    for (const name of [
      'inspection_record',
      'ncr_dispose',
      'ncr_issue',
      'ncr_close',
      'ncr_cancel',
      'ncr_attachment_add',
      'ppap_request',
      'ppap_review',
      'ppap_cancel',
    ]) {
      expect(qui(name)?.visibility, name).toEqual(['app']);
    }
    expect(quality).toEqual(
      expect.arrayContaining(['inspection_record', 'ncr_dispose', 'ppap_review', 'inspection_plan_save']),
    );
    const buyerTools = (await buyer.listTools()).tools.map((t) => t.name);
    expect(buyerTools).toEqual(expect.arrayContaining(['ncr_list', 'ppap_get', 'inspection_list']));
    expect(buyerTools).not.toContain('ncr_create');
    expect(executive).toContain('ncr_list');
    expect(executive).not.toContain('ncr_create');
    const code = await itemCode(`MCP 샘플링 ${Date.now()}`);
    const sampling = await buyer.callTool({
      name: 'inspection_plan_get',
      arguments: { item: code, lotSize: 1000, aql: 2.5 },
    });
    expect(JSON.stringify(sampling.content)).toContain('샘플 80개');

    // Risk and ESG: events, financials and campaign drafting by conversation; closing events,
    // launching/closing/cancelling campaigns and reviewing responses in the view.
    const mTools = (await (await connect(await userWithRole('purchasing_manager'))).listTools()).tools;
    const mui = (name: string) =>
      (mTools.find((t) => t.name === name)?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui;
    for (const name of [
      'risk_dashboard',
      'risk_list',
      'risk_get',
      'risk_single_source',
      'risk_event_list',
      'risk_event_create',
      'risk_event_update',
      'risk_financial_list',
      'risk_financial_set',
      'esg_questionnaire_list',
      'esg_questionnaire_save',
      'esg_campaign_list',
      'esg_campaign_get',
      'esg_campaign_create',
      'esg_campaign_update',
      'esg_response_get',
      'esg_minerals_report',
    ]) {
      expect(
        mTools.some((t) => t.name === name),
        name,
      ).toBe(true);
      expect(mui(name)?.visibility, name).toBeUndefined();
    }
    for (const name of [
      'risk_event_close',
      'esg_campaign_launch',
      'esg_campaign_close',
      'esg_campaign_cancel',
      'esg_response_review',
    ]) {
      expect(mui(name)?.visibility, name).toEqual(['app']);
    }
    expect(buyerTools).toEqual(expect.arrayContaining(['risk_event_create', 'esg_campaign_create']));
    expect(buyerTools).not.toContain('esg_response_review');
    expect(buyerTools).not.toContain('esg_questionnaire_save');
    expect(quality).toContain('risk_get');
    expect(quality).not.toContain('risk_event_create');
    expect(executive).toContain('risk_dashboard');
    expect(executive).not.toContain('risk_financial_set');
    const dash = await buyer.callTool({ name: 'risk_dashboard', arguments: {} });
    expect(dash.isError).toBeFalsy();
    const qn = await buyer.callTool({ name: 'esg_questionnaire_list', arguments: {} });
    expect(JSON.stringify(qn.content)).toContain('STD-ESG');

    // Analytics: read-only reports for the model and the view; only deleting a rate is app-only.
    for (const name of [
      'analytics_overview',
      'analytics_spend',
      'analytics_savings',
      'analytics_performance',
      'analytics_supplier',
      'fx_rate_list',
      'fx_rate_set',
    ]) {
      expect(
        mTools.some((t) => t.name === name),
        name,
      ).toBe(true);
      expect(mui(name)?.visibility, name).toBeUndefined();
    }
    expect(mui('fx_rate_delete')?.visibility).toEqual(['app']);
    expect(buyerTools).toEqual(expect.arrayContaining(['analytics_spend', 'analytics_savings']));
    expect(buyerTools).not.toContain('fx_rate_set');
    // Quality sees delivery and quality analytics, not spend.
    expect(quality).toEqual(expect.arrayContaining(['analytics_overview', 'analytics_performance']));
    expect(quality).not.toContain('analytics_spend');
    expect(executive).toEqual(expect.arrayContaining(['analytics_spend', 'analytics_savings']));
    const ov = await buyer.callTool({ name: 'analytics_overview', arguments: {} });
    expect(ov.isError).toBeFalsy();
    expect(JSON.stringify(ov.content)).toContain('납기 준수');
    // Notifications and the to-do list belong to every internal user.
    for (const list of [buyerTools, quality, executive]) {
      expect(list).toEqual(
        expect.arrayContaining([
          'agenda_get',
          'notification_list',
          'notification_read',
          'notification_settings',
        ]),
      );
    }
    const ag = await buyer.callTool({ name: 'agenda_get', arguments: {} });
    expect(ag.isError).toBeFalsy();
    expect(JSON.stringify(ag.content)).toContain('할 일');
  });

  it('hides tools disabled by the administrator', async () => {
    await db.insert(mcpToolPolicies).values({ toolName: 'supplier_search', enabled: false });
    factory.invalidate();
    const client = await connect(await userWithRole('buyer'));
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('supplier_search');
    await db.delete(mcpToolPolicies).where(eq(mcpToolPolicies.toolName, 'supplier_search'));
    factory.invalidate();
  });

  it('opens an input form for write tools the user may call', async () => {
    const buyer = await connect(await userWithRole('buyer'));
    const tool = (await buyer.listTools()).tools.find((t) => t.name === 'form_open');
    expect((tool?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri).toBe(
      'ui://zaidentia/forms.html',
    );

    const res = await buyer.callTool({
      name: 'form_open',
      arguments: { tool: 'supplier_create', prefill: { name: '대한정밀' } },
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({
      kind: 'tool_form',
      tool: 'supplier_create',
      prefill: { name: '대한정밀' },
    });
    const meta = (
      res._meta as {
        viewOnly: {
          schema: { required: string[] };
          labels: Record<string, string>;
          topLabels: Record<string, string>;
          pickers: Record<string, unknown>;
        };
      }
    ).viewOnly;
    expect(meta.schema.required).toEqual(expect.arrayContaining(['name', 'bizRegNo']));
    expect(meta.topLabels).toMatchObject({ name: '협력사명' });
    expect(meta.labels).toMatchObject({ name: '이름', ceoName: '대표자' });
    expect(meta.pickers.categoryIds).toMatchObject({ tool: 'masterdata_reference', value: 'id' });

    // Engineers cannot register suppliers, so they cannot open its form either.
    const engineer = await connect(await userWithRole('engineer'));
    const denied = await engineer.callTool({ name: 'form_open', arguments: { tool: 'supplier_create' } });
    expect(denied.isError).toBe(true);

    // A tool the administrator switched off has no form.
    await db.insert(mcpToolPolicies).values({ toolName: 'po_create', enabled: false });
    factory.invalidate();
    const again = await connect(await userWithRole('buyer'));
    const off = await again.callTool({ name: 'form_open', arguments: { tool: 'po_create' } });
    expect(off.isError).toBe(true);
    await db.delete(mcpToolPolicies).where(eq(mcpToolPolicies.toolName, 'po_create'));
    factory.invalidate();
  });
});
