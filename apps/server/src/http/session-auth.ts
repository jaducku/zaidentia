import rateLimit from '@fastify/rate-limit';
import type { Permission } from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as oidc from 'openid-client';
import { resolveUser, touchLastLogin } from '../auth/identity.js';
import type { OidcDiscovery } from '../auth/oidc.js';
import { loadPrincipal, type Principal } from '../auth/principal.js';
import type { SessionApp, SessionStore } from '../auth/sessions.js';
import type { Actor } from '../modules/actor.js';
import { recordAudit } from '../platform/audit.js';
import type { AppContext } from '../platform/context.js';
import { setRequestLocale } from '../platform/i18n.js';

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
    sessionId?: string;
  }
}

export interface SessionAuthOptions {
  app: SessionApp;
  userType: 'internal' | 'supplier';
  /** Principal must hold at least one of these to use the app. */
  anyOf: Permission[];
  sessions: SessionStore;
  /**
   * OIDC sign-in at the corporate IdP (console). Omitted for apps that sign users in
   * themselves (the supplier portal registers its own ID/password routes).
   */
  oidc?: {
    discovery: OidcDiscovery;
    clientId: string;
    clientSecret: string | undefined;
    /** Public origin serving this app, e.g. https://console.example.com */
    baseUrl: string;
    /**
     * Whether the user has enrolled a second factor at the IdP (null: unknown). MFA is
     * optional; users without one get a reminder after every sign-in.
     */
    otpEnrolled?: (email: string) => Promise<boolean | null>;
  };
}

const FLOW_TTL_SECONDS = 600;
const flowCookie = (app: SessionApp) => `zsrm_${app}_flow`;

/**
 * One-shot, script-readable cookie telling the app just signed in to remind the user that no
 * second factor is enrolled (shown as a toast, then deleted by the page). Holds no secret.
 */
export const mfaNoticeCookie = (app: SessionApp) => `zsrm_${app}_mfa_notice`;
export function setMfaNotice(reply: FastifyReply, app: SessionApp, secure: boolean) {
  reply.setCookie(mfaNoticeCookie(app), '1', {
    path: `/${app}`,
    httpOnly: false,
    secure,
    sameSite: 'lax',
    maxAge: 300,
  });
}

/**
 * Browser sessions for the admin console / supplier portal (BFF pattern): an httpOnly
 * server session plus, with `oidc`, sign-in by authorization code + PKCE at the IdP.
 * Returns the guard for the app's protected API routes.
 */
export async function registerSessionAuth(app: FastifyInstance, ctx: AppContext, opts: SessionAuthOptions) {
  const appPath = `/${opts.app}`;
  if (opts.oidc) await registerOidcLogin(app, ctx, opts, opts.oidc);

  app.post(`${appPath}/api/auth/logout`, async (request, reply) => {
    const session = await opts.sessions.read(request, opts.app);
    await opts.sessions.destroy(request, reply, opts.app);
    if (session) {
      await recordAudit(ctx.db, {
        channel: opts.app,
        actorType: opts.userType === 'supplier' ? 'supplier' : 'user',
        actorUserId: session.userId,
        action: 'auth.logout',
        summary: t`${opts.app} 로그아웃`,
        ip: request.ip,
      });
    }
    let logoutUrl: string | null = null;
    if (opts.oidc) {
      const o = opts.oidc;
      try {
        const config = await o.discovery.getClient(o.clientId, o.clientSecret);
        if (config.serverMetadata().end_session_endpoint) {
          logoutUrl = oidc.buildEndSessionUrl(config, {
            post_logout_redirect_uri: `${o.baseUrl}${appPath}/`,
            client_id: o.clientId,
            ...(session?.idTokenHint ? { id_token_hint: session.idTokenHint } : {}),
          }).href;
        }
      } catch (err) {
        ctx.logger.warn({ err }, 'could not build end-session URL');
      }
    }
    return { ok: true, logoutUrl };
  });

  /** preHandler guard for every protected API route of the app. */
  return async function requireSession(request: FastifyRequest, reply: FastifyReply) {
    const session = await opts.sessions.read(request, opts.app);
    if (!session) return reply.code(401).send({ error: 'unauthenticated' });
    const principal = await loadPrincipal(ctx.db, session.userId);
    if (
      !principal ||
      principal.userType !== opts.userType ||
      !opts.anyOf.some((p) => principal.permissions.has(p))
    ) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    request.principal = principal;
    request.sessionId = session.id;
    setRequestLocale(principal.locale);
  };
}

