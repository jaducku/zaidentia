import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../platform/context.js';

export function registerHealth(app: FastifyInstance, ctx: AppContext) {
  // Liveness: the process is up.
  app.get('/healthz', { logLevel: 'warn' }, async () => ({ status: 'ok' }));

  // Readiness: dependencies reachable.
  app.get('/readyz', { logLevel: 'warn' }, async (_request, reply) => {
    const checks: Record<string, 'ok' | string> = {};
    await Promise.all([
      ctx.db
        .execute(sql`select 1`)
        .then(() => {
          checks.database = 'ok';
        })
        .catch((err: Error) => {
          checks.database = err.message;
        }),
      ctx.redis
        .ping()
        .then(() => {
          checks.redis = 'ok';
        })
        .catch((err: Error) => {
          checks.redis = err.message;
        }),
    ]);
    const ok = Object.values(checks).every((v) => v === 'ok');
    return reply.code(ok ? 200 : 503).send({ status: ok ? 'ok' : 'degraded', checks });
  });
}
