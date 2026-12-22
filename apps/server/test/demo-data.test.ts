import type { Db } from '@zaidentia/db';
import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { bootstrap, seedDemo } from '../src/bootstrap.js';
import { seedEngineeringBoms } from '../src/demo/ebom.js';
import { seedItHardwareDemo } from '../src/demo/index.js';
import { resetDemoOnce } from '../src/demo/reset.js';
import { createLogger } from '../src/logger.js';
import { BomService } from '../src/modules/masterdata/bom.service.js';
import { runWithLocale } from '../src/platform/i18n.js';
import { defaultServiceOptions } from '../src/services.js';
import { describeDb, testDb } from './helpers.js';

class Rollback extends Error {}

/** Every product explodes over several levels, and its parts agree with the manufacturing BOM. */
async function checkEngineeringBoms(db: Db) {
  const boms = new BomService(db);
  const products = (await boms.list({ page: 1, pageSize: 100, bomType: 'engineering' })).items.filter(
    (b) => b.item.itemType === 'finished',
  );
  expect(products.filter((b) => b.status === 'released')).toHaveLength(5);
  expect(products.filter((b) => b.status === 'draft')).toHaveLength(1);
  for (const { id, item, status } of products) {
    if (status !== 'released') continue;
    const design = await boms.explode({ bomId: id, bomType: 'engineering', qty: 1, maxDepth: 10 });
    expect(Math.max(...design.rows.map((r) => r.depth)), item.name).toBeGreaterThanOrEqual(3);
    // No assembly is left without its own BOM.
    expect(
      design.rows.filter((r) => r.procurement === 'make' && !r.expanded),
      item.name,
    ).toEqual([]);
    // Every level is there for the view to open in place.
    const subBoms = await boms.subBoms(await boms.detail(id));
    for (const r of design.rows.filter((x) => x.expanded))
      expect(subBoms[r.component.id]?.lines.length, r.component.name).toBeGreaterThan(0);

    const [production] = (await boms.list({ page: 1, pageSize: 100, bomType: 'manufacturing' })).items.filter(
      (b) => b.item.id === item.id && b.status === 'released',
    );
    if (!production) continue; // in development
    const total = async (bomId: string, bomType: 'engineering' | 'manufacturing') => {
      const rows = (await boms.explode({ bomId, bomType, qty: 1, maxDepth: 10 })).rows;
      const out = new Map<string, number>();
      const qtyAt = new Map<string, number>([['', 1]]);
      for (const r of rows) {
        // Without scrap: the design quantity.
        const parent = r.path.split('.').slice(0, -1).join('.');
        const qty = qtyAt.get(parent)! * r.qtyPer;
        qtyAt.set(r.path, qty);
        if (r.leaf) out.set(r.component.name, (out.get(r.component.name) ?? 0) + qty);
      }
      return out;
    };
    const made = await total(production.id, 'manufacturing');
    const designed = await total(id, 'engineering');
    // The rest of the manufacturing BOM is packaging, services and consigned sheet metal.
    const shared = [...made].filter(([name]) => designed.has(name));
    expect(shared.length, item.name).toBeGreaterThan(10);
    const differs = shared.filter(([name, qty]) => designed.get(name) !== qty).map(([name]) => name);
    expect(differs, item.name).toEqual([]);
  }
}

