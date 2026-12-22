import { type Db, suppliers, systemSettings } from '@zaidentia/db';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Logger } from '../logger.js';
import { today as seoulToday } from '../modules/pricing/price.service.js';
import { createServices, type ServiceOptions } from '../services.js';
import { LEGACY_SUPPLIERS } from './catalog.js';
import { finishDemo, seedContracts, seedRisk } from './flows.js';
import { seedLiveWork, seedOnboarding, seedPpap } from './live.js';
import { MARKER } from './marker.js';
import {
  seedAvl,
  seedBoms,
  seedCategories,
  seedFxRates,
  seedInspectionPlans,
  seedItems,
  seedPrices,
  seedShouldCosts,
  seedStaff,
  seedSuppliers,
} from './master.js';
import { seedOrderHistory } from './orders.js';
import { seedCars, seedEsg, seedEvaluations } from './programs.js';
import { seedSourcingHistory } from './sourcing.js';
import { createRng, type DemoContext } from './util.js';

/**
 * Demo dataset of an IT-hardware OEM (notebooks and servers) on top of the base demo: a supply
 * base of ODMs, chip, panel, power and mechanical suppliers with two years of orders, receipts,
 * inspections, sourcing events, contracts, evaluations and risk records.
 *
 * Runs once (a marker in system settings) and in one transaction, so a failure leaves nothing
 * behind. Dates are relative to the day it runs.
 */
export async function seedItHardwareDemo(db: Db, logger: Logger, options?: ServiceOptions) {
  const [done] = await db.select().from(systemSettings).where(eq(systemSettings.key, MARKER));
  if (done) return false;
  // It extends the base demo (`seedDemo`); an install without it holds real data and is left alone.
  const base = await db
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(
      inArray(
        suppliers.name,
        Object.values(LEGACY_SUPPLIERS).map((l) => l.name),
      ),
    );
  if (base.length < Object.keys(LEGACY_SUPPLIERS).length) {
    logger.info('IT hardware demo data skipped: the base demo suppliers are not there');
    return false;
  }
  const started = Date.now();
  const seeded = await db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    // Two instances starting together: the second waits here and then finds the marker.
    await scoped.execute(sql`select pg_advisory_xact_lock(hashtext(${MARKER}))`);
    const [raced] = await scoped.select().from(systemSettings).where(eq(systemSettings.key, MARKER));
    if (raced) return false;
    const today = seoulToday();
    // Rows the database stamps carry the transaction's start time; the margin covers clock skew.
    const [clock] = (await scoped.execute(sql`select now() as now`)) as unknown as Array<{
      now: string | Date;
    }>;
    const since = new Date(Math.min(new Date(clock!.now).getTime(), started) - 5_000);
    const ctx: DemoContext = {
      db: scoped,
      svc: createServices(scoped, options),
      logger,
      rng: createRng(20_260_101),
      today,
      start: `${Number(today.slice(0, 4)) - 1}-01-01`,
      sup: new Map(),
      item: new Map(),
      staff: new Map(),
      portal: (key) => {
        const s = ctx.sup.get(key);
        if (!s?.userId) throw new Error(`demo supplier ${key} has no portal user`);
        return {
          userId: s.userId,
          name: s.contact.name,
          permissions: new Set(),
          supplierId: s.id,
          audit: { channel: 'portal', actorType: 'supplier', actorUserId: s.userId },
        };
      },
      prices: new Map(),
      cat: new Map(),
      live: new Set(),
    };
    await seedCategories(ctx);
    await seedStaff(ctx);
    await seedSuppliers(ctx);
    await seedItems(ctx);
    await seedBoms(ctx);
    await seedAvl(ctx);
    await seedFxRates(ctx);
    await seedPrices(ctx);
    await seedShouldCosts(ctx);
    await seedInspectionPlans(ctx);
    for (const step of STEPS) await step(ctx);
    await ctx.svc.risk.refreshAll();
    await finishDemo(ctx, since);
    await scoped
      .insert(systemSettings)
      .values({ key: MARKER, value: { version: 1, seededOn: today } })
      .onConflictDoNothing();
    return true;
  });
  if (seeded) logger.info({ ms: Date.now() - started }, 'IT hardware demo data seeded');
  return seeded;
}

/** Later stages, in order (each builds on the ones before). */
const STEPS: Array<(ctx: DemoContext) => Promise<void>> = [
  seedSourcingHistory,
  seedOrderHistory,
  seedRisk,
  seedContracts,
  seedEsg,
  seedEvaluations,
  seedCars,
  seedPpap,
  seedOnboarding,
  seedLiveWork,
];
