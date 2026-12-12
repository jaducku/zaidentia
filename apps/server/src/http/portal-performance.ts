import multipart from '@fastify/multipart';
import {
  portalCarCompletionInput,
  portalCarPlanInput,
  portalKpiInput,
  portalObjectionInput,
} from '@zaidentia/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../platform/context.js';
import type { Services } from '../services.js';
import { sendStoredFile } from './files.js';
import { readUpload } from './portal-onboarding.js';
import { actorFrom } from './session-auth.js';

const idParams = z.object({ id: z.uuid() });
const fileParams = z.object({ id: z.uuid(), fileId: z.uuid() });

/**
 * Portal endpoints for evaluation results and corrective action requests (ADR-0013). Every
 * query is scoped to the caller's own supplier; unpublished results and draft CARs are invisible.
 */
export async function registerPortalPerformance(
  api: FastifyInstance,
  ctx: AppContext,
  services: Services,
  requireSession: preHandlerHookHandler,
) {
  const maxBytes = ctx.config.FILE_MAX_MB * 1024 * 1024;
  await api.register(multipart, { limits: { fileSize: maxBytes, files: 1 } });
  api.addHook('preHandler', requireSession);

  // Own delivery and quality KPIs (ADR-0017).
  api.get('/kpi', async (request) => {
    const q = request.query as { months?: string };
    const { months } = portalKpiInput.parse({ months: q.months ? Number(q.months) : undefined });
    return services.analytics.portalKpi(months, actorFrom(request, 'portal'));
  });

  api.get('/evaluations', async (request) => ({
    items: await services.evaluations.portalList(actorFrom(request, 'portal')),
  }));
  api.get('/evaluations/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.evaluations.portalGet(id, actorFrom(request, 'portal'));
  });
  api.post('/evaluations/:id/acknowledge', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.evaluations.portalAcknowledge(id, actorFrom(request, 'portal'));
  });
  api.post('/evaluations/:id/objections', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.evaluations.portalObject(
      id,
      portalObjectionInput.parse(request.body),
      actorFrom(request, 'portal'),
    );
  });

  api.get('/car', async (request) => ({
    items: await services.cars.portalList(actorFrom(request, 'portal')),
  }));
  api.get('/car/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.cars.portalGet(id, actorFrom(request, 'portal'));
  });
  api.post('/car/:id/files', { bodyLimit: maxBytes + 64 * 1024 }, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const upload = await readUpload(request, maxBytes);
    return reply.code(201).send(await services.cars.portalUpload(id, upload, actorFrom(request, 'portal')));
  });
  // Removes an uploaded file that has not been sent with a response yet (by attachment id).
  api.delete('/car/:id/attachments/:attachmentId', async (request) => {
    const { id, attachmentId } = z.object({ id: z.uuid(), attachmentId: z.uuid() }).parse(request.params);
    return services.cars.portalRemoveUpload(id, attachmentId, actorFrom(request, 'portal'));
  });
  api.get('/car/:id/files/:fileId', async (request, reply) => {
    const { id, fileId } = fileParams.parse(request.params);
    const { file, data } = await services.cars.openFile(id, fileId, actorFrom(request, 'portal'));
    return sendStoredFile(reply, file, data);
  });
  api.post('/car/:id/plan', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.cars.portalSubmitPlan(
      id,
      portalCarPlanInput.parse(request.body),
      actorFrom(request, 'portal'),
    );
  });
  api.post('/car/:id/completion', async (request) => {
    const { id } = idParams.parse(request.params);
    return services.cars.portalSubmitCompletion(
      id,
      portalCarCompletionInput.parse(request.body),
      actorFrom(request, 'portal'),
    );
  });
}
