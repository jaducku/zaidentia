import { randomUUID } from 'node:crypto';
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
import { rejectionCode } from '../auth/token-rejection.js';
import type { createMcpServerFactory } from '../mcp/server.js';
import {
  captureResponse,
  describeRequest,
  McpTrafficRecorder,
  outcomeOf,
  preHandlerCode,
} from '../mcp/traffic.js';
import type { AppContext } from '../platform/context.js';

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

  const handler = createMcpHandler(
    (reqCtx) => opts.factory.build(reqCtx.authInfo as McpAuthInfo | undefined),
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

  // Requests answered before the handler runs (rate limit, unparsable or oversized body) are
  // recorded here; the handler records everything else and marks the request as recorded.
  const recorded = new WeakSet<object>();

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: 4 * 1024 * 1024,
    onResponse: async (request, reply) => {
      if (recorded.has(request.raw)) return;
      const presented = /^bearer\s+(\S+)/i.exec(request.headers.authorization ?? '')?.[1];
      traffic.record({
        occurredAt: new Date(Date.now() - Math.round(reply.elapsedTime)),
        method:
          request.body === undefined
            ? `http:${request.method}`
            : describeRequest(request.method, request.body).method,
        target: null,
        clientName: null,
        clientVersion: null,
        userId: null,
        clientId: null,
        status: 'http_error',
        authMethod: presented ? (isPatToken(presented) ? 'pat' : 'oauth') : null,
        httpStatus: reply.statusCode,
        errorCode: preHandlerCode(reply.statusCode),
        errorMessage: null,
        durationMs: Math.round(reply.elapsedTime),
        requestBytes: Number(request.headers['content-length'] ?? 0) || 0,
        responseBytes: 0,
        requestId: randomUUID(),
        ip: request.ip,
        userAgent: request.headers['user-agent'],
      });
    },
    handler: async (request, reply) => {
      recorded.add(request.raw);
      const occurredAt = new Date();
      const started = performance.now();
      // Our own id, not a client-supplied `x-request-id`: it links this request's tool call and
      // audit events, so it must be unique and not chosen by the caller (ADR-0029).
      const requestId = randomUUID();
      reply.header('x-request-id', requestId);
      const described = describeRequest(request.method, request.body);
      const base = {
        ...described,
        occurredAt,
        requestBytes: bytesOf(request.body),
        requestId,
        ip: request.ip,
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
        const hadToken = Boolean(request.headers.authorization);
        const code = rejectionCode(err, hadToken);
        if (code === 'auth_server_error')
          ctx.logger.error({ err, requestId }, 'mcp token verification failed');
        traffic.record({
          ...base,
          userId: null,
          // A PAT's public prefix tells an operator which token keeps failing.
          clientId: presented && attemptedMethod === 'pat' ? `pat:${presented.slice(0, 15)}` : null,
          // A failure of our own (database, bug) is a server error, not a refused token.
          status: res.status >= 500 ? 'http_error' : 'unauthorized',
          authMethod: attemptedMethod,
          httpStatus: res.status,
          // A request without a token is how clients discover the authorization server.
          errorCode: code,
          errorMessage: hadToken ? (err as Error).message?.slice(0, 300) || null : null,
          durationMs: Math.round(performance.now() - started),
          responseBytes: 0,
        });
        return sendWebResponse(reply, res);
      }
      auth = { ...auth, extra: { ...auth.extra, requestId, ip: request.ip } };
      reply.hijack();
      reply.raw.setHeader('x-request-id', requestId);
      const raw = request.raw as typeof request.raw & { auth?: McpAuthInfo };
      raw.auth = auth;
      const capture = captureResponse(reply.raw);
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        const httpStatus = reply.raw.statusCode;
        const contentType = reply.raw.getHeader('content-type');
        const outcome = outcomeOf(
          httpStatus,
          typeof contentType === 'string' ? contentType : undefined,
          capture.body(),
          described.method,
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
      reply.raw.once('finish', finish);
      reply.raw.once('close', finish);
      await nodeHandler(raw, reply.raw, request.body);
    },
  });

  app.addHook('onClose', async () => {
    await traffic.flush();
    await handler.close();
  });
}
