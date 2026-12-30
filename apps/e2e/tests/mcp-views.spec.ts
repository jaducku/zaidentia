// Every MCP App view, opened from a real tool result the way Claude/ChatGPT would open it.
import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { BASE_URL } from './lib/env.js';
import { expect, type Mcp, type ToolResult, test } from './lib/fixtures.js';

/** One read-only entry tool per view. The data is the demo seed on a freshly wiped database (codes are deterministic). */
const ENTRY: Array<[view: string, tool: string, args?: Record<string, unknown>]> = [
  ['suppliers', 'supplier_search'],
  ['items', 'item_search'],
  ['bom', 'bom_list'],
  ['avl', 'avl_list', { itemCode: 'CP-0000001' }],
  ['rfx', 'rfx_list'],
  ['auctions', 'auction_list'],
  ['orders', 'po_list'],
  ['contracts', 'contract_list'],
  ['prices', 'price_list'],
  ['approvals', 'approval_list'],
  ['onboarding', 'onboarding_queue'],
  ['imports', 'import_template', { kind: 'items' }],
  ['quality', 'inspection_list'],
  ['performance', 'evaluation_cycle_list'],
  ['risk', 'risk_dashboard'],
  ['analytics', 'analytics_overview'],
  ['notifications', 'agenda_get'],
  ['forms', 'form_open', { tool: 'supplier_create' }],
];

