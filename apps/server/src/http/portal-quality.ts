import multipart from '@fastify/multipart';
import { portalNcrAckInput, portalPpapElementInput, portalPpapSubmitInput } from '@zaidentia/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../platform/context.js';
import type { Services } from '../services.js';
import { sendStoredFile } from './files.js';
import { readUpload } from './portal-onboarding.js';
import { actorFrom } from './session-auth.js';

const idParams = z.object({ id: z.uuid() });
const fileParams = z.object({ id: z.uuid(), fileId: z.uuid() });
const elementParams = z.object({ id: z.uuid(), element: z.coerce.number().int().min(1).max(18) });

/**
 * Portal endpoints for nonconformance reports and PPAP submissions (ADR-0015). Scoped to the
 * caller's supplier; open NCRs and draft PPAPs are invisible until the buyer sends them.
 */
export async function registerPortalQuality(
  api: FastifyInstance,
  ctx: AppContext,
  services: Services,
  requireSession: preHandlerHookHandler,
) {
  const maxBytes = ctx.config.FILE_MAX_MB * 1024 * 1024;
  await api.register(multipart, { limits: { fileSize: maxBytes, files: 1 } });
  api.addHook('preHandler', requireSession);

  api.get('/ncr', async (request) => ({
    items: await services.quality.portalNcrList(actorFrom(request, 'portal')),
  }));
  api.get('/ncr/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.quality.portalNcrGet(id, actorFrom(request, 'portal'));
  });
  api.post('/ncr/:id/acknowledge', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.quality.portalNcrAck(
      id,
      portalNcrAckInput.parse(request.body),
      actorFrom(request, 'portal'),
    );
  });
  api.get('/ncr/:id/files/:fileId', async (request, reply) => {
    const { id, fileId } = fileParams.parse(request.params);
    const { file, data } = await services.quality.portalNcrOpen(id, fileId, actorFrom(request, 'portal'));
    return sendStoredFile(reply, file, data);
  });

  api.get('/ppap', async (request) => ({
    items: await services.quality.portalPpapList(actorFrom(request, 'portal')),
  }));
  api.get('/ppap/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.quality.portalPpapGet(id, actorFrom(request, 'portal'));
  });
  api.post(
    '/ppap/:id/elements/:element/files',
    { bodyLimit: maxBytes + 64 * 1024 },
    async (request, reply) => {
      const { id, element } = elementParams.parse(request.params);
      const upload = await readUpload(request, maxBytes);
      return reply
        .code(201)
        .send(await services.quality.portalPpapUpload(id, element, upload, actorFrom(request, 'portal')));
    },
  );
  api.put('/ppap/:id/elements/:element', async (request) => {
    const { id, element } = elementParams.parse(request.params);
    const { note } = portalPpapElementInput.parse(request.body);
    return services.quality.portalPpapNote(id, element, note, actorFrom(request, 'portal'));
  });
  api.delete('/ppap/:id/files/:fileId', async (request) => {
    const { id, fileId } = fileParams.parse(request.params);
    return services.quality.portalPpapRemoveFile(id, fileId, actorFrom(request, 'portal'));
  });
  api.get('/ppap/:id/files/:fileId', async (request, reply) => {
    const { id, fileId } = fileParams.parse(request.params);
    const { file, data } = await services.quality.portalPpapOpen(id, fileId, actorFrom(request, 'portal'));
    return sendStoredFile(reply, file, data);
  });
  api.post('/ppap/:id/submit', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.quality.portalPpapSubmit(
      id,
      portalPpapSubmitInput.parse(request.body ?? {}),
      actorFrom(request, 'portal'),
    );
  });
}
