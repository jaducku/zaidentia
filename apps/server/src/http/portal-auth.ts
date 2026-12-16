import rateLimit from '@fastify/rate-limit';
import { localized, t } from '@zaidentia/shared/i18n';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import { touchLastLogin } from '../auth/identity.js';
import type { PendingLogin, PortalAuthService, PortalNext } from '../auth/portal-auth.js';
import { loadPrincipal } from '../auth/principal.js';
import type { SessionStore } from '../auth/sessions.js';
import { recordAudit } from '../platform/audit.js';
import type { AppContext } from '../platform/context.js';
import { randomToken, sha256Hex } from '../platform/crypto.js';
import { setMfaNotice } from './session-auth.js';

const PENDING_TTL_SECONDS = 600;
const PENDING_COOKIE = 'zsrm_portal_pending';
const MAX_STEP_ATTEMPTS = 5;

type StoredPending = PendingLogin & { attempts: number };

const loginBody = z.object({
  loginId: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});
const codeBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '6자리 숫자를 입력하세요'),
});
const newPasswordBody = z.object({ newPassword: z.string().min(1).max(200) });

const MESSAGES = localized({
  invalid: '아이디 또는 비밀번호가 올바르지 않습니다.',
  disabled: '사용이 중지된 계정입니다. 담당 구매 부서에 문의하세요.',
  notPermitted: '포털 사용 권한이 없습니다. 담당 구매 부서에 문의하세요.',
  noPending: '로그인 세션이 만료되었습니다. 처음부터 다시 로그인하세요.',
  wrongStep: '잘못된 로그인 단계입니다. 처음부터 다시 로그인하세요.',
  invalidCode: '인증 코드가 올바르지 않습니다.',
  tooMany: '시도 횟수를 초과했습니다. 처음부터 다시 로그인하세요.',
});

/**
 * Supplier-portal sign-in with an SRM-managed ID/password, then (by policy) TOTP.
 * Each step is a JSON call; the in-progress state lives in Redis behind an httpOnly cookie
 * and only the final step creates the portal session.
 */