test('every view a tool advertises is a built MCP App', async ({ mcp }) => {
  const { tools } = await mcp.client.listTools();
  const views = new Set<string>();
  for (const t of tools) {
    const uri = (t._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri;
    if (uri) views.add(uri.replace('ui://zaidentia/', '').replace('.html', ''));
  }
  expect([...views].sort()).toEqual(ENTRY.map(([v]) => v).sort());
  for (const view of views) {
    const html = await mcp.viewHtml(view);
    expect(html, view).not.toContain('빌드되지 않았습니다');
    expect(html.length, view).toBeGreaterThan(10_000);
  }
});

for (const [view, tool, args] of ENTRY) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${view} view renders ${tool} (${theme})`, async ({ mcp, host }) => {
      const result = await mcp.call(tool, args);
      expect(result.isError, JSON.stringify(result.content).slice(0, 300)).toBeFalsy();
      const frame = await host.open(view, result, theme);
      await expect(frame.locator('body')).not.toContainText(/오류가 발생|불러오지 못했|Error:/);
      // The view follows the host theme (ADR-0023 tokens).
      const bg = await frame.locator('body').evaluate((b) => getComputedStyle(b).colorScheme);
      expect(bg).toContain(theme);
      expect(host.errors).toEqual([]);
    });
  }
}

// Phones: the Claude and ChatGPT mobile apps give a view about 360px (ADR-0001: views are the only business UI).
const PHONE = 360;

for (const [view, tool, args] of ENTRY) {
  test(`${view} view fits a phone-width host`, async ({ mcp, host }) => {
    const result = await mcp.call(tool, args);
    const frame = await host.open(view, result, 'light', PHONE);
    const page = await frame.locator('html').evaluate((el) => ({
      width: el.clientWidth,
      content: el.scrollWidth,
    }));
    expect(page.content, 'the view must not scroll sideways').toBeLessThanOrEqual(page.width);
    expect(host.errors).toEqual([]);
  });
}

test('a wide table is a table on desktop and a list of cards on a phone', async ({ mcp, host, page }) => {
  const result = await mcp.call('supplier_search');
  const frame = await host.open('suppliers', result, 'light', PHONE);
  const row = frame.locator('table[data-cards] tbody tr').first();
  await expect(row).toHaveCSS('display', 'flex');
  // Every cell but the card's heading carries its column heading as a label.
  const headings = await frame.locator('thead th').allTextContents();
  const labels = await row
    .locator('td')
    .evaluateAll((cells) => cells.map((c) => c.getAttribute('data-label')));
  expect(labels).toEqual([null, ...headings.slice(1)]);
  await expect(row.locator('td[data-title]')).toHaveCount(1);

  // The same view on a desktop-width host keeps its columns, shows the whole page and pages with previous / next.
  await page.locator('iframe').evaluate((el) => {
    (el as HTMLIFrameElement).style.width = '820px';
  });
  await expect(row).toHaveCSS('display', 'table-row');
  const list = result.structuredContent as { items: unknown[] };
  await expect(frame.locator('tbody tr:visible')).toHaveCount(list.items.length);
  await expect(frame.locator('button.more-rows')).toBeHidden();
  await expect(frame.locator('.pager button')).toHaveCount(2);
});

test('a card opens its record on a phone', async ({ mcp, host }) => {
  const frame = await host.open('suppliers', await mcp.call('supplier_search'), 'light', PHONE);
  const row = frame.locator('table[data-cards] tbody tr').first();
  const name = await row.locator('td[data-title]').textContent();
  await row.click();
  await expect(frame.locator('h1.title')).toHaveText(name!);
  // Detail fields read as label/value rows.
  await expect(frame.locator('.grid > .field').first()).toHaveCSS('display', 'grid');
  expect(host.errors).toEqual([]);
});

// A page of cards is long on a phone, so a list starts with its first rows (responsive.ts).
const FIRST_ROWS = 8;

interface ListPage {
  items: unknown[];
  total: number;
}

/**
 * The first page of a list that has a second one. The server writes the demo dataset after it is
 * up (main.ts), so a spec that runs alone waits here until the list is long enough.
 */
async function firstOfSeveralPages(mcp: Mcp, tool: string): Promise<{ result: ToolResult; list: ListPage }> {
  let found: { result: ToolResult; list: ListPage } | undefined;
  await expect
    .poll(
      async () => {
        const result = await mcp.call(tool);
        // List results keep their page at the top level (suppliers) or under `page` (orders).
        const content = result.structuredContent as ListPage | { page: ListPage };
        const list = 'items' in content ? content : content.page;
        found = { result, list };
        return list.total > list.items.length;
      },
      { message: `${tool} lists more than one page of demo data`, timeout: 90_000 },
    )
    .toBe(true);
  return found!;
}

test('a long list on a phone shows the next rows when its end scrolls into sight', async ({ mcp, host }) => {
  test.setTimeout(150_000);
  const { result, list } = await firstOfSeveralPages(mcp, 'supplier_search');
  const frame = await host.open('suppliers', result, 'light', PHONE);
  const cards = frame.locator('table[data-cards] tbody tr:visible');
  await expect(cards).toHaveCount(FIRST_ROWS);
  // The pager waits for the rows that are already loaded.
  await expect(frame.locator('.pager')).toBeHidden();

  await frame.locator('button.more-rows').scrollIntoViewIfNeeded();
  await expect(cards).toHaveCount(list.items.length);
  await expect(frame.locator('.pager')).toBeVisible();
  expect(host.errors).toEqual([]);
});

// Both shapes of list result grow the same way.
for (const [view, tool] of [
  ['suppliers', 'supplier_search'],
  ['orders', 'po_list'],
] as const) {
  test(`on a phone "more" adds rows, then the next page, below the ${view} list`, async ({
    mcp,
    host,
    page,
  }) => {
    test.setTimeout(150_000);
    // A host where the view cannot tell what is in sight: the buttons alone must reach every row.
    await page.addInitScript(() => {
      delete (window as { IntersectionObserver?: unknown }).IntersectionObserver;
    });
    const { result, list } = await firstOfSeveralPages(mcp, tool);
    const firstPage = list.items.length;
    const twoPages = Math.min(list.total, firstPage * 2);

    const frame = await host.open(view, result, 'light', PHONE);
    const cards = frame.locator('table[data-cards] tbody tr:visible');
    const moreRows = frame.locator('button.more-rows');
    const pager = frame.locator('.pager button');
    const showAllRows = async () => {
      while (await moreRows.count()) await moreRows.click();
    };

    await expect(cards).toHaveCount(FIRST_ROWS);
    const firstCard = await cards.first().locator('td[data-title]').textContent();
    await showAllRows();
    await expect(cards).toHaveCount(firstPage);

    // The next page is added under the first one: the first row stays, and there is no "previous".
    // Two pages make exactly two pages of rows: the server's order is stable, so no row is on both.
    await expect(pager).toHaveCount(1);
    await pager.click();
    await expect(frame.locator('table[data-cards] tbody tr')).toHaveCount(twoPages);
    await expect(cards.first().locator('td[data-title]')).toHaveText(firstCard!);
    await showAllRows();
    await expect(cards).toHaveCount(twoPages);
    // "More" stays while there are pages left, and goes once everything is on screen.
    await expect(pager).toHaveCount(twoPages < list.total ? 1 : 0);
    expect(host.errors).toEqual([]);
  });
}

test('incoming inspection lists every supplier, filters in the view, and returns from a lot to the same list', async ({
  mcp,
  host,
}) => {
  // No supplier: the full list of all suppliers' lots (once the demo dataset is written).
  const { result } = await firstOfSeveralPages(mcp, 'inspection_list');
  const all = (result.structuredContent as { page: { total: number; items: Array<{ code: string }> } }).page;
  const frame = await host.open('quality', result, 'light');
  await expect(frame.locator('.subtitle').first()).toContainText(`${all.total}`);
  const rows = frame.locator('tbody tr');

  // Search by lot number in the filter bar.
  const code = all.items[0]!.code;
  await frame.getByPlaceholder('로트번호·LOT·협력사·품목 검색').fill(code);
  await frame.getByRole('button', { name: '검색', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(code);

  // One lot in detail, then back to the same filtered list.
  await rows.first().click();
  await expect(frame.locator('h1.title')).toHaveText(code);
  await frame.getByRole('button', { name: '목록' }).click();
  await expect(rows).toHaveCount(1);
  await expect(frame.getByPlaceholder('로트번호·LOT·협력사·품목 검색')).toHaveValue(code);

  // Clearing the filters brings the whole list back.
  await frame.getByRole('button', { name: '조건 지우기' }).click();
  await expect(frame.locator('.subtitle').first()).toContainText(`${all.total}`);
  expect(host.errors).toEqual([]);
});

/** A list tool's result once the demo dataset has rows for it. */
async function withRows(mcp: Mcp, tool: string): Promise<ToolResult> {
  let found: ToolResult | undefined;
  await expect
    .poll(
      async () => {
        found = await mcp.call(tool);
        return (found.structuredContent as { page: ListPage }).page.items.length;
      },
      { message: `${tool} lists demo rows`, timeout: 90_000 },
    )
    .toBeGreaterThan(0);
  return found!;
}

/** Picks options in a list filter (shadcn faceted filter: a popover of check boxes) and applies them. */
async function pickFilter(frame: import('@playwright/test').FrameLocator, label: string, options: string[]) {
  await frame.locator(`[data-filter="${label}"]`).click();
  const panel = frame.getByRole('dialog', { name: label });
  for (const o of options) await panel.getByLabel(o, { exact: true }).check();
  await panel.getByRole('button', { name: '적용하기' }).click();
  await expect(panel).toBeHidden();
}

test('list filters are multi-select combo boxes, and a detail returns to the filtered list', async ({
  mcp,
  host,
}) => {
  const { result } = await firstOfSeveralPages(mcp, 'inspection_list');
  const frame = await host.open('quality', result, 'light');
  // No radio-like chip rows for filtering.
  await expect(frame.locator('.chip[aria-pressed]')).toHaveCount(0);
  const rows = frame.locator('tbody tr');
  await pickFilter(frame, '상태', ['합격', '불합격']);
  const filter = frame.locator('[data-filter="상태"]');
  await expect(filter).toContainText('합격');
  await expect(filter).toContainText('불합격');
  await expect(rows.first()).toBeVisible();
  const statuses = await frame.locator('tbody tr [data-slot="badge"]').allTextContents();
  expect(statuses.every((s) => /합격/.test(s))).toBe(true);
  expect(statuses.some((s) => s.includes('검사 대기'))).toBe(false);

  const code = (await rows.first().locator('td').first().textContent())!.trim();
  await rows.first().click();
  await expect(frame.locator('h1.title')).toHaveText(code);
  await frame.getByRole('button', { name: '목록' }).click();
  await expect(filter).toContainText('불합격');
  await expect(rows.first()).toContainText(code);
  expect(host.errors).toEqual([]);
});

test('the BOM list opens a BOM and returns to the list', async ({ mcp, host }) => {
  const result = await withRows(mcp, 'bom_list');
  const frame = await host.open('bom', result, 'light');
  const rows = frame.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  await rows.first().click();
  await expect(frame.locator('h1.title')).not.toHaveText('BOM 목록');
  await frame.getByRole('button', { name: '목록' }).first().click();
  await expect(frame.locator('h1.title')).toHaveText('BOM 목록');
  expect(host.errors).toEqual([]);
});

/** The released 14-inch notebook: assemblies under assemblies in its engineering BOM. */
async function engineeringBom(mcp: Mcp): Promise<ToolResult> {
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const { page } = await mcp.data<{
          page: { items: Array<{ id: string; item: { itemType: string } }> };
        }>('bom_list', { q: 'ZB-7450', bomType: 'engineering', pageSize: 100 });
        id = page.items.find((b) => b.item.itemType === 'finished')?.id;
        return !!id;
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  return mcp.call('bom_get', { bomId: id });
}

test('a sub-assembly opens in place, level by level, without another request', async ({
  mcp,
  host,
  page,
}) => {
  const result = await engineeringBom(mcp);
  const frame = await host.open('bom', result, 'light');
  await page.evaluate(() => {
    const original = window.callTool;
    (window as unknown as { calls: string[] }).calls = [];
    window.callTool = (name, args) => {
      (window as unknown as { calls: string[] }).calls.push(name);
      return original(name, args);
    };
  });
  const title = await frame.locator('h1.title').textContent();
  const rows = frame.locator('tbody tr');
  const before = await rows.count();

  const base = rows.filter({ hasText: '노트북 베이스 ASSY 14형' });
  await base.click();
  await expect(base.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  await expect(rows).toHaveCount(before + 3);
  await rows.filter({ hasText: '방열 ASSY 14형' }).getByRole('button').press('Enter');
  await expect(rows).toHaveCount(before + 3 + 4);
  await expect(frame.locator('h1.title')).toHaveText(title!);

  // Closing the parent hides everything below it.
  await base.click();
  await expect(rows).toHaveCount(before);
  await frame.getByRole('button', { name: '모두 펼치기' }).click();
  expect(await rows.count()).toBeGreaterThan(before + 40);
  await frame.getByRole('button', { name: '모두 접기' }).click();
  await expect(rows).toHaveCount(before);
  expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual([]);
  expect(host.errors).toEqual([]);
});

test('a sub-assembly is loaded in place when the host drops the view-only data', async ({
  mcp,
  host,
  page,
}) => {
  const { _meta: _, ...result } = await engineeringBom(mcp);
  const frame = await host.open('bom', result as ToolResult, 'light', PHONE);
  const row = frame.locator('tbody tr').filter({ hasText: '노트북 베이스 ASSY 14형' });
  await row.click();
  await expect(frame.locator('tbody tr').filter({ hasText: '방열 ASSY 14형' })).toHaveCount(1);
  await expect(row.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  const width = await frame
    .locator('html')
    .evaluate((el) => ({ view: el.clientWidth, content: el.scrollWidth }));
  expect(width.content).toBeLessThanOrEqual(width.view);
  // Coming back from another tab, the open line loads its level again if the host dropped it.
  await page.evaluate(() => {
    const original = window.callTool;
    window.callTool = async (name, args) => {
      const { _meta: _, ...rest } = await original(name, args);
      return rest as Awaited<ReturnType<typeof original>>;
    };
  });
  await frame.getByRole('tab', { name: '사용처' }).click();
  await expect(row).toHaveCount(0);
  await frame.getByRole('tab', { name: '구성' }).click();
  await expect(frame.locator('tbody tr').filter({ hasText: '방열 ASSY 14형' })).toHaveCount(1);
  expect(host.errors).toEqual([]);
});

test('a price row opens the price detail instead of expanding in place', async ({ mcp, host }) => {
  const result = await withRows(mcp, 'price_list');
  const frame = await host.open('prices', result, 'light');
  const rows = frame.locator('tbody tr');
  const count = await rows.count();
  await rows.first().click();
  await expect(frame.locator('h1.title')).not.toHaveText('단가 마스터');
  await frame.getByRole('button', { name: '목록' }).first().click();
  await expect(frame.locator('h1.title')).toHaveText('단가 마스터');
  await expect(rows).toHaveCount(count);
  expect(host.errors).toEqual([]);
});

test('the AVL opens as the whole list without an item, and an entry returns to it', async ({ mcp, host }) => {
  const result = await mcp.call('avl_list');
  expect(result.isError).toBeFalsy();
  const frame = await host.open('avl', result, 'light');
  await expect(frame.locator('h1.title')).toHaveText('AVL 전체');
  const rows = frame.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  const supplier = (await rows.first().locator('td strong').first().textContent())!.trim();
  await rows.first().click();
  await expect(frame.locator('h1.title')).toHaveText(supplier);
  await frame.getByRole('button', { name: '목록' }).click();
  await expect(frame.locator('h1.title')).toHaveText('AVL 전체');
  expect(host.errors).toEqual([]);
});

test('supplier financials list every supplier, and a supplier returns to the list', async ({ mcp, host }) => {
  const result = await mcp.call('risk_financial_list');
  expect(result.isError).toBeFalsy();
  const frame = await host.open('risk', result, 'light');
  await expect(frame.locator('h1.title')).toHaveText('협력사 재무');
  const rows = frame.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  const supplier = (await rows.first().locator('td strong').first().textContent())!.trim();
  await rows.first().click();
  await expect(frame.locator('h1.title')).toHaveText(`${supplier} 재무`);
  await frame.getByRole('button', { name: '목록' }).click();
  await expect(frame.locator('h1.title')).toHaveText('협력사 재무');
  expect(host.errors).toEqual([]);
});

test('an exchange-rate currency opens its rate history and returns to the currencies', async ({
  mcp,
  host,
}) => {
  const result = await mcp.call('fx_rate_list');
  const frame = await host.open('analytics', result, 'light');
  const rows = frame.locator('tbody tr');
  const code = (await rows.first().locator('td').first().textContent())!.trim();
  await rows.first().click();
  await expect(frame.locator('h1.title')).toContainText(code);
  await frame.getByRole('button', { name: '목록' }).click();
  await expect(frame.locator('h1.title')).toHaveText('환율');
  expect(host.errors).toEqual([]);
});

// ---- read-only connections (ADR-0032) ----

/** A second connection of the same account, with `?readonly=1`: none of the tools that change data. */
async function readOnlyConnection(pat: string) {
  const client = new Client({ name: 'zaidentia-e2e-readonly', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp?readonly=1`), {
      requestInit: { headers: { Authorization: `Bearer ${pat}` } },
    }),
  );
  return client;
}

