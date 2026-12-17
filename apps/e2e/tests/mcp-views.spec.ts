// Every MCP App view, opened from a real tool result the way Claude/ChatGPT would open it.
import { expect, test } from './lib/fixtures.js';

/** One read-only entry tool per view. The data is the demo seed on a freshly wiped database (codes are deterministic). */
const ENTRY: Array<[view: string, tool: string, args?: Record<string, unknown>]> = [
  ['suppliers', 'supplier_search'],
  ['items', 'item_search'],
  ['bom', 'bom_sourcing_coverage', { itemCode: 'FG-0000001' }],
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
  const frame = await host.open('suppliers', await mcp.call('supplier_search'), 'light', PHONE);
  const row = frame.locator('table[data-cards] tbody tr').first();
  await expect(row).toHaveCSS('display', 'flex');
  // Every cell but the card's heading carries its column heading as a label.
  const headings = await frame.locator('thead th').allTextContents();
  const labels = await row
    .locator('td')
    .evaluateAll((cells) => cells.map((c) => c.getAttribute('data-label')));
  expect(labels).toEqual([null, ...headings.slice(1)]);
  await expect(row.locator('td[data-title]')).toHaveCount(1);

  // The same view on a desktop-width host keeps its columns.
  await page.locator('iframe').evaluate((el) => {
    (el as HTMLIFrameElement).style.width = '820px';
  });
  await expect(row).toHaveCSS('display', 'table-row');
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
