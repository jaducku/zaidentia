import { join } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { t, tr } from '@zaidentia/shared/i18n';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { createAccessTokenVerifier } from '../auth/access-token.js';
import { OidcDiscovery } from '../auth/oidc.js';
import { createPatVerifier, PatService } from '../auth/pat.js';
import { PortalAuthService } from '../auth/portal-auth.js';
import { SessionStore } from '../auth/sessions.js';
import type { ServerRole } from '../config.js';
import { createIdpAdmin } from '../idp/idp-admin.js';
import { loggerOptions } from '../logger.js';
import { createMcpServerFactory } from '../mcp/server.js';
import { loadViews } from '../mcp/views.js';
import type { AppContext } from '../platform/context.js';
import { DomainError, HTTP_STATUS } from '../platform/errors.js';
import { enterRequestLocale, localeOr } from '../platform/i18n.js';
import { createServices, serviceOptionsFrom } from '../services.js';
import { registerConsoleApi } from './console-api.js';
import { registerSignedFiles } from './files.js';
import { registerHealth } from './health.js';
import { registerMcpEndpoint } from './mcp.js';
import { registerPortalApi } from './portal-api.js';
import { registerSpa } from './spa.js';

const has = (role: ServerRole, part: 'mcp' | 'portal' | 'console') => role === 'all' || role === part;

export async function buildApp(ctx: AppContext, opts: { version: string }): Promise<FastifyInstance> {
  const { config } = ctx;
  const app = Fastify({
    logger: loggerOptions(config.LOG_LEVEL, !config.isProduction && process.stdout.isTTY),
    trustProxy: config.TRUST_PROXY,
    genReqId: (req) => (req.headers['x-request-id'] as string | undefined) ?? crypto.randomUUID(),
    requestIdHeader: false,
    bodyLimit: 1024 * 1024,
    disableRequestLogging: false,
  });

  // Language of the request (ADR-0027): the signed-in user's preference (set by the session
  // guard), else the `zsrm_locale` cookie or Accept-Language, else DEFAULT_LOCALE.
  app.addHook('onRequest', async (request) => {
    const cookieLocale = /(?:^|;\s*)zsrm_locale=([a-zA-Z-]+)/.exec(request.headers.cookie ?? '')?.[1];
    enterRequestLocale(localeOr(cookieLocale ?? request.headers['accept-language']));
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'validation',
        message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${tr(i.message)}`).join('; '),
        issues: err.issues.map((i) => ({ ...i, message: tr(i.message) })),
      });
    }
    if (err instanceof DomainError) {
      return reply
        .code(HTTP_STATUS[err.code])
        .send({ error: err.code.toLowerCase(), message: err.message, details: err.details });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) request.log.error({ err }, 'request failed');
    return reply.code(status).send({
      error: status >= 500 ? 'internal_error' : 'bad_request',
      message: status >= 500 ? t`서버 오류가 발생했습니다.` : (err as Error).message,
    });
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'", config.OIDC_ISSUER],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(cookie, { secret: ctx.keys.cookie.toString('base64url') });
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: '1 minute',
    redis: ctx.redis,
    nameSpace: 'zsrm:rl:',
    skipOnError: true,
  });

  registerHealth(app, ctx);

  const discovery = new OidcDiscovery(config);
  const services = createServices(ctx.db, serviceOptionsFrom(ctx));
  const sessions = new SessionStore(
    ctx.db,
    config.SESSION_TTL_HOURS,
    config.consoleUrl.startsWith('https://'),
  );
  const portalAuth = new PortalAuthService(ctx.db, {
    totpKey: ctx.keys.totp,
    mfaRequired: config.PORTAL_MFA_REQUIRED,
    lockoutThreshold: config.PORTAL_LOCKOUT_THRESHOLD,
    lockoutMinutes: config.PORTAL_LOCKOUT_MINUTES,
    totpIssuer: config.PORTAL_TOTP_ISSUER,
  });
  let invalidateMcp: (() => void) | undefined;
  // Shared by the MCP endpoint and the console so a policy change applies at once (ADR-0021).
  const pats = new PatService(ctx.db);

  if (has(config.SRM_ROLE, 'mcp')) {
    const factory = createMcpServerFactory({
      db: ctx.db,
      services,
      views: loadViews(config.STATIC_ROOT ? join(config.STATIC_ROOT, 'mcp-ui') : undefined),
      logger: ctx.logger,
      version: opts.version,
    });
    invalidateMcp = factory.invalidate;
    const verifier = createAccessTokenVerifier({
      db: ctx.db,
      discovery,
      issuer: config.OIDC_ISSUER,
      audience: config.mcpTokenAudience,
      resourceUrl: config.mcpResourceUrl,
      algorithms: config.OIDC_ALLOWED_ALGS,
      requiredScope: config.MCP_REQUIRED_SCOPE,
    });
    const pat = createPatVerifier({ db: ctx.db, service: pats, resourceUrl: config.mcpResourceUrl });
    await registerMcpEndpoint(app, ctx, { verifier, pat, factory });
    await registerSignedFiles(app, ctx, services);
  }

  if (has(config.SRM_ROLE, 'console')) {
    const idpAdmin = createIdpAdmin(config, discovery, ctx.logger);
    await registerConsoleApi(app, ctx, {
      version: opts.version,
      sessions,
      discovery,
      idpAdmin,
      portalAuth,
      pats,
      ...(invalidateMcp ? { invalidateMcp } : {}),
    });
    await registerSpa(app, config.STATIC_ROOT, 'console');
  }

  if (has(config.SRM_ROLE, 'portal')) {
    await registerPortalApi(app, ctx, { sessions, portalAuth, services });
    await registerSpa(app, config.STATIC_ROOT, 'portal');
  }

  const home = config.SRM_ROLE === 'console' ? '/console/' : config.SRM_ROLE === 'portal' ? '/portal/' : null;
  app.get('/', async (_request, reply) =>
    home
      ? reply.redirect(home)
      : reply.send({
          service: 'Zaidentia SRM',
          version: opts.version,
          mcp: config.mcpResourceUrl,
          ...(config.SRM_ROLE === 'all' ? { console: '/console/', portal: '/portal/' } : {}),
        }),
  );

  return app;
}
