import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { notifications, outboundMessages, roles, userRoles, users } from '@zaidentia/db';
import { SUPPLIER_STATUS_LABELS } from '@zaidentia/shared';
import { currentLocale, localized, registerCatalog, t, tr, tx } from '@zaidentia/shared/i18n';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkScope, SCOPES } from '../../../scripts/i18n.mjs';
import type { McpAuthInfo } from '../src/auth/access-token.js';
import { createLogger } from '../src/logger.js';
import { createMcpServerFactory } from '../src/mcp/server.js';
import { runWithLocale } from '../src/platform/i18n.js';
import { queueMail } from '../src/platform/mail.js';
import { createServices } from '../src/services.js';
import { describeDb, testDb } from './helpers.js';

describe('translation runtime (ADR-0027)', () => {
  registerCatalog('en', {
    '테스트 {0}건 중 {1}건': 'Showing {1} of {0} tests',
    'verb\u0004승인': 'Approve',
    '테스트 라벨': 'Test label',
  });

  it('keeps Korean as the source and translates templates with reordered values', () => {
    const n = 12;
    const shown = 3;
    expect(runWithLocale('ko', () => t`테스트 ${n}건 중 ${shown}건`)).toBe('테스트 12건 중 3건');
    expect(runWithLocale('en', () => t`테스트 ${n}건 중 ${shown}건`)).toBe('Showing 3 of 12 tests');
    // Unknown text falls back to the Korean source.
    expect(runWithLocale('en', () => t`번역 없는 ${n}건`)).toBe('번역 없는 12건');
  });

  it('supports contexts, static strings and label records', () => {
    expect(runWithLocale('en', () => tx('verb')`승인`)).toBe('Approve');
    expect(runWithLocale('ko', () => tx('verb')`승인`)).toBe('승인');
    expect(runWithLocale('en', () => tr('테스트 라벨'))).toBe('Test label');
    const labels = localized({ a: '테스트 라벨', b: '그대로' });
    expect(runWithLocale('en', () => labels.a)).toBe('Test label');
    expect(runWithLocale('en', () => Object.entries(labels))).toEqual([
      ['a', 'Test label'],
      ['b', '그대로'],
    ]);
    expect(runWithLocale('ko', () => ({ ...labels }))).toEqual({ a: '테스트 라벨', b: '그대로' });
  });

  it('keeps locales apart across concurrent async work', async () => {
    const run = (locale: 'ko' | 'en') =>
      runWithLocale(locale, async () => {
        await new Promise((r) => setTimeout(r, 5));
        return currentLocale();
      });
    expect(await Promise.all([run('en'), run('ko'), run('en')])).toEqual(['en', 'ko', 'en']);
  });

  it('localizes shared labels and zod messages', () => {
    expect(runWithLocale('en', () => SUPPLIER_STATUS_LABELS.approved)).not.toBe('승인');
    const parsed = z.string().min(3).safeParse('a');
    const message = (locale: 'ko' | 'en') =>
      runWithLocale(locale, () => z.string().min(3).safeParse('a').error?.issues[0]?.message);
    expect(parsed.success).toBe(false);
    expect(message('en')).toMatch(/Too small/i);
    expect(message('ko')).toMatch(/[가-힣]/);
  });
});

describe('translation coverage', () => {
  // Every Korean text in product code is marked for translation and has English (scripts/i18n.mjs).
  for (const scope of Object.keys(SCOPES)) {
    it(`${scope}: no untranslated or missing text`, () => {
      const { missing, untranslated, mismatched, conflicts } = checkScope(scope);
      expect(conflicts.map((c) => `${c.id}: ${c.translation}`)).toEqual([]);
      expect(untranslated.map((u) => `${u.file}:${u.line} ${u.id}`)).toEqual([]);
      expect(missing.map((m) => `${m.file}:${m.line} ${m.id}`)).toEqual([]);
      expect(mismatched.map((m) => `${m.file}:${m.line} ${m.id}`)).toEqual([]);
    });
  }
});

