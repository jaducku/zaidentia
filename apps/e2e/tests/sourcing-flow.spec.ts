// Business flows driven through the MCP views, on data each test creates for itself.
import { bizRegNo, inDays, uniq } from './lib/data.js';
import { expect, test } from './lib/fixtures.js';

test('a supplier entered in the form_open input form is registered', async ({ mcp, host }) => {
  const name = `E2E 협력사 ${uniq()}`;
  const brn = bizRegNo();
  const frame = await host.open('forms', await mcp.call('form_open', { tool: 'supplier_create' }));

  await frame.getByLabel('협력사명').fill(name);
  await frame.getByLabel('사업자등록번호').fill(brn);
  await frame.getByRole('button', { name: '저장' }).click();
  await expect(frame.getByRole('status')).toBeVisible();

  const found = await mcp.data<{ items: Array<{ name: string; bizRegNo: string; statusLabel: string }> }>(
    'supplier_search',
    { query: name },
  );
  expect(found.items.filter((s) => s.name === name)).toEqual([
    expect.objectContaining({
      bizRegNo: `${brn.slice(0, 3)}-${brn.slice(3, 5)}-${brn.slice(5)}`,
      statusLabel: '잠재',
    }),
  ]);
  expect(host.errors).toEqual([]);
});

test('the form rejects an invalid business registration number without saving', async ({ mcp, host }) => {
  const name = `E2E 오류 ${uniq()}`;
  const frame = await host.open('forms', await mcp.call('form_open', { tool: 'supplier_create' }));
  await frame.getByLabel('협력사명').fill(name);
  await frame.getByLabel('사업자등록번호').fill('123-45-67890');
  await frame.getByRole('button', { name: '저장' }).click();
  await expect(frame.getByRole('alert')).toContainText('사업자등록번호');
  // The search is fuzzy, so look for this exact name.
  const found = await mcp.data<{ items: Array<{ name: string }> }>('supplier_search', { query: name });
  expect(found.items.filter((s) => s.name === name)).toEqual([]);
});

test('an RFQ drafted over MCP is sent to its AVL suppliers from the rfx view', async ({ mcp, host }) => {
  const title = `E2E RFQ ${uniq()}`;
  const draft = await mcp.call('rfx_create', {
    title,
    dueAt: inDays(7),
    lines: [{ itemCode: 'CP-0000001', qty: 100 }],
    inviteAvl: true,
  });
  expect(draft.isError).toBeFalsy();
  const rfxId = (draft.structuredContent as { rfx: { id: string } }).rfx.id;

  const frame = await host.open('rfx', draft);
  await expect(frame.getByRole('heading', { name: title })).toBeVisible();
  await expect(frame.getByText('작성중', { exact: true })).toBeVisible();
  await expect(frame.getByText('대한정밀(주)')).toBeVisible();

  // Sending is the user's decision: two clicks in the view, never a model call.
  await frame.getByRole('button', { name: '발송', exact: true }).click();
  await frame.getByRole('button', { name: '발송 확정' }).click();
  await expect(frame.getByText('작성중', { exact: true })).toBeHidden();

  const after = await mcp.data<{ rfx: { status: string } }>('rfx_get', { rfxId });
  expect(after.rfx.status).toBe('published');
  expect(host.errors).toEqual([]);
});
