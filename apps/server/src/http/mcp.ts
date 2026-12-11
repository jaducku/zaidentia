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
import type { createMcpServerFactory } from '../mcp/server.js';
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
  opts: { verifier: OAuthTokenVerifier; factory: ReturnType<typeof createMcpServerFactory> },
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

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: 4 * 1024 * 1024,
    handler: async (request, reply) => {
      let auth: McpAuthInfo;
      try {
        auth = (await verifyBearerToken(request.headers.authorization, {
          verifier: opts.verifier,
          resourceMetadataUrl,
          expectedResource: resourceUrl,
        })) as McpAuthInfo;
      } catch (err) {
        return sendWebResponse(reply, bearerAuthChallengeResponse(err, { resourceMetadataUrl }));
      }
      reply.hijack();
      const raw = request.raw as typeof request.raw & { auth?: McpAuthInfo };
      raw.auth = auth;
      await nodeHandler(raw, reply.raw, request.body);
    },
  });

  app.addHook('onClose', async () => {
    await handler.close();
  });
}