describeDb('per-account language over MCP and mail', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let factory: ReturnType<typeof createMcpServerFactory>;

  async function user(locale: 'ko' | 'en') {
    const [u] = await db
      .insert(users)
      .values({
        email: `i18n.${Date.now()}${Math.random()}@test.example`,
        name: 'i18n',
        userType: 'internal',
        locale,
      })
      .returning();
    const [role] = await db.select().from(roles).where(eq(roles.code, 'buyer'));
    await db.insert(userRoles).values({ userId: u!.id, roleId: role!.id });
    return u!;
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
      views: new Map([['suppliers', '<!doctype html><html lang="ko"><body>suppliers</body></html>']]),
      logger: createLogger('silent', false),
      version: 'test',
    });
  });
  afterAll(async () => (await testDb()).close());

  it('lists tools, schemas and views in the account language', async () => {
    const en = await connect((await user('en')).id);
    const tools = (await en.listTools()).tools;
    const whoami = tools.find((x) => x.name === 'srm_whoami')!;
    expect(whoami.title).not.toMatch(/[가-힣]/);
    expect(whoami.description).not.toMatch(/[가-힣]/);
    const get = tools.find((x) => x.name === 'supplier_get')!;
    const idDescription = (get.inputSchema.properties as Record<string, { description?: string }>).id
      ?.description;
    expect(idDescription).toBeTruthy();
    expect(idDescription).not.toMatch(/[가-힣]/);
    expect(en.getInstructions()).not.toMatch(/[가-힣]/);
    const view = await en.readResource({ uri: 'ui://zaidentia/suppliers.html' });
    expect((view.contents[0] as { text: string }).text).toContain('<html lang="en">');

    const ko = await connect((await user('ko')).id);
    const koWhoami = (await ko.listTools()).tools.find((x) => x.name === 'srm_whoami')!;
    expect(koWhoami.title).toBe('내 정보 및 권한');
  });

  it('answers in the account language and switches it with srm_preferences_set', async () => {
    const u = await user('ko');
    const client = await connect(u.id);
    const before = await client.callTool({ name: 'supplier_search', arguments: { query: '없는협력사' } });
    expect((before._meta as { locale?: string }).locale).toBe('ko');
    expect((before.content as Array<{ text: string }>)[0]!.text).toMatch(/협력사/);

    const set = await client.callTool({ name: 'srm_preferences_set', arguments: { locale: 'en' } });
    expect(set.isError).toBeFalsy();
    expect((set.content as Array<{ text: string }>)[0]!.text).not.toMatch(/[가-힣]/);
    const [row] = await db.select({ locale: users.locale }).from(users).where(eq(users.id, u.id));
    expect(row?.locale).toBe('en');

    const after = await connect(u.id);
    const result = await after.callTool({ name: 'supplier_search', arguments: { query: '없는협력사' } });
    expect((result._meta as { locale?: string }).locale).toBe('en');
    expect((result.content as Array<{ text: string }>)[0]!.text).not.toMatch(/[가-힣]/);
  });

  it('renders mail in the recipient language', async () => {
    const recipient = await user('en');
    registerCatalog('en', { '메일 테스트 {0}': 'Mail test {0}' });
    // The sender works in Korean; the message is rendered for the English-speaking recipient.
    await runWithLocale('ko', () =>
      queueMail(db, {
        to: recipient.email,
        subject: () => t`메일 테스트 ${1}`,
        body: () => t`메일 테스트 ${2}`,
        relatedType: 'supplier',
      }),
    );
    const [note] = await db.select().from(notifications).where(eq(notifications.userId, recipient.id));
    expect(note?.title).toBe('Mail test 1');
    const [mail] = await db
      .select()
      .from(outboundMessages)
      .where(eq(outboundMessages.toAddress, recipient.email));
    expect(mail?.body).toBe('Mail test 2');
  });
});
