import { createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sign } from '@fastify/cookie';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { test as base, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import postgres from 'postgres';
import { ADMIN_EMAIL, APP_SECRET, BASE_URL, DATABASE_URL } from './env.js';

const here = dirname(fileURLToPath(import.meta.url));
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export type ToolResult = Awaited<ReturnType<Client['callTool']>>;

export interface Mcp {
  call(name: string, args?: Record<string, unknown>): Promise<ToolResult>;
  /** Calls a tool and returns its structured content, failing the test on a tool error. */
  data<T = Record<string, unknown>>(name: string, args?: Record<string, unknown>): Promise<T>;
  viewHtml(view: string): Promise<string>;
  client: Client;
}

export interface ViewHost {
  /**
   * Opens `view` in the harness host with `result` as its tool result; returns the view's frame.
   * `width` is the width the host gives the view: 820 like a desktop chat, about 360 on a phone.
   */
  open(
    view: string,
    result: ToolResult,
    theme?: 'light' | 'dark',
    width?: number,
  ): Promise<ReturnType<Page['frameLocator']>>;
  errors: string[];
}

interface WorkerFixtures {
  sql: postgres.Sql;
  adminId: string;
  pat: string;
  mcp: Mcp;
  consoleCookie: string;
  hostBundle: string;
}

interface TestFixtures {
  host: ViewHost;
  /** A page signed in to the admin console as the E2E administrator. */
  consolePage: Page;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  sql: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
    async ({}, use) => {
      const sql = postgres(DATABASE_URL, { max: 2, onnotice: () => {} });
      await use(sql);
      await sql.end();
    },
    { scope: 'worker' },
  ],
  adminId: [
    async ({ sql }, use) => {
      const [row] = await sql<{ id: string }[]>`select id from users where lower(email) = ${ADMIN_EMAIL}`;
      if (!row)
        throw new Error(
          `bootstrap admin ${ADMIN_EMAIL} missing: did the server start with INITIAL_ADMIN_EMAIL?`,
        );
      await use(row.id);
    },
    { scope: 'worker' },
  ],
  // A personal access token for the admin, stored exactly as the console would issue it (ADR-0021).
  pat: [
    async ({ sql, adminId }, use, info) => {
      const token = `zsrm_pat_${randomBytes(24).toString('base64url')}`;
      await sql`insert into mcp_access_tokens (id, user_id, name, token_prefix, token_hash, expires_at, created_by)
        values (${randomUUID()}, ${adminId}, ${`e2e worker ${info.workerIndex}`}, ${token.slice(0, 'zsrm_pat_'.length + 6)},
                ${sha256(token)}, now() + interval '1 day', ${adminId})`;
      await use(token);
    },
    { scope: 'worker' },
  ],
  mcp: [
    async ({ pat }, use) => {
      const client = new Client({ name: 'zaidentia-e2e', version: '1' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${pat}` } },
        }),
      );
      const call = (name: string, args: Record<string, unknown> = {}) =>
        client.callTool({ name, arguments: args });
      await use({
        client,
        call,
        async data(name, args) {
          const r = await call(name, args);
          if (r.isError) throw new Error(`${name} failed: ${JSON.stringify(r.content).slice(0, 500)}`);
          return r.structuredContent as never;
        },
        async viewHtml(view) {
          const r = await client.readResource({ uri: `ui://zaidentia/${view}.html` });
          const c = r.contents[0];
          if (!c || !('text' in c)) throw new Error(`view ${view} has no text content`);
          return c.text;
        },
      });
      await client.close();
    },
    { scope: 'worker' },
  ],
  // A console session row plus the signed cookie the browser would hold after the OIDC sign-in.
  consoleCookie: [
    async ({ sql, adminId }, use) => {
      const token = randomBytes(32).toString('base64url');
      await sql`insert into sessions (id, user_id, app, expires_at, user_agent)
        values (${sha256(token)}, ${adminId}, 'console', now() + interval '1 day', 'e2e')`;
      const key = Buffer.from(hkdfSync('sha256', APP_SECRET, 'zaidentia', 'session-cookie', 32));
      await use(sign(token, key.toString('base64url')));
    },
    { scope: 'worker' },
  ],
  hostBundle: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
    async ({}, use) => {
      const out = await build({
        entryPoints: [join(here, '../../harness/host.ts')],
        bundle: true,
        format: 'esm',
        write: false,
        logLevel: 'silent',
      });
      await use(out.outputFiles[0]!.text);
    },
    { scope: 'worker' },
  ],
  host: async ({ page, mcp, hostBundle }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.exposeFunction('callTool', (name: string, args: Record<string, unknown>) =>
      mcp.call(name, args),
    );
    await page.route('http://harness.local/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/host.js') return route.fulfill({ body: hostBundle, contentType: 'text/javascript' });
      return route.fulfill({
        body: '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><script type="module" src="/host.js"></script></body></html>',
        contentType: 'text/html',
      });
    });
    let opened = false;
    await use({
      errors,
      async open(view, result, theme = 'light', width = 820) {
        if (opened) throw new Error('one view per test');
        opened = true;
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('http://harness.local/');
        const html = await mcp.viewHtml(view);
        await page.evaluate(([h, r, t, w]) => window.startView(h, r as never, t, w), [
          html,
          result,
          theme,
          width,
        ] as const);
        const frame = page.frameLocator('iframe');
        await expect(frame.locator('.app').first()).toBeVisible();
        return frame;
      },
    });
  },
  consolePage: async ({ page, consoleCookie }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.context().addCookies([
      {
        name: 'zsrm_console',
        value: consoleCookie,
        url: `${BASE_URL}/console/`,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    await use(page);
    expect(errors, 'uncaught errors in the console').toEqual([]);
  },
});

export { expect };
