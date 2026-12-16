import { portalCredentials, roles, suppliers, userRoles, users } from '@zaidentia/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { base32Decode, hotp, timeStep } from '../src/auth/totp.js';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/http/app.js';
import { createLogger } from '../src/logger.js';
import { type AppContext, createContext } from '../src/platform/context.js';
import { bizRegNo, describeDb, TEST_DB_URL, testDb } from './helpers.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL;
const describePortal = REDIS_URL ? describeDb : describeDb.skip;

/** Cookie jar over Fastify inject. */
function browser(app: FastifyInstance) {
  const jar = new Map<string, string>();
  return async (method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) => {
    const res = await app.inject({
      method,
      url,
      ...(body === undefined ? {} : { payload: body as object }),
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of res.cookies) {
      if (c.value === '' || (c.maxAge !== undefined && c.maxAge <= 0)) jar.delete(c.name);
      else jar.set(c.name, c.value);
    }
    const cookies = Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
    return { status: res.statusCode, body: res.json() as Record<string, unknown>, cookies };
  };
}

describePortal('supplier portal ID/password + TOTP sign-in', () => {
  let ctx: AppContext;
  let app: FastifyInstance;
  let userId: string;
  const loginId = `vendor${Date.now()}@test.example`;

  const codeAt = (secret: string, offsetSteps = 0) =>
    hotp(base32Decode(secret), timeStep(Date.now()) + offsetSteps);

  beforeAll(async () => {
    const { db } = await testDb();
    const config = loadConfig({
      NODE_ENV: 'test',
      SRM_ROLE: 'portal',
      LOG_LEVEL: 'silent',
      PUBLIC_URL: 'http://localhost:3000',
      DATABASE_URL: TEST_DB_URL!,
      REDIS_URL: REDIS_URL!,
      APP_SECRET: 'test-secret-test-secret-test-secret-123',
      OIDC_ISSUER: 'http://localhost:8080/realms/test',
      RUN_MIGRATIONS_ON_START: 'false',
      PORTAL_LOCKOUT_THRESHOLD: '3',
      PORTAL_MFA_REQUIRED: 'true',
    });
    ctx = createContext(config, createLogger('silent', false));
    app = await buildApp(ctx, { version: 'test' });
    await ctx.redis.flushdb();

    const [s] = await db
      .insert(suppliers)
      .values({ code: `SUPT${Date.now()}`, name: '포털테스트(주)', bizRegNo: bizRegNo(Date.now() % 1e9) })
      .returning();
    const [u] = await db
      .insert(users)
      .values({ email: loginId, name: '협력사 담당', userType: 'supplier', supplierId: s!.id })
      .returning();
    userId = u!.id;
    const [role] = await db.select().from(roles).where(eq(roles.code, 'supplier_user'));
    await db.insert(userRoles).values({ userId, roleId: role!.id });
  });

  afterAll(async () => {
    await app?.close();
    await ctx?.close();
  });

  it('walks first login: temp password → change → enroll TOTP → session', async () => {
    const { PortalAuthService } = await import('../src/auth/portal-auth.js');
    const admin = new PortalAuthService(ctx.db, {
      totpKey: ctx.keys.totp,
      mfaRequired: true,
      lockoutThreshold: 3,
      lockoutMinutes: 15,
      totpIssuer: 'T',
    });
    const { temporaryPassword } = await admin.issueTemporaryPassword(userId);
    const b = browser(app);

    expect((await b('GET', '/portal/api/me')).status).toBe(401);
    expect((await b('POST', '/portal/api/auth/login', { loginId, password: 'Wrong-Pass-123' })).status).toBe(
      401,
    );

    let r = await b('POST', '/portal/api/auth/login', {
      loginId: loginId.toUpperCase(),
      password: temporaryPassword,
    });
    expect(r.body.next).toBe('change_password');
    // Steps cannot be skipped.
    expect((await b('GET', '/portal/api/auth/totp/setup')).status).toBe(409);
    expect((await b('POST', '/portal/api/auth/change-password', { newPassword: 'short' })).status).toBe(400);
    r = await b('POST', '/portal/api/auth/change-password', { newPassword: temporaryPassword });
    expect(r.status).toBe(400);
    r = await b('POST', '/portal/api/auth/change-password', { newPassword: 'Supplier-Pass-2026' });
    expect(r.body.next).toBe('setup_totp');

    r = await b('GET', '/portal/api/auth/totp/setup');
    const secret = r.body.secret as string;
    expect(r.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await b('POST', '/portal/api/auth/totp/setup', { code: '000000' })).status).toBe(400);
    r = await b('POST', '/portal/api/auth/totp/setup', { code: codeAt(secret) });
    expect(r.body.next).toBe('done');

    const me = await b('GET', '/portal/api/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ loginId, mfaEnabled: true, mfaRequired: true, userType: 'supplier' });
    // With an enrolled second factor there is no reminder, and it cannot be turned off when required.
    expect(r.cookies?.zsrm_portal_mfa_notice).toBeUndefined();
    expect((await b('POST', '/portal/api/account/totp/disable', { code: codeAt(secret, 1) })).status).toBe(
      403,
    );

    // Second login: password then TOTP; the code used at enrollment cannot be replayed.
    await b('POST', '/portal/api/auth/logout');
    expect((await b('GET', '/portal/api/me')).status).toBe(401);
    r = await b('POST', '/portal/api/auth/login', { loginId, password: 'Supplier-Pass-2026' });
    expect(r.body.next).toBe('totp');
    expect((await b('GET', '/portal/api/me')).status).toBe(401);
    r = await b('POST', '/portal/api/auth/totp', { code: codeAt(secret) });
    expect(r.status).toBe(400);
    r = await b('POST', '/portal/api/auth/totp', { code: codeAt(secret, 1) });
    expect(r.body.next).toBe('done');

    // Authenticated password change requires the current password and honours history.
    expect(
      (
        await b('POST', '/portal/api/account/password', {
          currentPassword: 'nope',
          newPassword: 'Another-Pass-2026',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await b('POST', '/portal/api/account/password', {
          currentPassword: 'Supplier-Pass-2026',
          newPassword: temporaryPassword,
        })
      ).status,
    ).toBe(400);
    r = await b('POST', '/portal/api/account/password', {
      currentPassword: 'Supplier-Pass-2026',
      newPassword: 'Another-Pass-2026',
    });
    expect(r.status).toBe(200);
  });

  it('locks the account after repeated failures, and an admin reset unlocks it', async () => {
    const b = browser(app);
    for (let i = 0; i < 2; i++) {
      expect(
        (await b('POST', '/portal/api/auth/login', { loginId, password: 'Bad-Password-1' })).status,
      ).toBe(401);
    }
    expect((await b('POST', '/portal/api/auth/login', { loginId, password: 'Bad-Password-1' })).status).toBe(
      423,
    );
    // Even the right password is refused while locked.
    expect(
      (await b('POST', '/portal/api/auth/login', { loginId, password: 'Another-Pass-2026' })).status,
    ).toBe(423);

    await ctx.db
      .update(portalCredentials)
      .set({ lockedUntil: null })
      .where(eq(portalCredentials.userId, userId));
    const r = await b('POST', '/portal/api/auth/login', { loginId, password: 'Another-Pass-2026' });
    expect(r.body.next).toBe('totp');
  });

  it('rejects unknown IDs, disabled users and internal users with a generic answer', async () => {
    const b = browser(app);
    expect(
      (await b('POST', '/portal/api/auth/login', { loginId: 'nobody@x.example', password: 'Whatever-123' }))
        .body,
    ).toMatchObject({ error: 'invalid_credentials' });

    await ctx.db.update(users).set({ status: 'disabled' }).where(eq(users.id, userId));
    const r = await b('POST', '/portal/api/auth/login', { loginId, password: 'Another-Pass-2026' });
    expect(r.status).toBe(403);
    await ctx.db.update(users).set({ status: 'active' }).where(eq(users.id, userId));
  });
});

describePortal('supplier portal with optional MFA (default)', () => {
  let ctx: AppContext;
  let app: FastifyInstance;
  let userId: string;
  const loginId = `optmfa${Date.now()}@test.example`;
  const codeAt = (secret: string, offsetSteps = 0) =>
    hotp(base32Decode(secret), timeStep(Date.now()) + offsetSteps);

  beforeAll(async () => {
    const { db } = await testDb();
    const config = loadConfig({
      NODE_ENV: 'test',
      SRM_ROLE: 'portal',
      LOG_LEVEL: 'silent',
      PUBLIC_URL: 'http://localhost:3000',
      DATABASE_URL: TEST_DB_URL!,
      REDIS_URL: REDIS_URL!,
      APP_SECRET: 'test-secret-test-secret-test-secret-123',
      OIDC_ISSUER: 'http://localhost:8080/realms/test',
      RUN_MIGRATIONS_ON_START: 'false',
    });
    ctx = createContext(config, createLogger('silent', false));
    app = await buildApp(ctx, { version: 'test' });
    // Fresh sign-in rate-limit window (shared Redis with the suite above).
    await ctx.redis.flushdb();

    const [s] = await db
      .insert(suppliers)
      .values({ code: `SUPO${Date.now()}`, name: '선택MFA(주)', bizRegNo: bizRegNo((Date.now() + 7) % 1e9) })
      .returning();
    const [u] = await db
      .insert(users)
      .values({ email: loginId, name: '협력사 담당', userType: 'supplier', supplierId: s!.id })
      .returning();
    userId = u!.id;
    const [role] = await db.select().from(roles).where(eq(roles.code, 'supplier_user'));
    await db.insert(userRoles).values({ userId, roleId: role!.id });
  });

  afterAll(async () => {
    await app?.close();
    await ctx?.close();
  });

  it('signs in without OTP, reminds every time, and lets the user enroll and remove it', async () => {
    const { PortalAuthService } = await import('../src/auth/portal-auth.js');
    const admin = new PortalAuthService(ctx.db, {
      totpKey: ctx.keys.totp,
      mfaRequired: false,
      lockoutThreshold: 5,
      lockoutMinutes: 15,
      totpIssuer: 'T',
    });
    const { temporaryPassword } = await admin.issueTemporaryPassword(userId);
    const b = browser(app);

    let r = await b('POST', '/portal/api/auth/login', { loginId, password: temporaryPassword });
    expect(r.body.next).toBe('change_password');
    r = await b('POST', '/portal/api/auth/change-password', { newPassword: 'Optional-Mfa-2026' });
    // No enrollment step: signed in with the password alone, plus a reminder.
    expect(r.body.next).toBe('done');
    expect(r.cookies.zsrm_portal_mfa_notice).toBe('1');
    expect((await b('GET', '/portal/api/me')).body).toMatchObject({ mfaEnabled: false, mfaRequired: false });

    // Every later sign-in reminds again while no authenticator is enrolled.
    await b('POST', '/portal/api/auth/logout');
    r = await b('POST', '/portal/api/auth/login', { loginId, password: 'Optional-Mfa-2026' });
    expect(r.body.next).toBe('done');
    expect(r.cookies.zsrm_portal_mfa_notice).toBe('1');

    // Self-service enrollment from account settings; the offered secret is stable until confirmed.
    r = await b('GET', '/portal/api/account/totp/setup');
    const secret = r.body.secret as string;
    expect(r.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await b('GET', '/portal/api/account/totp/setup')).body.secret).toBe(secret);
    expect((await b('POST', '/portal/api/account/totp/setup', { code: '000000' })).status).toBe(400);
    expect((await b('POST', '/portal/api/account/totp/setup', { code: codeAt(secret) })).status).toBe(200);
    expect((await b('GET', '/portal/api/me')).body).toMatchObject({ mfaEnabled: true });
    expect((await b('GET', '/portal/api/account/totp/setup')).status).toBe(409);

    // Next sign-in asks for the code and no longer reminds.
    await b('POST', '/portal/api/auth/logout');
    r = await b('POST', '/portal/api/auth/login', { loginId, password: 'Optional-Mfa-2026' });
    expect(r.body.next).toBe('totp');
    r = await b('POST', '/portal/api/auth/totp', { code: codeAt(secret, 1) });
    expect(r.body.next).toBe('done');
    expect(r.cookies.zsrm_portal_mfa_notice).toBeUndefined();

    // Turning it off needs a current, unused code.
    expect((await b('POST', '/portal/api/account/totp/disable', { code: codeAt(secret, 1) })).status).toBe(
      400,
    );
    expect((await b('POST', '/portal/api/account/totp/disable', { code: codeAt(secret, -1) })).status).toBe(
      400,
    );
    await ctx.db
      .update(portalCredentials)
      .set({ totpLastStep: null, failedAttempts: 0 })
      .where(eq(portalCredentials.userId, userId));
    expect((await b('POST', '/portal/api/account/totp/disable', { code: codeAt(secret) })).status).toBe(200);
    expect((await b('GET', '/portal/api/me')).body).toMatchObject({ mfaEnabled: false });
  });
});
