import { type Db, systemSettings } from '@zaidentia/db';
import { eq, sql } from 'drizzle-orm';
import type { Logger } from '../logger.js';

const KEY = 'demo.reset';

/**
 * Empties a demo installation once per `DEMO_RESET` value so the demo data is written again
 * (for example in another language after `DEFAULT_LOCALE` changed). Every table of the `public`
 * schema is truncated, users and settings included; migrations live in their own schema. The
 * value is remembered, so later restarts with the same value keep the data.
 *
 * Only for demo installs: main.ts calls it only together with `SEED_DEMO_ON_START`.
 */
export async function resetDemoOnce(db: Db, token: string, logger: Logger): Promise<boolean> {
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    await scoped.execute(sql`select pg_advisory_xact_lock(hashtext(${KEY}))`);
    const [done] = await scoped.select().from(systemSettings).where(eq(systemSettings.key, KEY));
    if (done && done.value === token) return false;
    const rows = (await scoped.execute(
      sql`select tablename from pg_tables where schemaname = 'public' and tablename not like '%migrations%'`,
    )) as unknown as Array<{ tablename: string }>;
    if (rows.length) {
      const list = rows.map((r) => `"public"."${r.tablename.replaceAll('"', '""')}"`).join(', ');
      await scoped.execute(sql.raw(`truncate table ${list} restart identity cascade`));
    }
    await scoped.insert(systemSettings).values({ key: KEY, value: token });
    logger.warn({ tables: rows.length }, 'DEMO_RESET: all data was removed; the demo will be seeded again');
    return true;
  });
}
