import { supplierSelfProfileInput } from '@zaidentia/shared';
import type { FastifyInstance } from 'fastify';
import type { OidcDiscovery } from '../auth/oidc.js';
import type { SessionStore } from '../auth/sessions.js';
import type { AppContext } from '../platform/context.js';
import type { Services } from '../services.js';
import { actorFrom, principalView, registerSessionAuth } from './session-auth.js';

/** Supplier portal API. Every query is scoped to the caller's own supplier. */
export async function registerPortalApi(
  app: FastifyInstance,
  ctx: AppContext,
  deps: { sessions: SessionStore; discovery: OidcDiscovery; services: Services },
) {
  const requireSession = await registerSessionAuth(app, ctx, {
    app: 'portal',
    userType: 'supplier',
    anyOf: ['portal:access'],
    sessions: deps.sessions,
    discovery: deps.discovery,
    clientId: ctx.config.PORTAL_OIDC_CLIENT_ID,
    clientSecret: ctx.config.PORTAL_OIDC_CLIENT_SECRET,
    baseUrl: ctx.config.portalUrl,
  });

  await app.register(
    async (api) => {
      api.addHook('preHandler', requireSession);

      api.get('/me', async (request) => principalView(request.principal!));

      api.get('/company', async (request, reply) => {
        const supplierId = request.principal!.supplierId;
        if (!supplierId) return reply.code(403).send({ error: 'no_supplier' });
        return deps.services.suppliers.get(supplierId);
      });

      api.patch('/company', async (request) => {
        const input = supplierSelfProfileInput.parse(request.body);
        return deps.services.suppliers.updateOwnProfile(input, actorFrom(request, 'portal'));
      });
    },
    { prefix: '/portal/api' },
  );
}
