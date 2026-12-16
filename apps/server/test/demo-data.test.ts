import type { Db } from '@zaidentia/db';
import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { bootstrap, seedDemo } from '../src/bootstrap.js';
import { seedItHardwareDemo } from '../src/demo/index.js';
import { createLogger } from '../src/logger.js';
import { defaultServiceOptions } from '../src/services.js';
import { describeDb, testDb } from './helpers.js';

class Rollback extends Error {}

describeDb('IT hardware demo dataset', () => {
  afterAll(async () => (await testDb()).close());

  it('fills every module through the services, once, and leaves work in flight', async () => {
    const { db } = await testDb();
    const logger = createLogger('silent', false);
    const run = db.transaction(async (tx) => {
      const scoped = tx as unknown as Db;
      const one = async (query: ReturnType<typeof sql>) =>
        Number(((await scoped.execute(query)) as unknown as Array<{ n: number }>)[0]!.n);

      // A fresh install (the cascade empties the libraries too, so they are seeded again).
      await scoped.execute(sql`truncate suppliers, items cascade`);
      await bootstrap(scoped, { INITIAL_ADMIN_EMAIL: undefined, INITIAL_ADMIN_NAME: '관리자' }, logger);
      // Without the base demo there is nothing to extend.
      expect(await seedItHardwareDemo(scoped, logger, defaultServiceOptions())).toBe(false);

      await seedDemo(scoped, logger);
      expect(await seedItHardwareDemo(scoped, logger, defaultServiceOptions())).toBe(true);
      expect(await seedItHardwareDemo(scoped, logger, defaultServiceOptions())).toBe(false);

      expect(await one(sql`select count(*) n from suppliers where status = 'approved'`)).toBeGreaterThan(25);
      expect(await one(sql`select count(*) n from purchase_orders where status = 'closed'`)).toBeGreaterThan(
        400,
      );
      expect(await one(sql`select count(*) n from goods_receipts`)).toBeGreaterThan(1000);
      expect(await one(sql`select count(*) n from rfx_events where status = 'awarded'`)).toBeGreaterThan(5);
      expect(await one(sql`select count(*) n from contracts where status = 'active'`)).toBeGreaterThan(40);
      expect(await one(sql`select count(*) n from evaluation_cycles where status = 'published'`)).toBe(3);
      expect(await one(sql`select count(*) n from evaluation_cycles where status = 'scoring'`)).toBe(1);
      expect(await one(sql`select count(*) n from esg_campaigns where status = 'open'`)).toBe(1);
      expect(await one(sql`select count(*) n from ppap_submissions`)).toBe(8);
      expect(
        await one(sql`select count(*) n from supplier_risk_scores where level in ('high', 'critical')`),
      ).toBeGreaterThan(2);

      // Open work for the people who log in to the demo.
      expect(
        await one(sql`select count(*) n from approval_requests where status = 'pending'`),
      ).toBeGreaterThanOrEqual(5);
      expect(
        await one(
          sql`select count(*) n from purchase_orders where status in ('draft', 'approving', 'issued')`,
        ),
      ).toBe(6);
      expect(
        await one(sql`select count(*) n from corrective_actions where status not in ('closed', 'cancelled')`),
      ).toBeGreaterThan(5);
      expect(
        await one(
          sql`select count(*) n from supplier_applications where status in ('submitted', 'returned')`,
        ),
      ).toBe(2);
      expect(await one(sql`select count(*) n from notifications where read_at is null`)).toBeGreaterThan(10);

      // Nothing is left for the mail worker, and nothing is dated after today.
      expect(await one(sql`select count(*) n from outbound_messages where status = 'queued'`)).toBe(0);
      expect(
        await one(sql`select
          (select count(*) from purchase_orders where issued_at > now())
          + (select count(*) from goods_receipts where received_on > current_date + 1)
          + (select count(*) from corrective_actions where issued_at > now() or closed_at > now())
          + (select count(*) from car_responses where submitted_at > now() or reviewed_at > now())
          + (select count(*) from evaluation_cycles where published_at > now())
          + (select count(*) from ppap_submissions where submitted_at > now() or decided_at > now())
          + (select count(*) from ncrs where issued_at > now() or closed_at > now()) n`),
      ).toBe(0);
      throw new Rollback();
    });
    await expect(run).rejects.toBeInstanceOf(Rollback);
  }, 180_000);
});
