import { bootstrap } from './bootstrap.js';
import { loadConfig } from './config.js';
import { buildApp } from './http/app.js';
import { keycloakSetupFromConfig, setupKeycloak } from './idp/keycloak-setup.js';
import { createLogger } from './logger.js';
import { migrateWithLock } from './migrate.js';
import { createContext } from './platform/context.js';
import { startWorkers } from './worker/index.js';

const VERSION = process.env.APP_VERSION ?? '0.1.0-dev';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL, !config.isProduction && process.stdout.isTTY);
  logger.info({ role: config.SRM_ROLE, version: VERSION }, 'starting Zaidentia SRM');

  if (config.RUN_MIGRATIONS_ON_START) {
    await migrateWithLock(config.DATABASE_URL, config.MIGRATIONS_DIR, logger);
  }
  const ctx = createContext(config, logger);
  await bootstrap(ctx.db, config, logger);
  if (config.KEYCLOAK_SETUP_ON_START) {
    await setupKeycloakWithRetry(config, logger);
  }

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
      if (attempt >= 20) throw err;
      logger.warn({ err: (err as Error).message, attempt }, 'keycloak setup failed, retrying in 6s');
      await new Promise((r) => setTimeout(r, 6000));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
