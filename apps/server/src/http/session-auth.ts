import rateLimit from '@fastify/rate-limit';
import type { Permission } from '@zaidentia/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as oidc from 'openid-client';
import { resolveUser, touchLastLogin } from '../auth/identity.js';
import type { OidcDiscovery } from '../auth/oidc.js';
import { loadPrincipal, type Principal } from '../auth/principal.js';
import type { SessionApp, SessionStore } from '../auth/sessions.js';
import type { Actor } from '../modules/actor.js';
import { recordAudit } from '../platform/audit.js';
import type { AppContext } from '../platform/context.js';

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
  discovery: OidcDiscovery;
  clientId: string;
  clientSecret: string | undefined;
  /** Public origin serving this app, e.g. https://console.example.com */
  baseUrl: string;
}

const FLOW_TTL_SECONDS = 600;
const flowCookie = (app: SessionApp) => `zsrm_${app}_flow`;

/**
 * Browser login for the admin console / supplier portal (BFF pattern): OIDC
 * authorization code + PKCE against the IdP, then an httpOnly server session.
 * Passwords and MFA live entirely at the IdP.
 */
export async function registerSessionAuth(app: FastifyInstance, ctx: AppContext, opts: SessionAuthOptions) {
  const channel = opts.app;
  const actorType = opts.userType === 'supplier' ? 'supplier' : 'user';
  const appPath = `/${opts.app}`;
  const redirectUri = `${opts.baseUrl}${appPath}/auth/callback`;
  const secure = opts.baseUrl.startsWith('https://');
  const client = () => opts.discovery.getClient(opts.clientId, opts.clientSecret);

  const loginFailed = (reply: FastifyReply, reason: string) =>
    reply.redirect(`${appPath}/?login_error=${encodeURIComponent(reason)}`);

  await app.register(async (scope) => {
    await scope.register(rateLimit, { max: 30, timeWindow: '1 minute' });

    scope.get<{ Querystring: { returnTo?: string } }>(`${appPath}/auth/login`, async (request, reply) => {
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
      });
      return reply.redirect(url.href);
    });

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
        const currentUrl = new URL(request.url, opts.baseUrl);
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
          summary: `${opts.app} 로그인 거부`,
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
        summary: `${opts.app} 로그인`,
        ip: request.ip,
      });
      return reply.redirect(flow.returnTo);
    });
  });

  app.post(`${appPath}/api/auth/logout`, async (request, reply) => {
    const session = await opts.sessions.read(request, opts.app);
    await opts.sessions.destroy(request, reply, opts.app);
    let logoutUrl: string | null = null;
    try {
      const config = await client();
      if (config.serverMetadata().end_session_endpoint) {
        logoutUrl = oidc.buildEndSessionUrl(config, {
          post_logout_redirect_uri: `${opts.baseUrl}${appPath}/`,
          client_id: opts.clientId,
          ...(session?.idTokenHint ? { id_token_hint: session.idTokenHint } : {}),
        }).href;
      }
    } catch (err) {
      ctx.logger.warn({ err }, 'could not build end-session URL');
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
  };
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
  void reply.code(403).send({ error: 'forbidden', message: `권한이 없습니다 (${permission})` });
  return false;
}

export function principalView(p: Principal) {
  return {
    id: p.userId,
    email: p.email,
    name: p.name,
    userType: p.userType,
    supplierId: p.supplierId,
    roles: p.roles,
    permissions: [...p.permissions],
  };
}
