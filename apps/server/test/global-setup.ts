import { fileURLToPath } from 'node:url';
import { runMigrations } from '@zaidentia/db';
import postgres from 'postgres';

/** Recreates the integration-test database schema from the real migrations. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.warn('TEST_DATABASE_URL not set: integration tests will be skipped');
    return;
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(
      'drop schema if exists drizzle cascade; drop schema public cascade; create schema public;',
    );
  } finally {
    await sql.end();
  }
  await runMigrations(url, fileURLToPath(new URL('../../../packages/db/drizzle', import.meta.url)));
}
