import { bootstrap, seedDemo } from './bootstrap.js';
import { loadConfig } from './config.js';
import { keycloakSetupFromConfig, setupKeycloak } from './idp/keycloak-setup.js';
import { createLogger } from './logger.js';
import { migrateWithLock } from './migrate.js';
import { createContext } from './platform/context.js';

async function run() {
  const [command, ...args] = process.argv.slice(2);
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL, process.stdout.isTTY);
  switch (command) {
    case 'migrate':
      await migrateWithLock(config.DATABASE_URL, config.MIGRATIONS_DIR, logger);
      return;
    case 'seed': {
      const ctx = createContext(config, logger);
      try {
        await bootstrap(ctx.db, config, logger);
        if (args.includes('--demo')) await seedDemo(ctx.db, logger);
      } finally {
        await ctx.close();
      }
      return;
    }
    case 'idp:keycloak-setup':
      await setupKeycloak(keycloakSetupFromConfig(config), logger);
      return;
    default:
      console.error('usage: cli <migrate|seed [--demo]|idp:keycloak-setup>');
      process.exit(2);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
