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
