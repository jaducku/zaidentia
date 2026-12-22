import { users } from '@zaidentia/db';
import { sql } from 'drizzle-orm';
import { PortalAuthService } from './auth/portal-auth.js';
import { bootstrap, seedDemo } from './bootstrap.js';
import { loadConfig } from './config.js';
import { seedEngineeringBoms } from './demo/ebom.js';
import { seedItHardwareDemo } from './demo/index.js';
import { keycloakSetupFromConfig, setupKeycloak } from './idp/keycloak-setup.js';
import { createLogger } from './logger.js';
import { migrateWithLock } from './migrate.js';
import { createContext } from './platform/context.js';
import { serviceOptionsFrom } from './services.js';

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
        if (args.includes('--demo')) {
          await seedDemo(ctx.db, logger);
          await seedItHardwareDemo(ctx.db, logger, serviceOptionsFrom(ctx));
          await seedEngineeringBoms(ctx.db, logger);
        }
      } finally {
        await ctx.close();
      }
      return;
    }
    case 'idp:keycloak-setup':
      await setupKeycloak(keycloakSetupFromConfig(config), logger);
      return;
    case 'portal:reset-password': {
      // Break-glass for the supplier portal: issue a temporary password from the server shell.
      const email = args[0];
      if (!email) throw new Error('usage: cli portal:reset-password <supplier-user-email>');
      const ctx = createContext(config, logger);
      try {
        const [user] = await ctx.db
          .select({ id: users.id, userType: users.userType })
          .from(users)
          .where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
        if (user?.userType !== 'supplier') throw new Error(`no supplier user with email ${email}`);
        const portal = new PortalAuthService(ctx.db, {
          totpKey: ctx.keys.totp,
          mfaRequired: config.PORTAL_MFA_REQUIRED,
          lockoutThreshold: config.PORTAL_LOCKOUT_THRESHOLD,
          lockoutMinutes: config.PORTAL_LOCKOUT_MINUTES,
          totpIssuer: config.PORTAL_TOTP_ISSUER,
        });
        const issued = await portal.issueTemporaryPassword(user.id);
        if (args.includes('--reset-mfa')) await portal.resetTotp(user.id);
        console.log(JSON.stringify(issued));
      } finally {
        await ctx.close();
      }
      return;
    }
    default:
      console.error(
        'usage: cli <migrate|seed [--demo]|idp:keycloak-setup|portal:reset-password <email> [--reset-mfa]>',
      );
      process.exit(2);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
