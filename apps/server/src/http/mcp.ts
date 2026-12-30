import { AsyncLocalStorage } from 'node:async_hooks';
import { toNodeHandler } from '@modelcontextprotocol/node';
import {
  bearerAuthChallengeResponse,
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  type OAuthTokenVerifier,
  verifyBearerToken,
} from '@modelcontextprotocol/server';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { McpAuthInfo } from '../auth/access-token.js';
import { isPatToken } from '../auth/pat.js';
import { type McpProfile, ProfileError, parseProfile } from '../mcp/profile.js';
import type { createMcpServerFactory } from '../mcp/server.js';
import { captureResponse, describeRequest, McpTrafficRecorder, outcomeOf } from '../mcp/traffic.js';
import type { AppContext } from '../platform/context.js';
import { runWithLocale } from '../platform/i18n.js';

async function sendWebResponse(reply: FastifyReply, res: Response) {
  reply.code(res.status);
  res.headers.forEach((value, key) => {
    reply.header(key, value);
  });
  return reply.send(await res.text());
}

export async function registerMcpEndpoint(
  app: FastifyInstance,
  ctx: AppContext,
  opts: {
    verifier: OAuthTokenVerifier;
    /** Personal access token verifier (ADR-0021); without it only OAuth tokens are accepted. */
    pat?: { verifyPat(token: string, ip?: string): Promise<McpAuthInfo> };
    factory: ReturnType<typeof createMcpServerFactory>;
    recorder?: McpTrafficRecorder;
  },
): Promise<void> {
  const resourceUrl = new URL(ctx.config.mcpResourceUrl);
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(resourceUrl);
  const metadata = {
    resource: ctx.config.mcpResourceUrl,
    authorization_servers: [ctx.config.OIDC_ISSUER],
    scopes_supported: ctx.config.MCP_ADVERTISED_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'Zaidentia SRM',
  };

  // RFC 9728 Protected Resource Metadata (path-inserted and root forms).
  app.get('/.well-known/oauth-protected-resource/mcp', async () => metadata);
  app.get('/.well-known/oauth-protected-resource', async () => metadata);

  // The profile comes from the URL each request carries (ADR-0032), since the endpoint is
  // stateless. The route reads it once and the factory gets that reading: read a second time
  // from the URL the SDK rebuilds, it could come out differently, and wider.
  const requestProfile = new AsyncLocalStorage<McpProfile>();
  const handler = createMcpHandler(
    (reqCtx) => {
      const profile = requestProfile.getStore();
      if (!profile) throw new Error('MCP request without a connection profile');
      return opts.factory.build(reqCtx.authInfo as McpAuthInfo | undefined, profile);
    },
    {
      legacy: 'stateless',
      onerror: (err) => ctx.logger.warn({ err: err.message }, 'mcp handler error'),
      logger: {
        debug: (...args: unknown[]) => ctx.logger.debug({ args }, 'mcp sdk'),
        warn: (...args: unknown[]) => ctx.logger.warn({ args }, 'mcp sdk'),
      },
    },
  );
  const nodeHandler = toNodeHandler(handler);
  const traffic = opts.recorder ?? new McpTrafficRecorder(ctx.db, ctx.logger);
  const bytesOf = (body: unknown) => {
    if (body === undefined || body === null) return 0;
    try {
      return Buffer.byteLength(typeof body === 'string' ? body : JSON.stringify(body));
    } catch {
      return 0;
    }
  };

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: 4 * 1024 * 1024,
    handler: async (request, reply) => {
      const started = performance.now();
      const described = describeRequest(request.method, request.body);
      const base = {
        ...described,
        requestBytes: bytesOf(request.body),
        userAgent: request.headers['user-agent'],
      };
      const pat = opts.pat;
      const verifier: OAuthTokenVerifier = pat
        ? {
            verifyAccessToken: (token) =>
              isPatToken(token) ? pat.verifyPat(token, request.ip) : opts.verifier.verifyAccessToken(token),
          }
        : opts.verifier;
      const presented = /^bearer\s+(\S+)/i.exec(request.headers.authorization ?? '')?.[1];
      const attemptedMethod = presented ? (isPatToken(presented) ? 'pat' : 'oauth') : null;
      let auth: McpAuthInfo;
      try {
        auth = (await verifyBearerToken(request.headers.authorization, {
          verifier,
          resourceMetadataUrl,
          expectedResource: resourceUrl,
        })) as McpAuthInfo;
      } catch (err) {
        const res = bearerAuthChallengeResponse(err, { resourceMetadataUrl });
        traffic.record({
          ...base,
          userId: null,
          clientId: null,
          status: 'unauthorized',
          authMethod: attemptedMethod,
          httpStatus: res.status,
          // A request without a token is how clients discover the authorization server.
          errorCode: request.headers.authorization
            ? ((err as { code?: string }).code ?? 'invalid_token')
            : 'no_token',
          errorMessage: request.headers.authorization ? (err as Error).message?.slice(0, 300) || null : null,
          durationMs: Math.round(performance.now() - started),
          responseBytes: 0,
        });
        return sendWebResponse(reply, res);
      }
      const query = new URL(request.url, resourceUrl).searchParams;
      let profile: McpProfile;
      try {
        profile = parseProfile(query);
      } catch (refused) {
        if (!(refused instanceof ProfileError)) throw refused;
        // A mistyped option: say so, in the account's language, instead of listing something else.
        const locale = await opts.factory.localeOf(auth);
        const message = runWithLocale(locale, () => {
          try {
            parseProfile(query);
            return refused.message;
          } catch (err) {
            return err instanceof ProfileError ? err.message : refused.message;
          }
        });
        const body = { jsonrpc: '2.0', error: { code: -32602, message }, id: null };
        traffic.record({
          ...base,
          userId: auth.extra?.userId ?? null,
          clientId: auth.clientId || null,
          status: 'http_error',
          authMethod: auth.extra?.authMethod ?? 'oauth',
          httpStatus: 400,
          errorCode: 'invalid_profile',
          errorMessage: message.slice(0, 300),
          durationMs: Math.round(performance.now() - started),
          responseBytes: bytesOf(body),
        });
        return reply.code(400).send(body);
      }
      reply.hijack();
      const raw = request.raw as typeof request.raw & { auth?: McpAuthInfo };
      raw.auth = auth;
      const capture = captureResponse(reply.raw);
      let recorded = false;
      const done = () => {
        if (recorded) return;
        recorded = true;
        const httpStatus = reply.raw.statusCode;
        const contentType = reply.raw.getHeader('content-type');
        const outcome = outcomeOf(
          httpStatus,
          typeof contentType === 'string' ? contentType : undefined,
          capture.body(),
        );
        traffic.record({
          ...base,
          userId: auth.extra?.userId ?? null,
          clientId: auth.clientId || null,
          authMethod: auth.extra?.authMethod ?? 'oauth',
          ...outcome,
          httpStatus,
          durationMs: Math.round(performance.now() - started),
          responseBytes: capture.bytes(),
        });
      };
      reply.raw.once('finish', done);
      reply.raw.once('close', done);
      await requestProfile.run(profile, () => nodeHandler(raw, reply.raw, request.body));
    },
  });

  app.addHook('onClose', async () => {
    await traffic.flush();
    await handler.close();
  });
}
