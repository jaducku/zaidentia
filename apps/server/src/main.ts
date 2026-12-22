import { bootstrap, seedDemo } from './bootstrap.js';
import { loadConfig } from './config.js';
import { seedEngineeringBoms } from './demo/ebom.js';
import { seedItHardwareDemo } from './demo/index.js';
import { resetDemoOnce } from './demo/reset.js';
import { buildApp } from './http/app.js';
import { keycloakSetupFromConfig, setupKeycloak } from './idp/keycloak-setup.js';
import { createLogger } from './logger.js';
import { migrateWithLock } from './migrate.js';
import { createContext } from './platform/context.js';
import { serviceOptionsFrom } from './services.js';
import { startWorkers } from './worker/index.js';

const VERSION =
  process.env.APP_VERSION && process.env.APP_VERSION !== 'dev'
    ? process.env.APP_VERSION
    : (process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? '0.1.0-dev');

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL, !config.isProduction && process.stdout.isTTY);
  logger.info({ role: config.SRM_ROLE, version: VERSION }, 'starting Zaidentia SRM');

  if (config.RUN_MIGRATIONS_ON_START) {
    await migrateWithLock(config.DATABASE_URL, config.MIGRATIONS_DIR, logger);
  }
  const ctx = createContext(config, logger);
  if (config.DEMO_RESET && config.SEED_DEMO_ON_START && config.SRM_ROLE !== 'worker') {
    await resetDemoOnce(ctx.db, config.DEMO_RESET, logger);
  }
  await bootstrap(ctx.db, config, logger);
  if (config.SEED_DEMO_ON_START) await seedDemo(ctx.db, logger);

  const closers: Array<() => Promise<void>> = [];

  if (config.SRM_ROLE === 'worker' || config.EMBEDDED_WORKER) {
    const workers = await startWorkers(ctx);
    closers.push(workers.close);
  }

  if (config.SRM_ROLE !== 'worker') {
    const app = await buildApp(ctx, { version: VERSION });
    await app.listen({ host: config.HOST, port: config.PORT });
    closers.unshift(() => app.close());
  } else {
    // Worker role still exposes a tiny health endpoint for the orchestrator.
    const { default: Fastify } = await import('fastify');
    const health = Fastify();
    health.get('/healthz', async () => ({ status: 'ok' }));
    await health.listen({ host: config.HOST, port: config.PORT });
    closers.unshift(() => health.close());
  }

  // The demo dataset takes a while to write; it goes in after the service is up. A failure rolls
  // back whole and is retried on the next start.
  if (config.SEED_DEMO_ON_START && config.SRM_ROLE !== 'worker') {
    void seedItHardwareDemo(ctx.db, logger, serviceOptionsFrom(ctx))
      // Its own step: also adds the engineering BOMs to an install seeded before they existed.
      .then(() => seedEngineeringBoms(ctx.db, logger))
      .catch((err) =>
        logger.error({ err }, 'demo dataset was not seeded; it will be retried on the next start'),
      );
  }

  // The IdP may start after (or much slower than) this service. Configure it in the background so
  // health checks pass meanwhile; logins simply fail until the realm is ready.
  if (config.KEYCLOAK_SETUP_ON_START) {
    void setupKeycloakWithRetry(config, logger).catch((err) =>
      logger.error({ err }, 'keycloak setup gave up; run `cli idp:keycloak-setup` manually'),
    );
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const timer = setTimeout(() => process.exit(1), 25_000);
    timer.unref();
    for (const close of closers) await close().catch((err) => logger.error({ err }, 'close failed'));
    await ctx.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

/** Keycloak can come up after this service; retry for a while instead of crash-looping. */
async function setupKeycloakWithRetry(
  config: ReturnType<typeof loadConfig>,
  logger: ReturnType<typeof createLogger>,
) {
  const options = keycloakSetupFromConfig(config);
  for (let attempt = 1; ; attempt++) {
    try {
      await setupKeycloak(options, logger);
      return;
    } catch (err) {
      if (attempt >= 40) throw err; // ~30 minutes in total
      const delay = Math.min(60_000, 5_000 * attempt);
      logger.warn(
        { err: (err as Error).message, attempt, delayMs: delay },
        'keycloak setup failed, retrying',
      );
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
