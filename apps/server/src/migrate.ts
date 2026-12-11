import { runMigrations } from '@zaidentia/db';
import postgres from 'postgres';
import type { Logger } from './logger.js';

const MIGRATION_LOCK = 7_310_100;

/** Runs migrations under a session advisory lock so concurrent replicas don't race. */
export async function migrateWithLock(url: string, folder: string | undefined, logger: Logger) {
  const lockClient = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await lockClient`select pg_advisory_lock(${MIGRATION_LOCK})`;
    logger.info('running database migrations');
    await runMigrations(url, folder);
    logger.info('database migrations complete');
  } finally {
    await lockClient`select pg_advisory_unlock(${MIGRATION_LOCK})`.catch(() => {});
    await lockClient.end();
  }
}