test('a read-only connection shows a supplier without the buttons that change it', async ({
  mcp,
  pat,
  host,
}) => {
  const found = await mcp.data<{ items: Array<{ id: string; status: string }> }>('supplier_search', {
    status: ['approved'],
  });
  const id = found.items[0]!.id;
  // The account may suspend the supplier, and on a connection that can, the view offers it.
  const writable = await mcp.data<{ canEdit: boolean }>('supplier_get', { id });
  expect(writable.canEdit).toBe(true);

  const client = await readOnlyConnection(pat);
  const detail = await client.callTool({ name: 'supplier_get', arguments: { id } });
  expect(detail.structuredContent).toMatchObject({ canEdit: false, canApprove: false });
  const frame = await host.open('suppliers', detail, 'light');
  await expect(frame.locator('h1.title')).toBeVisible();
  // What is left is the way back to the list.
  await expect(frame.locator('main.app > .row').getByRole('button')).toHaveCount(0);
  expect(host.errors).toEqual([]);
  await client.close();
});

test('a read-only connection opens a notification without marking it read', async ({
  pat,
  host,
  page,
  sql,
  adminId,
}) => {
  // An unread notification of its own, so the test does not lean on what other tests left behind.
  const id = randomUUID();
  await sql`insert into notifications (id, user_id, topic, title, body, email)
    values (${id}, ${adminId}, 'general', '조회 전용 연결 확인', '읽지 않은 채로 남아야 합니다.', 'none')`;
  const readAt = async () => {
    const [row] = await sql<{ read_at: Date | null }[]>`select read_at from notifications where id = ${id}`;
    return row!.read_at;
  };

  const client = await readOnlyConnection(pat);
  const calls: string[] = [];
  await page.exposeFunction('callReadOnly', (name: string, args: Record<string, unknown>) => {
    calls.push(name);
    return client.callTool({ name, arguments: args });
  });
  const list = await client.callTool({ name: 'notification_list', arguments: { unreadOnly: true } });
  expect(list._meta).toMatchObject({ readOnly: true });
  const frame = await host.open('notifications', list, 'light');
  await page.evaluate(() => {
    window.callTool = (window as unknown as { callReadOnly: typeof window.callTool }).callReadOnly;
  });
  await expect(frame.getByRole('tab', { name: '할 일' })).toBeVisible();
  // Mail settings are read and saved by one tool, and marking read is a change: neither is offered.
  await expect(frame.getByRole('tab', { name: '메일 설정' })).toHaveCount(0);
  await expect(frame.getByRole('button', { name: '모두 읽음' })).toHaveCount(0);
  // Opening an unread notification shows it and asks the server for nothing.
  await frame.locator('ul.inbox li.unread button').filter({ hasText: '조회 전용 연결 확인' }).click();
  await expect(frame.locator('ul.inbox')).toHaveCount(0);
  await expect(frame.locator('body')).toContainText('읽지 않은 채로 남아야 합니다.');
  // Reading on still works.
  await frame.getByRole('tab', { name: '할 일' }).click();
  await expect(frame.getByRole('tab', { name: '할 일' })).toHaveAttribute('aria-selected', 'true');
  expect(calls).toEqual(['agenda_get']);
  expect(await readAt()).toBeNull();
  expect(host.errors).toEqual([]);
  await client.close();
});