async function registerOidcLogin(
  app: FastifyInstance,
  ctx: AppContext,
  opts: SessionAuthOptions,
  o: NonNullable<SessionAuthOptions['oidc']>,
) {
  const channel = opts.app;
  const actorType = opts.userType === 'supplier' ? 'supplier' : 'user';
  const appPath = `/${opts.app}`;
  const redirectUri = `${o.baseUrl}${appPath}/auth/callback`;
  const secure = o.baseUrl.startsWith('https://');
  const client = () => o.discovery.getClient(o.clientId, o.clientSecret);

  const loginFailed = (reply: FastifyReply, reason: string) =>
    reply.redirect(`${appPath}/?login_error=${encodeURIComponent(reason)}`);

  await app.register(async (scope) => {
    await scope.register(rateLimit, { max: 30, timeWindow: '1 minute' });

    scope.get<{ Querystring: { returnTo?: string; action?: string } }>(
      `${appPath}/auth/login`,
      async (request, reply) => {
        const config = await client();
        const state = oidc.randomState();
        const nonce = oidc.randomNonce();
        const verifier = oidc.randomPKCECodeVerifier();
        const challenge = await oidc.calculatePKCECodeChallenge(verifier);
        const returnTo = safeReturnTo(request.query.returnTo, appPath);
        await ctx.redis.set(
          `oidc:flow:${state}`,
          JSON.stringify({ verifier, nonce, returnTo }),
          'EX',
          FLOW_TTL_SECONDS,
        );
        // Binds the flow to this browser (login CSRF protection).
        reply.setCookie(flowCookie(opts.app), state, {
          path: appPath,
          httpOnly: true,
          secure,
          sameSite: 'lax',
          maxAge: FLOW_TTL_SECONDS,
          signed: true,
        });
        const url = oidc.buildAuthorizationUrl(config, {
          redirect_uri: redirectUri,
          scope: 'openid email profile',
          response_type: 'code',
          state,
          nonce,
          code_challenge: challenge,
          code_challenge_method: 'S256',
          // Application-initiated action: the IdP walks the user through authenticator enrollment.
          ...(request.query.action === 'setup_otp' ? { kc_action: 'CONFIGURE_TOTP' } : {}),
        });
        return reply.redirect(url.href);
      },
    );

    scope.get<{ Querystring: Record<string, string> }>(`${appPath}/auth/callback`, async (request, reply) => {
      const state = request.query.state ?? '';
      const cookie = request.cookies[flowCookie(opts.app)];
      const unsigned = cookie ? request.unsignCookie(cookie) : null;
      reply.clearCookie(flowCookie(opts.app), { path: appPath });
      if (request.query.error) return loginFailed(reply, request.query.error);
      if (!unsigned?.valid || unsigned.value !== state) return loginFailed(reply, 'state_mismatch');

      const stored = await ctx.redis.getdel(`oidc:flow:${state}`);
      if (!stored) return loginFailed(reply, 'flow_expired');
      const flow = JSON.parse(stored) as { verifier: string; nonce: string; returnTo: string };

      let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;
      try {
        const currentUrl = new URL(request.url, o.baseUrl);
        tokens = await oidc.authorizationCodeGrant(await client(), currentUrl, {
          pkceCodeVerifier: flow.verifier,
          expectedState: state,
          expectedNonce: flow.nonce,
          idTokenExpected: true,
        });
      } catch (err) {
        ctx.logger.warn({ err }, `${opts.app} OIDC code exchange failed`);
        return loginFailed(reply, 'token_exchange_failed');
      }
      const claims = tokens.claims()!;
      const resolved = await resolveUser(ctx.db, {
        sub: claims.sub,
        email: typeof claims.email === 'string' ? claims.email : undefined,
        emailVerified: typeof claims.email_verified === 'boolean' ? claims.email_verified : undefined,
      });
      const principal = resolved.ok ? await loadPrincipal(ctx.db, resolved.userId) : null;
      const permitted =
        resolved.ok &&
        principal !== null &&
        resolved.userType === opts.userType &&
        opts.anyOf.some((p) => principal.permissions.has(p));
      if (!permitted) {
        await recordAudit(ctx.db, {
          channel,
          actorType,
          actorUserId: resolved.ok ? resolved.userId : null,
          action: 'auth.login',
          outcome: 'denied',
          summary: t`${opts.app} 로그인 거부`,
          data: {
            sub: claims.sub,
            email: claims.email ?? null,
            reason: resolved.ok ? 'not_permitted' : resolved.reason,
          },
          ip: request.ip,
        });
        return loginFailed(reply, resolved.ok ? 'not_permitted' : resolved.reason);
      }
      await opts.sessions.create(reply, opts.app, resolved.userId, {
        ip: request.ip,
        userAgent: request.headers['user-agent'],
        idTokenHint: tokens.id_token,
      });
      await touchLastLogin(ctx.db, resolved.userId);
      await recordAudit(ctx.db, {
        channel,
        actorType,
        actorUserId: resolved.userId,
        action: 'auth.login',
        summary: t`${opts.app} 로그인`,
        ip: request.ip,
      });
      if (request.query.kc_action_status === 'success') {
        await recordAudit(ctx.db, {
          channel,
          actorType,
          actorUserId: resolved.userId,
          action: 'auth.mfa_enroll',
          summary: t`${opts.app} OTP 등록`,
          ip: request.ip,
        });
      }
      if (o.otpEnrolled && principal) {
        const enrolled = await o.otpEnrolled(principal.email).catch((err: unknown) => {
          ctx.logger.warn({ err }, 'could not read MFA enrollment from the IdP');
          return null;
        });
        if (enrolled === false) setMfaNotice(reply, opts.app, secure);
      }
      return reply.redirect(flow.returnTo);
    });
  });
}

function safeReturnTo(value: string | undefined, appPath: string): string {
  if (!value?.startsWith(`${appPath}/`) || value.startsWith('//') || value.includes('\\'))
    return `${appPath}/`;
  return value;
}

export function actorFrom(request: FastifyRequest, channel: 'console' | 'portal'): Actor {
  const p = request.principal!;
  return {
    userId: p.userId,
    name: p.name,
    permissions: p.permissions,
    supplierId: p.supplierId,
    audit: {
      channel,
      actorType: p.userType === 'supplier' ? 'supplier' : 'user',
      actorUserId: p.userId,
      ip: request.ip,
      requestId: String(request.id),
    },
  };
}

export function requirePerm(request: FastifyRequest, reply: FastifyReply, permission: Permission): boolean {
  if (request.principal?.permissions.has(permission)) return true;
  void reply.code(403).send({ error: 'forbidden', message: t`권한이 없습니다 (${permission})` });
  return false;
}

export function principalView(p: Principal) {
  return {
    id: p.userId,
    email: p.email,
    name: p.name,
    userType: p.userType,
    supplierId: p.supplierId,
    locale: p.locale,
    roles: p.roles,
    permissions: [...p.permissions],
  };
}
