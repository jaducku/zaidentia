import { bomHeaders, type Db, itemCategories, items, suppliers } from '@zaidentia/db';
import type { Permission } from '@zaidentia/shared';
import { eq, sql } from 'drizzle-orm';
import { tr } from './i18n/content.js';
import type { Logger } from './logger.js';
import { type Actor, SYSTEM_ACTOR } from './modules/actor.js';
import { AvlService } from './modules/masterdata/avl.service.js';
import { BomService } from './modules/masterdata/bom.service.js';
import { itemPrefix } from './modules/masterdata/items.service.js';
import { nextNumber } from './platform/numbering.js';

const SEED_ACTOR: Actor = {
  ...SYSTEM_ACTOR,
  name: 'demo-seed',
  permissions: new Set<Permission>(['supplier:approve']),
};

/**
 * Demo BOM and AVL on top of the demo items/suppliers. Runs once (skipped when any BOM
 * exists or the demo items are missing), so it can be applied to an existing demo install.
 */
export async function seedDemoBomAvl(db: Db, logger: Logger) {
  const [anyBom] = await db.select({ id: bomHeaders.id }).from(bomHeaders).limit(1);
  if (anyBom) return;
  const byName = async (name: string) =>
    (await db.select({ id: items.id, code: items.code }).from(items).where(eq(items.name, name)).limit(1))[0];
  const fg = await byName(tr('산업용 제어기 ZC-100'));
  const bracket = await byName(tr('브라켓 하우징'));
  const cover = await byName(tr('커버 케이스 (사출)'));
  const bolt = await byName(tr('육각볼트 M6x20'));
  const pcb = await byName(tr('메인 PCB 어셈블리'));
  const steel = await byName(tr('냉연강판'));
  if (!fg || !bracket || !cover || !bolt || !pcb || !steel) {
    logger.info('demo BOM skipped: demo items not found');
    return;
  }
  const [mch] = await db
    .select({ id: itemCategories.id })
    .from(itemCategories)
    .where(eq(itemCategories.code, 'CP-MCH'));
  let housing = await byName(tr('제어기 하우징 ASSY'));
  if (!housing) {
    [housing] = await db
      .insert(items)
      .values({
        code: await nextNumber(db, 'item:semi', { prefix: itemPrefix('semi'), pad: 7 }),
        name: tr('제어기 하우징 ASSY'),
        spec: tr('브라켓 + 판금 커버 조립'),
        itemType: 'semi',
        categoryId: mch?.id,
        uom: 'EA',
        drawingNo: 'DWG-5001',
      })
      .returning({ id: items.id, code: items.code });
  }

  const bom = new BomService(db);
  const sa = await bom.create(
    {
      itemId: housing!.id,
      bomType: 'manufacturing',
      revision: 'A',
      baseQty: 1,
      lines: [
        { itemId: bracket.id, qty: 2, scrapPct: 0, procurement: 'buy' },
        {
          itemId: steel.id,
          qty: 0.05,
          scrapPct: 5,
          procurement: 'consigned',
          remark: tr('판금 커버용 사급'),
        },
        { itemId: bolt.id, qty: 4, scrapPct: 2, procurement: 'buy' },
      ],
    },
    SEED_ACTOR,
  );
  await bom.release(sa.header.id, tr('데모 초기 데이터'), SEED_ACTOR);
  const a = await bom.create(
    {
      itemId: fg.id,
      bomType: 'manufacturing',
      revision: 'A',
      baseQty: 1,
      description: tr('산업용 제어기 표준 사양'),
      lines: [
        { itemId: housing!.id, qty: 1, scrapPct: 0, procurement: 'make' },
        { itemId: pcb.id, qty: 1, scrapPct: 0, procurement: 'buy', position: 'U1' },
        { itemId: cover.id, qty: 1, scrapPct: 1, procurement: 'buy' },
        { itemId: bolt.id, qty: 4, scrapPct: 2, procurement: 'buy' },
      ],
    },
    SEED_ACTOR,
  );
  await bom.release(a.header.id, tr('데모 초기 데이터'), SEED_ACTOR);
  const b = await bom.revise(
    {
      fromBomId: a.header.id,
      revision: 'B',
      ecoNo: 'ECO-2026-001',
      changeReason: tr('방수 강화: 체결 볼트 4→6개'),
    },
    SEED_ACTOR,
  );
  await bom.editLines({ bomId: b.header.id, edits: [{ op: 'update', lineNo: 40, qty: 6 }] }, SEED_ACTOR);

  // AVL: one dual-sourced part, single sources, a category-wide fastener source, and a
  // PCB whose only candidate is still under review (no usable source).
  const sup = async (name: string) =>
    (
      await db
        .select({ id: suppliers.id, status: suppliers.status })
        .from(suppliers)
        .where(eq(suppliers.name, name))
    )[0];
  const daehan = await sup(tr('대한정밀(주)'));
  const sejin = await sup(tr('세진사출'));
  const hanbit = await sup(tr('한빛전자부품(주)'));
  const dongyang = await sup(tr('동양스틸'));
  const avl = new AvlService(db);
  const approve = async (
    supplier: { id: string; status: string } | undefined,
    target: { itemId?: string; categoryId?: string },
    terms: Record<string, unknown>,
    approveIt = true,
  ) => {
    if (!supplier) return;
    const e = await avl.upsert({ supplierId: supplier.id, ...target, ...terms } as never, SEED_ACTOR);
    if (approveIt && supplier.status === 'approved')
      await avl.changeStatus(e.id, 'approved', tr('데모 초기 데이터'), SEED_ACTOR);
  };
  await approve(daehan, { itemId: bracket.id }, { priority: 1, sharePct: 100, leadTimeDays: 14, moq: 100 });
  await approve(sejin, { itemId: cover.id }, { priority: 1, sharePct: 100, leadTimeDays: 21, moq: 500 });
  await approve(dongyang, { itemId: steel.id }, { priority: 1, leadTimeDays: 7 });
  const [fst] = await db
    .select({ id: itemCategories.id })
    .from(itemCategories)
    .where(eq(itemCategories.code, 'CP-FST'));
  if (fst) await approve(daehan, { categoryId: fst.id }, { priority: 1, leadTimeDays: 5 });
  await approve(
    hanbit,
    { itemId: pcb.id },
    { priority: 1, leadTimeDays: 30, note: tr('협력사 심사 진행 중') },
    false,
  );
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(bomHeaders);
  logger.info({ boms: n?.n }, 'demo BOM/AVL seeded');
}
