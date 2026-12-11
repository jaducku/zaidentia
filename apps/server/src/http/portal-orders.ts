import multipart from '@fastify/multipart';
import {
  portalAsnCreateInput,
  portalPoChangeInput,
  portalPoChangeRespondInput,
  portalPoConfirmInput,
} from '@zaidentia/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../platform/context.js';
import type { Services } from '../services.js';
import { sendStoredFile } from './files.js';
import { readUpload } from './portal-onboarding.js';
import { actorFrom } from './session-auth.js';

const idParams = z.object({ id: z.uuid() });
const changeParams = z.object({ id: z.uuid(), changeId: z.uuid() });

/**
 * Portal endpoints for purchase orders and shipping notices (ADR-0014). Every query is scoped
 * to the caller's own supplier; drafts and orders in approval are invisible.
 */
export async function registerPortalOrders(
  api: FastifyInstance,
  ctx: AppContext,
  services: Services,
  requireSession: preHandlerHookHandler,
) {
  const maxBytes = ctx.config.FILE_MAX_MB * 1024 * 1024;
  await api.register(multipart, { limits: { fileSize: maxBytes, files: 1 } });
  api.addHook('preHandler', requireSession);
  const orders = services.orders;

  api.get('/po', async (request) => ({ items: await orders.portalList(actorFrom(request, 'portal')) }));
  api.get('/po/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return orders.portalGet(id, actorFrom(request, 'portal'));
  });
  api.post('/po/:id/confirm', async (request) => {
    const { id } = idParams.parse(request.params);
    return orders.portalConfirm(id, portalPoConfirmInput.parse(request.body), actorFrom(request, 'portal'));
  });
  api.post('/po/:id/changes', async (request) => {
    const { id } = idParams.parse(request.params);
    return orders.portalProposeChange(
      id,
      portalPoChangeInput.parse(request.body),
      actorFrom(request, 'portal'),
    );
  });
  api.post('/po/:id/changes/:changeId/respond', async (request) => {
    const { id, changeId } = changeParams.parse(request.params);
    return orders.portalRespond(
      id,
      changeId,
      portalPoChangeRespondInput.parse(request.body),
      actorFrom(request, 'portal'),
    );
  });
  api.post('/po/:id/changes/:changeId/withdraw', async (request) => {
    const { id, changeId } = changeParams.parse(request.params);
    return orders.portalWithdraw(id, changeId, actorFrom(request, 'portal'));
  });
  api.post('/po/:id/asn', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    return reply
      .code(201)
      .send(
        await orders.portalCreateAsn(
          id,
          portalAsnCreateInput.parse(request.body),
          actorFrom(request, 'portal'),
        ),
      );
  });

  api.get('/asn', async (request) => ({ items: await orders.portalAsnList(actorFrom(request, 'portal')) }));
  api.post('/asn/:id/cancel', async (request) => {
    const { id } = idParams.parse(request.params);
    return orders.portalCancelAsn(id, actorFrom(request, 'portal'));
  });
  api.post('/asn/:id/packing', { bodyLimit: maxBytes + 64 * 1024 }, async (request) => {
    const { id } = idParams.parse(request.params);
    const upload = await readUpload(request, maxBytes);
    return orders.portalUploadPacking(id, upload, actorFrom(request, 'portal'));
  });
  api.get('/asn/:id/packing', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const { file, data } = await orders.openPackingFile(id, actorFrom(request, 'portal'));
    return sendStoredFile(reply, file, data);
  });
}
