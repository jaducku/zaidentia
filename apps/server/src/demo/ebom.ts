import { bomHeaders, type Db, itemCategories, items, systemSettings, users } from '@zaidentia/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { sourceVariants, tr } from '../i18n/content.js';
import type { Logger } from '../logger.js';
import { type Actor, SYSTEM_ACTOR } from '../modules/actor.js';
import { BomService } from '../modules/masterdata/bom.service.js';
import { itemPrefix } from '../modules/masterdata/items.service.js';
import { today as seoulToday } from '../modules/pricing/price.service.js';
import { runWithLocale } from '../platform/i18n.js';
import { nextNumber } from '../platform/numbering.js';
import { DEMO_ITEMS } from './catalog.js';
import { DEMO_EBOMS, EBOM_ITEMS } from './ebom-catalog.js';
import { MARKER as BASE_MARKER } from './marker.js';
import { addDays, at, yearOf } from './util.js';

const MARKER = 'demo.engineering_boms';

/**
 * Engineering BOMs of the IT-hardware demo products. A step of its own with its own marker, so it
 * also reaches demo installs that were seeded before these BOMs existed. Runs once, in one
 * transaction; installs without the IT-hardware demo are left alone, and so is every item that
 * already has an engineering BOM.
 */
export async function seedEngineeringBoms(db: Db, logger: Logger): Promise<boolean> {
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    // Two instances starting together: the second waits here and then finds the marker.
    await scoped.execute(sql`select pg_advisory_xact_lock(hashtext(${MARKER}))`);
    const markers = await scoped
      .select({ key: systemSettings.key })
      .from(systemSettings)
      .where(inArray(systemSettings.key, [MARKER, BASE_MARKER]));
    if (markers.some((m) => m.key === MARKER) || !markers.some((m) => m.key === BASE_MARKER)) return false;

    const today = seoulToday();
    const [engineer] = await scoped
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.userType, 'internal'), sql`lower(${users.email}) like 'sj.yoon@%'`))
      .limit(1);
    const actor: Actor = engineer
      ? {
          ...SYSTEM_ACTOR,
          userId: engineer.id,
          name: engineer.name,
          audit: { channel: 'mcp', actorType: 'user', actorUserId: engineer.id },
        }
      : SYSTEM_ACTOR;

    const find = async (name: string) =>
      (
        await scoped
          .select({ id: items.id })
          .from(items)
          .where(inArray(items.name, sourceVariants(name)))
          .limit(1)
      )[0]?.id;
    const itemIds = new Map<string, string>();
    const used = new Set(DEMO_EBOMS.flatMap((b) => [b.item, ...b.lines.map((l) => l.item)]));
    // The table reads in the current language; the Korean names find the items in any language.
    const existing = runWithLocale('ko', () => DEMO_ITEMS.map(({ key, name }) => ({ key, name })));
    for (const i of existing) {
      if (!used.has(i.key)) continue;
      const id = await find(i.name);
      if (!id) {
        // Someone renamed the demo items: this is no longer the dataset these BOMs describe.
        logger.warn({ item: i.key }, 'demo engineering BOMs skipped: a demo item was not found');
        return false;
      }
      itemIds.set(i.key, id);
    }
    const categories = new Map(
      (await scoped.select({ id: itemCategories.id, code: itemCategories.code }).from(itemCategories)).map(
        (c) => [c.code, c.id],
      ),
    );
    for (const i of EBOM_ITEMS) {
      let id = await find(i.name);
      if (!id) {
        const [row] = await scoped
          .insert(items)
          .values({
            code: await nextNumber(scoped, `item:${i.type}`, { prefix: itemPrefix(i.type), pad: 7 }),
            name: tr(i.name),
            spec: tr(i.spec),
            itemType: i.type,
            categoryId: categories.get(i.cat),
            uom: i.uom,
            drawingNo: i.drawingNo,
            makerName: i.maker,
            makerPartNo: i.mpn,
          })
          .returning({ id: items.id });
        id = row!.id;
      }
      itemIds.set(i.key, id);
    }

    const taken = new Set(
      (
        await scoped
          .select({ itemId: bomHeaders.itemId })
          .from(bomHeaders)
          .where(eq(bomHeaders.bomType, 'engineering'))
      ).map((r) => r.itemId),
    );
    const boms = new BomService(scoped);
    /** The released revision of each item so far. */
    const current = new Map<string, string>();
    let count = 0;
    for (const b of DEMO_EBOMS) {
      const itemId = itemIds.get(b.item)!;
      if (taken.has(itemId)) continue;
      const day = addDays(today, -b.age);
      const { header } = await boms.create(
        {
          itemId,
          bomType: 'engineering',
          revision: b.revision,
          baseQty: 1,
          description: tr(b.description),
          lines: b.lines.map((l) => ({
            itemId: itemIds.get(l.item)!,
            qty: l.qty,
            scrapPct: 0,
            procurement: l.procurement ?? 'buy',
            position: l.position,
            remark: l.remark === undefined ? undefined : tr(l.remark),
          })),
        },
        actor,
      );
      if (!b.draft) await boms.release(header.id, tr('설계 검토 승인'), actor);
      // The history happened over the past two years, not today.
      await scoped
        .update(bomHeaders)
        .set({
          ecoNo: b.eco?.replace('{Y}', yearOf(day)),
          changeReason: b.reason === undefined ? undefined : tr(b.reason),
          createdAt: at(addDays(day, b.draft ? 0 : -14)),
          updatedAt: at(day, 15),
          ...(b.draft ? {} : { releasedAt: at(day, 15), effectiveFrom: day }),
        })
        .where(eq(bomHeaders.id, header.id));
      if (!b.draft) {
        const previous = current.get(b.item);
        if (previous)
          await scoped.update(bomHeaders).set({ effectiveTo: day }).where(eq(bomHeaders.id, previous));
        current.set(b.item, header.id);
      }
      count += 1;
    }
    await scoped.insert(systemSettings).values({ key: MARKER, value: { version: 1, seededOn: today } });
    logger.info({ boms: count, items: EBOM_ITEMS.length }, 'demo engineering BOMs seeded');
    return true;
  });
}