export async function registerPortalAuth(
  app: FastifyInstance,
  ctx: AppContext,
  deps: { sessions: SessionStore; portalAuth: PortalAuthService },
) {
  const svc = deps.portalAuth;
  const secure = ctx.config.portalUrl.startsWith('https://');
  const lockMessage = () =>
    t`로그인 실패가 반복되어 계정이 잠겼습니다. ${ctx.config.PORTAL_LOCKOUT_MINUTES}분 후 다시 시도하거나 담당 구매 부서에 잠금 해제를 요청하세요.`;
  const key = (token: string) => `portal:pending:${sha256Hex(token)}`;

  const audit = (
    request: FastifyRequest,
    action: string,
    userId: string | null | undefined,
    outcome: 'success' | 'failure' | 'denied',
    summary: string,
    data?: Record<string, unknown>,
  ) =>
    recordAudit(ctx.db, {
      channel: 'portal',
      actorType: 'supplier',
      actorUserId: userId ?? null,
      action,
      outcome,
      summary,
      data: data ?? null,
      ip: request.ip,
      requestId: String(request.id),
    });

  async function readPending(request: FastifyRequest) {
    const raw = request.cookies[PENDING_COOKIE];
    const unsigned = raw ? request.unsignCookie(raw) : null;
    if (!unsigned?.valid || !unsigned.value) return null;
    const json = await ctx.redis.get(key(unsigned.value));
    return json ? { token: unsigned.value, state: JSON.parse(json) as StoredPending } : null;
  }

  async function savePending(token: string, state: StoredPending) {
    await ctx.redis.set(key(token), JSON.stringify(state), 'KEEPTTL');
  }

  async function dropPending(reply: FastifyReply, token: string) {
    await ctx.redis.del(key(token));
    reply.clearCookie(PENDING_COOKIE, { path: '/portal' });
  }

  /** Works out the next step; when none is left, opens the session. */
  async function advance(
    request: FastifyRequest,
    reply: FastifyReply,
    token: string,
    state: StoredPending,
  ): Promise<{ next: PortalNext }> {
    const next = await svc.next(state);
    if (next !== 'done') {
      await savePending(token, { ...state, attempts: 0 });
      return { next };
    }
    await dropPending(reply, token);
    await deps.sessions.create(reply, 'portal', state.userId, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
    await Promise.all([touchLastLogin(ctx.db, state.userId), svc.markLoggedIn(state.userId)]);
    // No second factor was asked for, so none is enrolled: remind the user to add one.
    if (!state.totpVerified) setMfaNotice(reply, 'portal', secure);
    await audit(request, 'auth.login', state.userId, 'success', t`포털 로그인`, {
      method: 'password',
      mfa: state.totpVerified,
    });
    return { next: 'done' };
  }

  /** Loads the pending sign-in and checks the browser is at `step`. */
  async function atStep(request: FastifyRequest, reply: FastifyReply, step: PortalNext) {
    const pending = await readPending(request);
    if (!pending) {
      void reply.code(401).send({ error: 'no_pending', message: MESSAGES.noPending });
      return null;
    }
    if ((await svc.next(pending.state)) !== step) {
      void reply.code(409).send({ error: 'wrong_step', message: MESSAGES.wrongStep });
      return null;
    }
    return pending;
  }

  /** Counts a failed step; after too many the whole sign-in must restart. */
  async function stepFailed(reply: FastifyReply, token: string, state: StoredPending) {
    const attempts = state.attempts + 1;
    if (attempts >= MAX_STEP_ATTEMPTS) {
      await dropPending(reply, token);
      return reply.code(401).send({ error: 'no_pending', message: MESSAGES.tooMany });
    }
    await savePending(token, { ...state, attempts });
    return reply.code(400).send({ error: 'invalid_code', message: MESSAGES.invalidCode });
  }

  await app.register(
    async (scope) => {
      await scope.register(rateLimit, {
        max: 20,
        timeWindow: '1 minute',
        redis: ctx.redis,
        nameSpace: 'zsrm:rl:portal-auth:',
        skipOnError: true,
      });

      scope.post('/login', async (request, reply) => {
        const input = loginBody.parse(request.body);
        const result = await svc.login(input.loginId, input.password);
        if (!result.ok) {
          await audit(request, 'auth.login', result.userId, 'failure', t`포털 로그인 실패`, {
            loginId: input.loginId.toLowerCase(),
            reason: result.reason,
          });
          if (result.reason === 'locked')
            return reply.code(423).send({ error: 'locked', message: lockMessage() });
          if (result.reason === 'disabled')
            return reply.code(403).send({ error: 'disabled', message: MESSAGES.disabled });
          return reply.code(401).send({ error: 'invalid_credentials', message: MESSAGES.invalid });
        }
        const principal = await loadPrincipal(ctx.db, result.pending.userId);
        if (principal?.userType !== 'supplier' || !principal.permissions.has('portal:access')) {
          await audit(request, 'auth.login', result.pending.userId, 'denied', t`포털 로그인 거부`, {
            reason: 'not_permitted',
          });
          return reply.code(403).send({ error: 'not_permitted', message: MESSAGES.notPermitted });
        }
        const previous = await readPending(request);
        if (previous) await ctx.redis.del(key(previous.token));
        const token = randomToken(32);
        const state: StoredPending = { ...result.pending, attempts: 0 };
        await ctx.redis.set(key(token), JSON.stringify(state), 'EX', PENDING_TTL_SECONDS);
        reply.setCookie(PENDING_COOKIE, token, {
          path: '/portal',
          httpOnly: true,
          secure,
          sameSite: 'strict',
          maxAge: PENDING_TTL_SECONDS,
          signed: true,
        });
        return advance(request, reply, token, state);
      });

      /** Lets the page resume a sign-in in progress after a reload. */
      scope.get('/pending', async (request, reply) => {
        const pending = await readPending(request);
        if (!pending) return reply.code(401).send({ error: 'no_pending', message: MESSAGES.noPending });
        return { next: await svc.next(pending.state), loginId: pending.state.loginId };
      });

      scope.post('/totp', async (request, reply) => {
        const { code } = codeBody.parse(request.body);
        const pending = await atStep(request, reply, 'totp');
        if (!pending) return;
        const result = await svc.verifyTotp(pending.state, code);
        if (result === 'locked') {
          await audit(request, 'auth.login', pending.state.userId, 'failure', t`포털 OTP 실패로 잠김`, {
            reason: 'locked',
          });
          await dropPending(reply, pending.token);
          return reply.code(423).send({ error: 'locked', message: lockMessage() });
        }
        if (result === 'invalid') {
          await audit(request, 'auth.login', pending.state.userId, 'failure', t`포털 OTP 불일치`, {
            reason: 'invalid_totp',
          });
          return stepFailed(reply, pending.token, pending.state);
        }
        return advance(request, reply, pending.token, pending.state);
      });

      scope.post('/change-password', async (request, reply) => {
        const { newPassword } = newPasswordBody.parse(request.body);
        const pending = await atStep(request, reply, 'change_password');
        if (!pending) return;
        await svc.changePassword(pending.state.userId, newPassword);
        await audit(
          request,
          'auth.password_change',
          pending.state.userId,
          'success',
          t`포털 비밀번호 변경 (최초/재설정)`,
        );
        return advance(request, reply, pending.token, pending.state);
      });

      scope.get('/totp/setup', async (request, reply) => {
        const pending = await atStep(request, reply, 'setup_totp');
        if (!pending) return;
        const setup = svc.beginTotpSetup(pending.state);
        await savePending(pending.token, pending.state);
        const qrDataUrl = await QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 220 });
        return { ...setup, qrDataUrl, issuer: ctx.config.PORTAL_TOTP_ISSUER };
      });

      scope.post('/totp/setup', async (request, reply) => {
        const { code } = codeBody.parse(request.body);
        const pending = await atStep(request, reply, 'setup_totp');
        if (!pending) return;
        if (!(await svc.confirmTotpSetup(pending.state, code))) {
          return stepFailed(reply, pending.token, pending.state);
        }
        await audit(request, 'auth.mfa_enroll', pending.state.userId, 'success', t`포털 OTP 등록`);
        return advance(request, reply, pending.token, pending.state);
      });

      scope.post('/cancel', async (request, reply) => {
        const pending = await readPending(request);
        if (pending) await dropPending(reply, pending.token);
        return { ok: true };
      });
    },
    { prefix: '/portal/api/auth' },
  );
}
