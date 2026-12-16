// Admin console, signed in with a seeded session (the OIDC round trip itself is the IdP's job).
import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { uniq } from './lib/data.js';
import { BASE_URL } from './lib/env.js';
import { expect, test } from './lib/fixtures.js';

test('the dashboard opens for a signed-in administrator', async ({ consolePage: page }) => {
  await page.goto('/console/');
  await expect(page.getByRole('heading', { name: '대시보드', level: 1 })).toBeVisible();
  await expect(page.getByText('시간대별 도구 호출')).toBeVisible();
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

test('an administrator sets another account’s language on the Users page', async ({
  consolePage: page,
  sql,
}) => {
  const email = `e2e-lang-${uniq()}@example.com`.toLowerCase();
  const name = `E2E 언어 ${uniq()}`;
  await sql`insert into users (id, email, name, user_type, locale)
    values (${randomUUID()}, ${email}, ${name}, 'internal', 'ko')`;

  await page.goto('/console/users');
  await page.getByLabel('이름 또는 이메일').fill(email);
  const row = page.getByRole('row', { name: new RegExp(email) });
  await expect(row.getByRole('cell', { name: '한국어' })).toBeVisible();

  await row.getByRole('button', { name: '편집' }).click();
  await page.getByRole('dialog').getByLabel('언어').selectOption('en');
  await page.getByRole('dialog').getByRole('button', { name: '저장' }).click();
  await expect(row.getByRole('cell', { name: 'English' })).toBeVisible();
  const [saved] = await sql<{ locale: string }[]>`select locale from users where email = ${email}`;
  expect(saved?.locale).toBe('en');
  // The administrator's own console stays in their language.
  await expect(page.getByRole('heading', { name: '사용자', level: 1 })).toBeVisible();
});
