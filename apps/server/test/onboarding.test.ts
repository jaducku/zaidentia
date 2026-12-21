import { outboundMessages, supplierDocuments, suppliers } from '@zaidentia/db';
import { normalizeBizRegNo } from '@zaidentia/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/http/app.js';
import { createLogger } from '../src/logger.js';
import type { Actor } from '../src/modules/actor.js';
import { reminderStageFor } from '../src/modules/onboarding/documents.service.js';
import { maskAccount } from '../src/modules/onboarding/onboarding.service.js';
import { type AppContext, createContext } from '../src/platform/context.js';
import { sniffContentType } from '../src/platform/files.js';
import { signFileLink } from '../src/platform/signed-link.js';
import { createServices, type Services, serviceOptionsFrom } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, TEST_DB_URL, testDb } from './helpers.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL;
const describeHttp = REDIS_URL ? describeDb : describeDb.skip;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function multipartBody(fields: Record<string, string>, file: { name: string; data: Buffer; type: string }) {
  const boundary = `----zsrm${Math.random().toString(16).slice(2)}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
    ),
    file.data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return { payload: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

function browser(app: FastifyInstance) {
  const jar = new Map<string, string>();
  const send = async (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    body?: unknown,
    raw?: { payload: Buffer; contentType: string },
  ) => {
    const res = await app.inject({
      method,
      url,
      ...(raw ? { payload: raw.payload } : body === undefined ? {} : { payload: body as object }),
      headers: {
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(raw ? { 'content-type': raw.contentType } : {}),
      },
    });
    for (const c of res.cookies) {
      if (c.value === '' || (c.maxAge !== undefined && c.maxAge <= 0)) jar.delete(c.name);
      else jar.set(c.name, c.value);
    }
    const isJson = String(res.headers['content-type'] ?? '').includes('json');
    return {
      status: res.statusCode,
      // biome-ignore lint/suspicious/noExplicitAny: test responses are inspected ad hoc
      body: (isJson ? res.json() : {}) as Record<string, any>,
      raw: res.rawPayload,
      headers: res.headers,
    };
  };
  return send;
}

it('recognises uploads by content and masks account numbers', () => {
  expect(sniffContentType(PDF)?.contentType).toBe('application/pdf');
  expect(sniffContentType(PNG)?.contentType).toBe('image/png');
  expect(sniffContentType(Buffer.from('<html><script>'))).toBeNull();
  expect(maskAccount('110-123-456789')).toBe('********6789');
  expect(reminderStageFor(90)).toBeNull();
  expect(reminderStageFor(60)).toBe(60);
  expect(reminderStageFor(31)).toBe(60);
  expect(reminderStageFor(30)).toBe(30);
  expect(reminderStageFor(3)).toBe(7);
  expect(reminderStageFor(-1)).toBe(0);
});

describeHttp('supplier onboarding: invite → self-registration → application → review', () => {
  let ctx: AppContext;
  let app: FastifyInstance;
  let svc: Services;
  let buyer: Actor;
  let manager: Actor;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  const run = Date.now() % 1e6;
  const brn = bizRegNo(run * 7 + 3);

  beforeAll(async () => {
    ({ db } = await testDb());
    const config = loadConfig({
      NODE_ENV: 'test',
      SRM_ROLE: 'all',
      LOG_LEVEL: 'silent',
      PUBLIC_URL: 'http://localhost:3000',
      DATABASE_URL: TEST_DB_URL!,
      REDIS_URL: REDIS_URL!,
      APP_SECRET: 'test-secret-test-secret-test-secret-123',
      OIDC_ISSUER: 'http://localhost:8080/realms/test',
      RUN_MIGRATIONS_ON_START: 'false',
      PORTAL_MFA_REQUIRED: 'false',
    });
    ctx = createContext(config, createLogger('silent', false));
    app = await buildApp(ctx, { version: 'test' });
    await ctx.redis.flushdb();
    svc = createServices(db, serviceOptionsFrom(ctx));
    buyer = await makeActor(db, { permissions: ['supplier:read', 'supplier:write'] });
    manager = await makeActor(db, { permissions: ['supplier:read', 'supplier:write', 'supplier:approve'] });
  });
  afterAll(async () => {
    await app?.close();
    await ctx?.close();
  });

  it('runs the whole onboarding flow', async () => {
    const email = `sales${run}@vendor.example`;
    const { invitation, link } = await svc.onboarding.invite(
      { companyName: `신규정밀-${run}`, email, contactName: '박영업', categoryIds: [], validDays: 14 },
      buyer,
    );
    expect(invitation.status).toBe('sent');
    const token = new URL(link).searchParams.get('token')!;
    const [mail] = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedId, invitation.id), eq(outboundMessages.toAddress, email)));
    expect(mail?.body).toContain(link);

    const b = browser(app);
    expect((await b('GET', '/portal/api/onboarding/invitation?token=wrong-token-wrong-token')).status).toBe(
      404,
    );
    const inspect = await b('GET', `/portal/api/onboarding/invitation?token=${token}`);
    expect(inspect.status).toBe(200);
    expect(inspect.body.companyName).toBe(`신규정밀-${run}`);

    const weak = await b('POST', '/portal/api/onboarding/register', {
      token,
      company: { name: `신규정밀(주)-${run}`, bizRegNo: brn, ceoName: '김대표' },
      user: { name: '박영업', loginId: `newvendor${run}`, password: 'short' },
    });
    expect(weak.status).toBe(400);

    const password = 'Vendor!Pass-2026x';
    const reg = await b('POST', '/portal/api/onboarding/register', {
      token,
      company: { name: `신규정밀(주)-${run}`, bizRegNo: brn, ceoName: '김대표', address: '경기도 화성시' },
      user: { name: '박영업', loginId: `newvendor${run}`, password, phone: '010-1234-5678' },
    });
    expect(reg.status).toBe(201);
    // The link is single-use.
    expect((await b('GET', `/portal/api/onboarding/invitation?token=${token}`)).status).toBe(404);

    // Sign in (MFA off in this test) and work on the application.
    const login = await b('POST', '/portal/api/auth/login', { loginId: `newvendor${run}`, password });
    expect(login.body.next).toBe('done');
    const draft = await b('GET', '/portal/api/application');
    expect(draft.body.application.status).toBe('draft');
    expect(draft.body.application.supplier.status).toBe('prospect');

    const early = await b('POST', '/portal/api/application/submit');
    expect(early.status).toBe(400);
    expect(early.body.details.missing).toEqual(
      expect.arrayContaining(['categories', 'bank', 'doc_business_license', 'doc_bank_account']),
    );

    const cats = await b('GET', '/portal/api/reference/categories');
    const upd = await b('PATCH', '/portal/api/application', {
      bank: { bankName: '국민은행', accountHolder: '신규정밀(주)', accountNo: '110-123-456789' },
      categoryIds: [cats.body[0].id],
      introduction: 'CNC 가공 전문',
    });
    expect(upd.status).toBe(200);
    expect(upd.body.bank.accountNoMasked).toBe('********6789');
    expect(JSON.stringify(upd.body)).not.toContain('110-123-456789');

    const html = await b(
      'POST',
      '/portal/api/documents',
      undefined,
      multipartBody(
        { docType: 'business_license' },
        { name: 'evil.pdf', data: Buffer.from('<html><script>alert(1)</script>'), type: 'application/pdf' },
      ),
    );
    expect(html.status).toBe(400);
    const noExpiry = await b(
      'POST',
      '/portal/api/documents',
      undefined,
      multipartBody({ docType: 'iso9001' }, { name: 'iso.pdf', data: PDF, type: 'application/pdf' }),
    );
    expect(noExpiry.status).toBe(400);

    const lic = await b(
      'POST',
      '/portal/api/documents',
      undefined,
      multipartBody(
        { docType: 'business_license', title: '사업자등록증' },
        { name: '사업자등록증.pdf', data: PDF, type: 'application/pdf' },
      ),
    );
    expect(lic.status).toBe(201);
    const bank1 = await b(
      'POST',
      '/portal/api/documents',
      undefined,
      multipartBody({ docType: 'bank_account' }, { name: 'bank.png', data: PNG, type: 'image/png' }),
    );
    // A second bank statement supersedes the first.
    const bank2 = await b(
      'POST',
      '/portal/api/documents',
      undefined,
      multipartBody({ docType: 'bank_account' }, { name: 'bank2.pdf', data: PDF, type: 'application/pdf' }),
    );
    expect(bank2.status).toBe(201);
    const iso = await b(
      'POST',
      '/portal/api/documents',
      undefined,
      multipartBody(
        {
          docType: 'iso9001',
          certNo: 'KR-Q-1234',
          expiresOn: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
        },
        { name: 'iso.pdf', data: PDF, type: 'application/pdf' },
      ),
    );
    expect(iso.status).toBe(201);
    const docs = await b('GET', '/portal/api/documents');
    expect(docs.body.items.map((d: { docType: string }) => d.docType).sort()).toEqual([
      'bank_account',
      'business_license',
      'iso9001',
    ]);
    const [old] = await db.select().from(supplierDocuments).where(eq(supplierDocuments.id, bank1.body.id));
    expect(old?.status).toBe('superseded');

    const file = await b('GET', `/portal/api/documents/${lic.body.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.raw.equals(PDF)).toBe(true);

    const submitted = await b('POST', '/portal/api/application/submit');
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('submitted');
    expect(submitted.body.supplier.status).toBe('pending');
    // Locked while under review.
    expect((await b('PATCH', '/portal/api/application', { introduction: 'x' })).status).toBe(409);

    // Reviewer side.
    const queue = await svc.onboarding.listApplications({ page: 1, pageSize: 100 });
    const row = queue.items.find((a) => a.supplier.bizRegNo.replace(/-/g, '') === brn);
    expect(row).toBeTruthy();
    await expect(
      svc.onboarding.decide({ applicationId: row!.id, decision: 'approve', reason: '이상 없음' }, buyer),
    ).rejects.toThrow(/권한/);
    await expect(
      svc.onboarding.decide({ applicationId: row!.id, decision: 'approve', reason: '이상 없음' }, manager),
    ).rejects.toThrow(/필수 서류 확인/);
    await expect(svc.onboarding.revealAccount(row!.id, buyer)).rejects.toThrow(/권한/);
    expect(await svc.onboarding.revealAccount(row!.id, manager)).toBe('110-123-456789');

    // Signed link from the MCP side opens the file without a session; tampering fails.
    const url = new URL(signFileLink(ctx.keys.fileLink, 'http://localhost:3000', lic.body.file.id));
    const signed = await app.inject({ method: 'GET', url: `${url.pathname}${url.search}` });
    expect(signed.statusCode).toBe(200);
    // Change the signature's first character to a different one (a fixed 'A' is a no-op when it already starts with A).
    const tampered = url.search.replace(/sig=(.)/, (_m, c: string) => `sig=${c === 'A' ? 'B' : 'A'}`);
    const bad = await app.inject({ method: 'GET', url: `${url.pathname}${tampered}` });
    expect(bad.statusCode).toBe(403);

    // Return for correction, supplier resubmits, then documents verified and approved.
    await svc.documents.review(
      { documentId: bank2.body.id, decision: 'reject', note: '예금주가 상호와 다릅니다' },
      buyer,
    );
    const returned = await svc.onboarding.decide(
      { applicationId: row!.id, decision: 'return', reason: '통장 사본 재제출 필요' },
      buyer,
    );
    expect(returned.status).toBe('returned');
    const bank3 = await b(
      'POST',
      '/portal/api/documents',
      undefined,
      multipartBody({ docType: 'bank_account' }, { name: 'bank3.pdf', data: PDF, type: 'application/pdf' }),
    );
    expect((await b('POST', '/portal/api/application/submit')).body.submitCount).toBe(2);
    await svc.documents.review({ documentId: lic.body.id, decision: 'verify' }, buyer);
    await svc.documents.review({ documentId: bank3.body.id, decision: 'verify' }, buyer);
    const approved = await svc.onboarding.decide(
      { applicationId: row!.id, decision: 'approve', reason: '서류 확인 완료' },
      manager,
    );
    expect(approved.status).toBe('approved');
    expect(approved.supplier.status).toBe('approved');
    expect(approved.history.map((h) => h.status)).toEqual([
      'draft',
      'submitted',
      'returned',
      'submitted',
      'approved',
    ]);

    // Expiring certificate: one reminder per threshold.
    const r1 = await svc.documents.sendExpiryReminders();
    expect(r1.reminded).toBeGreaterThanOrEqual(1);
    const [isoRow] = await db.select().from(supplierDocuments).where(eq(supplierDocuments.id, iso.body.id));
    expect(isoRow?.reminderStage).toBe(30);
    const before = (await svc.documents.list({ supplierId: approved.supplier.id, page: 1, pageSize: 50 }))
      .items;
    await svc.documents.sendExpiryReminders();
    const [again] = await db.select().from(supplierDocuments).where(eq(supplierDocuments.id, iso.body.id));
    expect(again?.reminderStage).toBe(30);
    expect(before.find((d) => d.id === iso.body.id)?.expiry).toBe('expiring');
    const expiring = await svc.documents.list({ expiringWithinDays: 30, page: 1, pageSize: 200 });
    expect(expiring.items.some((d) => d.id === iso.body.id)).toBe(true);
  });

  it('refuses invitations that would take over existing suppliers', async () => {
    const [existing] = await db
      .insert(suppliers)
      .values({
        code: `SUP-T${run}`,
        name: `기존-${run}`,
        bizRegNo: normalizeBizRegNo(bizRegNo(run * 7 + 5)),
        status: 'approved',
      })
      .returning();
    await expect(
      svc.onboarding.invite(
        {
          companyName: 'x',
          email: `a${run}@x.example`,
          contactName: 'x',
          bizRegNo: existing!.bizRegNo,
          categoryIds: [],
          validDays: 7,
        },
        buyer,
      ),
    ).rejects.toThrow(/이미 등록된/);
    await expect(
      svc.onboarding.invite(
        {
          companyName: 'x',
          email: `b${run}@x.example`,
          contactName: 'x',
          supplierId: existing!.id,
          categoryIds: [],
          validDays: 7,
        },
        buyer,
      ),
    ).rejects.toThrow(/잠재 협력사만/);

    // Registration with someone else's business number is refused.
    const { link } = await svc.onboarding.invite(
      { companyName: 'y', email: `c${run}@x.example`, contactName: 'y', categoryIds: [], validDays: 7 },
      buyer,
    );
    const token = new URL(link).searchParams.get('token')!;
    const res = await app.inject({
      method: 'POST',
      url: '/portal/api/onboarding/register',
      payload: {
        token,
        company: { name: 'y', bizRegNo: existing!.bizRegNo, ceoName: 'y' },
        user: { name: 'y', loginId: `yy${run}`, password: 'Vendor!Pass-2026x' },
      },
    });
    expect(res.statusCode).toBe(409);
  });
});
