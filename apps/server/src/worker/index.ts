import { type Job, Queue, Worker } from 'bullmq';
import { SessionStore } from '../auth/sessions.js';
import type { AppContext } from '../platform/context.js';

export const MAINTENANCE_QUEUE = 'zsrm-maintenance';

/**
 * Background processing. Jobs are idempotent and safe to run on several replicas;
 * BullMQ guarantees each repeatable occurrence runs once.
 */
export async function startWorkers(ctx: AppContext) {
  const connection = ctx.redis.duplicate({ maxRetriesPerRequest: null });
  const queue = new Queue(MAINTENANCE_QUEUE, { connection });
  await queue.upsertJobScheduler(
    'purge-expired-sessions',
    { every: 60 * 60 * 1000 },
    { name: 'purge-expired-sessions' },
  );

  const sessions = new SessionStore(ctx.db, ctx.config.SESSION_TTL_HOURS, true);
  const worker = new Worker(
    MAINTENANCE_QUEUE,
    async (job: Job) => {
      switch (job.name) {
        case 'purge-expired-sessions': {
          const n = await sessions.purgeExpired();
          return { purged: n };
        }
        default:
          ctx.logger.warn({ job: job.name }, 'unknown maintenance job');
          return null;
      }
    },
    { connection, concurrency: 2 },
  );
  worker.on('failed', (job, err) => ctx.logger.error({ err, job: job?.name }, 'job failed'));
  worker.on('completed', (job, result) => ctx.logger.debug({ job: job.name, result }, 'job completed'));
  ctx.logger.info('workers started');

  return {
    async close() {
      await worker.close();
      await queue.close();
      await connection.quit();
    },
  };
}
