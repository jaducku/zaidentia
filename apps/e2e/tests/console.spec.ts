// Admin console, signed in with a seeded session (the OIDC round trip itself is the IdP's job).
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { uniq } from './lib/data.js';
import { BASE_URL } from './lib/env.js';
import { expect, test } from './lib/fixtures.js';

test('the dashboard opens for a signed-in administrator', async ({ consolePage: page }) => {
  await page.goto('/console/');
  await expect(page.getByRole('heading', { name: '대시보드', level: 1 })).toBeVisible();
  await expect(page.getByText('시간대별 도구 호출')).toBeVisible();
});

test('after sign-in without a second factor, a toast leads to sign-in security', async ({
  consolePage: page,
}) => {
  // The OIDC callback sets this one-shot flag when the IdP reports no enrolled authenticator.
  await page
    .context()
    .addCookies([
      { name: 'zsrm_console_mfa_notice', value: '1', domain: new URL(BASE_URL).hostname, path: '/console' },
    ]);
  await page.goto('/console/');
  const toast = page.getByRole('status').filter({ hasText: '2단계 인증이 설정되지 않았습니다' });
  await expect(toast).toBeVisible();
  await page.screenshot({ path: 'test-results/mfa-toast.png' });
  await toast.getByRole('button', { name: '지금 등록' }).click();
  await expect(page.getByRole('heading', { name: '로그인 보안', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/console\/me\/security$/);
  await page.screenshot({ path: 'test-results/mfa-security.png' });
  // The flag is read once: a reload shows no reminder.
  await page.goto('/console/');
  await expect(page.getByRole('heading', { name: '대시보드', level: 1 })).toBeVisible();
  await expect(page.getByText('2단계 인증이 설정되지 않았습니다')).toHaveCount(0);
});

test('without a session the console asks to sign in', async ({ page }) => {
  await page.goto('/console/mcp/tools');
  const login = page.getByRole('link', { name: 'SSO로 로그인' });
  await expect(login).toBeVisible();
  // The sign-in link starts the OIDC flow and brings the visitor back to the page they asked for.
  expect(await login.getAttribute('href')).toContain(encodeURIComponent('/console/mcp/tools'));
});

test('a tool card opens a linkable detail drawer that closes with Esc and Back', async ({
  consolePage: page,
}) => {
  await page.goto('/console/mcp/tools');
  await expect(page.locator('.tool-card').first()).toBeVisible();
  await page.getByLabel('도구 검색').fill('supplier_create');
  await page.getByRole('button', { name: '협력사 등록 상세 보기' }).click();

  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/[?&]tool=supplier_create/);
  await expect(drawer.getByText('파라미터')).toBeVisible();
  await expect(drawer.getByText('bizRegNo')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page).not.toHaveURL(/tool=/);

  await page.goForward();
  await expect(drawer).toBeVisible();
  await page.goBack();
  await expect(drawer).toBeHidden();

  // A shared link opens the drawer directly; closing it keeps the visitor on the catalog.
  await page.goto('/console/mcp/tools?tool=item_create');
  await expect(page.getByRole('dialog')).toContainText('item_create');
  await page.getByRole('button', { name: '닫기' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL(/\/console\/mcp\/tools$/);
});

test('switching a tool off in the drawer blocks it over MCP until it is switched back on', async ({
  consolePage: page,
  mcp,
}) => {
  const tool = 'fx_rate_list';
  // A switched-off tool disappears from the server, so the call fails at the protocol level.
  const works = () =>
    mcp.call(tool).then(
      (r) => !r.isError,
      () => false,
    );
  expect(await works()).toBe(true);
  // The server writes the demo dataset in one transaction after start-up, holding the audit chain
  // lock until it commits; a policy change (which is audited) waits for that, so start after it.
  await expect
    .poll(
      async () => {
        const list = (await mcp.call('po_list')).structuredContent as { page: { total: number } };
        return list.page.total > 100;
      },
      { message: 'the demo dataset is written', timeout: 90_000 },
    )
    .toBe(true);

  await page.goto(`/console/mcp/tools?tool=${tool}`);
  const toggle = page.getByRole('dialog').getByRole('switch', { name: `${tool} 사용` });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(works).toBe(false);

  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect.poll(works).toBe(true);
});

test('a personal access token issued in the console works for MCP', async ({ consolePage: page }) => {
  const name = `E2E 토큰 ${uniq()}`;
  await page.goto('/console/me/tokens');
  await page.getByRole('button', { name: '새 토큰 발급' }).click();
  await page.getByLabel('이름').fill(name);
  await page.getByRole('button', { name: '발급', exact: true }).click();
  const token = ((await page.getByTestId('pat-secret').textContent()) ?? '').trim();
  expect(token).toMatch(/^zsrm_pat_/);
  await page.getByRole('button', { name: '복사했습니다' }).click();
  await expect(page.getByRole('cell', { name })).toBeVisible();

  const client = new Client({ name: 'e2e-pat-check', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  const who = await client.callTool({ name: 'srm_whoami', arguments: {} });
  expect(who.structuredContent).toMatchObject({ email: 'e2e-admin@example.com' });
  await client.close();
});
