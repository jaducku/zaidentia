import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { itemCategories } from '@zaidentia/db';
import { applicationUpdateInput, documentMetaInput, portalRegisterInput } from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { asc } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../platform/context.js';
import { DomainError } from '../platform/errors.js';
import type { Services } from '../services.js';
import { sendStoredFile } from './files.js';
import { actorFrom } from './session-auth.js';

const tokenQuery = z.object({ token: z.string().min(20).max(200) });

/** Public self-registration endpoints reached from the invitation link. Strictly rate-limited. */
export async function registerPortalRegistration(app: FastifyInstance, ctx: AppContext, services: Services) {
  await app.register(
    async (scope) => {
      await scope.register(rateLimit, {
        max: 20,
        timeWindow: '1 minute',
        redis: ctx.redis,
        nameSpace: 'zsrm:rl:portal-register:',
        skipOnError: true,
      });
      scope.get('/invitation', async (request) => {
        const { token } = tokenQuery.parse(request.query);
        return services.onboarding.inspectInvitation(token);
      });
      scope.post('/register', async (request, reply) => {
        const input = portalRegisterInput.parse(request.body);
        const result = await services.onboarding.register(input, {
          ip: request.ip,
          requestId: String(request.id),
        });
        return reply.code(201).send({ loginId: result.loginId });
      });
    },
    { prefix: '/portal/api/onboarding' },
  );
}

export async function readUpload(request: FastifyRequest, maxBytes: number) {
  const part = await request.file({
    limits: { fileSize: maxBytes, files: 1, fields: 20, fieldSize: 10_000 },
  });
  if (!part) throw new DomainError('VALIDATION', t`파일이 없습니다`);
  const data = await part.toBuffer();
  if (part.file.truncated) {
    throw new DomainError('VALIDATION', t`파일이 너무 큽니다 (최대 ${Math.floor(maxBytes / 1024 / 1024)}MB)`);
  }
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(part.fields)) {
    const f = Array.isArray(v) ? v[0] : v;
    if (f && f.type === 'field' && typeof f.value === 'string' && f.value !== '') fields[k] = f.value;
  }
  return { data, name: part.filename, fields };
}

/** Authenticated portal endpoints for the application and documents (own company only). */
export async function registerPortalOnboarding(
  api: FastifyInstance,
  ctx: AppContext,
  services: Services,
  requireSession: preHandlerHookHandler,
) {
  const maxBytes = ctx.config.FILE_MAX_MB * 1024 * 1024;
  await api.register(multipart, { limits: { fileSize: maxBytes, files: 1 } });
  api.addHook('preHandler', requireSession);

  api.get('/reference/categories', async () =>
    ctx.db
      .select({
        id: itemCategories.id,
        code: itemCategories.code,
        name: itemCategories.name,
        parentId: itemCategories.parentId,
      })
      .from(itemCategories)
      .orderBy(asc(itemCategories.code)),
  );

  api.get('/application', async (request) => ({
    application: await services.onboarding.myApplication(actorFrom(request, 'portal')),
  }));
  api.patch('/application', async (request) =>
    services.onboarding.updateMyApplication(
      applicationUpdateInput.parse(request.body),
      actorFrom(request, 'portal'),
    ),
  );
  api.post('/application/submit', async (request) =>
    services.onboarding.submitMyApplication(actorFrom(request, 'portal')),
  );

  api.get('/documents', async (request) => {
    const actor = actorFrom(request, 'portal');
    return { items: await services.documents.currentForSupplier(actor.supplierId!) };
  });
  api.post('/documents', { bodyLimit: maxBytes + 64 * 1024 }, async (request, reply) => {
    const actor = actorFrom(request, 'portal');
    if (!actor.supplierId) return reply.code(403).send({ error: 'no_supplier' });
    const upload = await readUpload(request, maxBytes);
    const meta = documentMetaInput.parse(upload.fields);
    const doc = await services.documents.upload(actor.supplierId, meta, upload, actor);
    return reply.code(201).send(doc);
  });
  api.get<{ Params: { id: string } }>('/documents/:id/file', async (request, reply) => {
    const { file, data } = await services.documents.openFile(
      z.uuid().parse(request.params.id),
      actorFrom(request, 'portal'),
    );
    return sendStoredFile(reply, file, data);
  });
}
