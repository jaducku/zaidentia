import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** Serves a built single-page app under `/<name>/` with history-API fallback. */
export async function registerSpa(
  app: FastifyInstance,
  staticRoot: string | undefined,
  name: 'console' | 'portal',
) {
  const root = staticRoot ? join(staticRoot, name) : undefined;
  if (!root || !existsSync(join(root, 'index.html'))) {
    app.get(`/${name}/*`, async (_req, reply) =>
      reply.code(503).type('text/plain; charset=utf-8').send(`${name} UI is not built`),
    );
    return;
  }
  await app.register(async (scope) => {
    await scope.register(fastifyStatic, {
      root,
      prefix: `/${name}/`,
      wildcard: false,
      index: ['index.html'],
      maxAge: '1h',
      setHeaders(reply, path) {
        if (path.endsWith('index.html')) reply.header('cache-control', 'no-cache');
        else if (path.includes('/assets/'))
          reply.header('cache-control', 'public, max-age=31536000, immutable');
      },
    });
    scope.get(`/${name}/*`, async (request, reply) => {
      if (request.url.startsWith(`/${name}/api/`)) return reply.code(404).send({ error: 'not_found' });
      return reply.header('cache-control', 'no-cache').sendFile('index.html', root);
    });
  });
  app.get(`/${name}`, async (_req, reply) => reply.redirect(`/${name}/`));
}
