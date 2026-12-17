import { type Job, Queue, Worker } from 'bullmq';
import { SessionStore } from '../auth/sessions.js';
import { McpAlerts } from '../mcp/alerts.js';
import { purgeMcpTraffic } from '../mcp/traffic.js';
import type { AppContext } from '../platform/context.js';
import { deliverQueuedMail } from '../platform/mail.js';
import { createSmtpTransport } from '../platform/smtp.js';
import { createServices, serviceOptionsFrom } from '../services.js';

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

  await queue.upsertJobScheduler('deliver-mail', { every: 30 * 1000 }, { name: 'deliver-mail' });
  // Reminder stages make the expiry scan idempotent; running it a few times a day is harmless.
  await queue.upsertJobScheduler(
    'document-expiry',
    { every: 6 * 60 * 60 * 1000 },
    { name: 'document-expiry' },
  );
  // Closes RFx rounds whose deadline passed; the deadline check is re-done under a row lock.
  await queue.upsertJobScheduler('rfx-deadlines', { every: 60 * 1000 }, { name: 'rfx-deadlines' });
  // Starts and closes reverse auctions; bids re-check the clock under a row lock, so this only
  // persists the state and mails the owner.
  await queue.upsertJobScheduler('auction-clock', { every: 20 * 1000 }, { name: 'auction-clock' });
  // Contract reminders, auto-renewals and expiry. Reminder stages and the row lock make
  // repeated runs harmless; hourly keeps the day boundary close.
  await queue.upsertJobScheduler('contract-clock', { every: 60 * 60 * 1000 }, { name: 'contract-clock' });
  // Evaluator and CAR due-date reminders; reminder stages under a row lock make reruns harmless.
  await queue.upsertJobScheduler(
    'performance-clock',
    { every: 60 * 60 * 1000 },
    { name: 'performance-clock' },
  );
  // Order confirmation and delivery reminders (ADR-0014).
  await queue.upsertJobScheduler('po-clock', { every: 60 * 60 * 1000 }, { name: 'po-clock' });
  // PPAP due and interim-approval expiry reminders (ADR-0015).
  await queue.upsertJobScheduler('quality-clock', { every: 60 * 60 * 1000 }, { name: 'quality-clock' });
  // Supplier risk scores (every six hours) and ESG self-assessment reminders (hourly) (ADR-0016).
  await queue.upsertJobScheduler('risk-clock', { every: 6 * 60 * 60 * 1000 }, { name: 'risk-clock' });
  await queue.upsertJobScheduler('esg-clock', { every: 60 * 60 * 1000 }, { name: 'esg-clock' });
  // Daily notification digests (sent on the first run after 08:00 KST) and retention (ADR-0018).
  await queue.upsertJobScheduler(
    'notification-clock',
    { every: 60 * 60 * 1000 },
    { name: 'notification-clock' },
  );

  // MCP traffic alerts over a sliding window (ADR-0029).
  await queue.upsertJobScheduler('mcp-alerts', { every: 60 * 1000 }, { name: 'mcp-alerts' });

  const alerts = new McpAlerts(ctx.db, { consoleUrl: ctx.config.consoleUrl });
  const sessions = new SessionStore(ctx.db, ctx.config.SESSION_TTL_HOURS, true);
  const services = createServices(ctx.db, serviceOptionsFrom(ctx));
  const smtp = createSmtpTransport(ctx.config.SMTP_URL);
  if (!smtp) ctx.logger.warn('SMTP_URL is not set: e-mails are kept in the outbox and not sent');
  const worker = new Worker(
    MAINTENANCE_QUEUE,
    async (job: Job) => {
      switch (job.name) {
        case 'purge-expired-sessions': {
          const n = await sessions.purgeExpired();
          const traffic = await purgeMcpTraffic(ctx.db, ctx.config.MCP_TRAFFIC_RETENTION_DAYS);
          return { purged: n, mcpTraffic: traffic };
        }
        case 'mcp-alerts': {
          const { opened, resolved } = await alerts.evaluate();
          for (const a of opened) ctx.logger.warn({ alert: a.rule, value: a.openValue }, 'mcp alert opened');
          for (const a of resolved)
            ctx.logger.info({ alert: a.rule, value: a.lastValue }, 'mcp alert resolved');
          return { opened: opened.length, resolved: resolved.length };
        }
        case 'deliver-mail':
          return ctx.db.transaction((tx) => deliverQueuedMail(tx, smtp, ctx.config.MAIL_FROM, ctx.logger));
        case 'document-expiry':
          return services.documents.sendExpiryReminders();
        case 'rfx-deadlines':
          return services.rfx.closeDue();
        case 'auction-clock':
          return services.auctions.tick();
        case 'contract-clock':
          return services.contracts.tick();
        case 'performance-clock':
          return {
            evaluations: await services.evaluations.tick(),
            cars: await services.cars.tick(),
          };
        case 'po-clock':
          return services.orders.tick();
        case 'quality-clock':
          return services.quality.tick();
        case 'risk-clock':
          return services.risk.tick();
        case 'esg-clock':
          return services.esg.tick();
        case 'notification-clock':
          return {
            digests: await services.notifications.sendDigests(),
            purged: await services.notifications.purge(),
          };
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