describeDb('IT hardware demo dataset', () => {
  afterAll(async () => (await testDb()).close());

  it('fills every module through the services, once, and leaves work in flight', async () => {
    const { db } = await testDb();
    const logger = createLogger('silent', false);
    const run = db.transaction(async (tx) => {
      const scoped = tx as unknown as Db;
      const one = async (query: ReturnType<typeof sql>) =>
        Number(((await scoped.execute(query)) as unknown as Array<{ n: number }>)[0]!.n);

      // A fresh install (the cascade empties the libraries too, so they are seeded again), with no
      // mail left queued by earlier test files.
      await scoped.execute(sql`truncate suppliers, items, outbound_messages cascade`);
      await bootstrap(scoped, { INITIAL_ADMIN_EMAIL: undefined, INITIAL_ADMIN_NAME: '관리자' }, logger);
      // Without the base demo there is nothing to extend.
      expect(await seedItHardwareDemo(scoped, logger, defaultServiceOptions())).toBe(false);

      await seedDemo(scoped, logger);
      expect(await seedItHardwareDemo(scoped, logger, defaultServiceOptions())).toBe(true);
      expect(await seedItHardwareDemo(scoped, logger, defaultServiceOptions())).toBe(false);

      // The engineering BOMs are a step of their own, also for installs seeded earlier.
      expect(await seedEngineeringBoms(scoped, logger)).toBe(true);
      expect(await seedEngineeringBoms(scoped, logger)).toBe(false);
      await checkEngineeringBoms(scoped);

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

  it('writes the libraries and the demo in the installation language', async () => {
    const { db } = await testDb();
    const logger = createLogger('silent', false);
    const run = runWithLocale('en', () =>
      db.transaction(async (tx) => {
        const scoped = tx as unknown as Db;
        await scoped.execute(
          // Logs too: earlier test files leave Korean audit entries and MCP error messages there.
          sql`truncate suppliers, items, item_categories, currencies, uoms, payment_terms, approval_policies, audit_events, mcp_tool_calls, mcp_requests cascade`,
        );
        await bootstrap(scoped, { INITIAL_ADMIN_EMAIL: undefined, INITIAL_ADMIN_NAME: 'Admin' }, logger);
        await seedDemo(scoped, logger);
        const options = { ...defaultServiceOptions(), companyName: 'Demo Buyer Inc.' };
        expect(await seedItHardwareDemo(scoped, logger, options)).toBe(true);
        expect(await seedEngineeringBoms(scoped, logger)).toBe(true);

        // Every stored text column, except messages addressed to people who read Korean (their
        // own account language) and role names (translated where shown).
        const columns = (await scoped.execute(sql`
          select table_name t, column_name c from information_schema.columns
          where table_schema = 'public' and data_type in ('text', 'character varying', 'jsonb')
            and table_name not in ('roles', 'notifications', 'outbound_messages', 'system_settings')`)) as unknown as Array<{
          t: string;
          c: string;
        }>;
        const korean: string[] = [];
        for (const { t, c } of columns) {
          const [row] = (await scoped.execute(
            sql.raw(
              `select count(*)::int n, min("${c}"::text) sample from "${t}" where "${c}"::text ~ '[가-힣]'`,
            ),
          )) as unknown as Array<{ n: number; sample: string | null }>;
          if (row!.n > 0) korean.push(`${t}.${c} (${row!.n}): ${row!.sample?.slice(0, 80)}`);
        }
        expect(korean).toEqual([]);
        throw new Rollback();
      }),
    );
    await expect(run).rejects.toBeInstanceOf(Rollback);
  }, 180_000);

  it('empties a demo install once per DEMO_RESET value', async () => {
    const { db } = await testDb();
    const logger = createLogger('silent', false);
    const run = db.transaction(async (tx) => {
      const scoped = tx as unknown as Db;
      const suppliers = async () =>
        Number(
          (
            (await scoped.execute(sql`select count(*)::int n from suppliers`)) as unknown as Array<{
              n: number;
            }>
          )[0]!.n,
        );
      await seedDemo(scoped, logger);
      expect(await suppliers()).toBeGreaterThan(0);
      expect(await resetDemoOnce(scoped, 'r1', logger)).toBe(true);
      expect(await suppliers()).toBe(0);
      await bootstrap(scoped, { INITIAL_ADMIN_EMAIL: undefined, INITIAL_ADMIN_NAME: 'Admin' }, logger);
      await seedDemo(scoped, logger);
      expect(await resetDemoOnce(scoped, 'r1', logger)).toBe(false);
      expect(await suppliers()).toBeGreaterThan(0);
      throw new Rollback();
    });
    await expect(run).rejects.toBeInstanceOf(Rollback);
  });
});
