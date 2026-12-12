import multipart from '@fastify/multipart';
import { portalEsgSaveInput } from '@zaidentia/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../platform/context.js';
import type { Services } from '../services.js';
import { sendStoredFile } from './files.js';
import { readUpload } from './portal-onboarding.js';
import { actorFrom } from './session-auth.js';

const idParams = z.object({ id: z.uuid() });
const fileParams = z.object({ id: z.uuid(), fileId: z.uuid() });
const questionParams = z.object({ id: z.uuid(), key: z.string().regex(/^[A-Za-z0-9_-]{1,30}$/) });

/**
 * Portal endpoints for ESG self-assessments (ADR-0016). Scoped to the caller's supplier; draft
 * and cancelled campaigns are invisible.
 */
export async function registerPortalEsg(
  api: FastifyInstance,
  ctx: AppContext,
  services: Services,
  requireSession: preHandlerHookHandler,
) {
  const maxBytes = ctx.config.FILE_MAX_MB * 1024 * 1024;
  await api.register(multipart, { limits: { fileSize: maxBytes, files: 1 } });
  api.addHook('preHandler', requireSession);

  api.get('/esg', async (request) => ({
    items: await services.esg.portalList(actorFrom(request, 'portal')),
  }));
  api.get('/esg/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.esg.portalGet(id, actorFrom(request, 'portal'));
  });
  api.put('/esg/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.esg.portalSave(id, portalEsgSaveInput.parse(request.body), actorFrom(request, 'portal'));
  });
  api.post('/esg/:id/questions/:key/files', { bodyLimit: maxBytes + 64 * 1024 }, async (request, reply) => {
    const { id, key } = questionParams.parse(request.params);
    const upload = await readUpload(request, maxBytes);
    return reply
      .code(201)
      .send(await services.esg.portalUpload(id, key, upload, actorFrom(request, 'portal')));
  });
  api.delete('/esg/:id/files/:fileId', async (request) => {
    const { id, fileId } = fileParams.parse(request.params);
    return services.esg.portalRemoveFile(id, fileId, actorFrom(request, 'portal'));
  });
  api.get('/esg/:id/files/:fileId', async (request, reply) => {
    const { id, fileId } = fileParams.parse(request.params);
    const { file, data } = await services.esg.portalOpen(id, fileId, actorFrom(request, 'portal'));
    return sendStoredFile(reply, file, data);
  });
  api.post('/esg/:id/submit', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.esg.portalSubmit(id, actorFrom(request, 'portal'));
  });
}
