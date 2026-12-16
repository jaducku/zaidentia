import { type Db, itemCategories, items, supplierCategories, suppliers } from '@zaidentia/db';
import { eq, sql } from 'drizzle-orm';
import { seedDemoBomAvl } from '../demo-bom.js';
import { tr } from '../i18n/content.js';
import type { Logger } from '../logger.js';
import { itemPrefix } from '../modules/masterdata/items.service.js';
import { nextNumber } from '../platform/numbering.js';

/**
 * Optional demo starter for evaluation environments (`cli seed --demo`): a handful of suppliers
 * and items with a BOM, skipped when suppliers already exist. The full demo dataset builds on it
 * (`demo/index.ts`).
 */
export async function seedDemo(db: Db, logger: Logger) {
  const [already] = await db.select({ n: sql<number>`count(*)::int` }).from(suppliers);
  if ((already?.n ?? 0) > 0) {
    logger.info('demo master data skipped: suppliers already exist');
    await seedDemoBomAvl(db, logger);
    return;
  }
  const cat = async (code: string) =>
    (await db.select({ id: itemCategories.id }).from(itemCategories).where(eq(itemCategories.code, code)))[0]!
      .id;

  const demoSuppliers = [
    {
      name: tr('대한정밀(주)'),
      bizRegNo: '220-81-62517',
      ceoName: tr('김정밀'),
      status: 'approved' as const,
      grade: 'A',
      cats: ['CP-MCH', 'CP-FST'],
    },
    {
      name: tr('세진사출'),
      bizRegNo: '120-86-27356',
      ceoName: tr('이세진'),
      status: 'approved' as const,
      grade: 'B',
      cats: ['CP-INJ'],
    },
    {
      name: tr('한빛전자부품(주)'),
      bizRegNo: '107-87-11437',
      ceoName: tr('박한빛'),
      status: 'pending' as const,
      grade: null,
      cats: ['CP-ELE', 'CP-PCB'],
    },
    {
      name: tr('동양스틸'),
      bizRegNo: '104-81-53114',
      ceoName: tr('최동양'),
      status: 'approved' as const,
      grade: 'A',
      cats: ['RM-STL'],
    },
    {
      name: tr('미래표면처리'),
      bizRegNo: '138-81-29875',
      ceoName: tr('정미래'),
      status: 'suspended' as const,
      grade: 'C',
      cats: ['SV-PLT'],
    },
  ];
  for (const s of demoSuppliers) {
    const [row] = await db
      .insert(suppliers)
      .values({
        code: await nextNumber(db, 'supplier', { prefix: 'SUP' }),
        name: s.name,
        bizRegNo: s.bizRegNo,
        ceoName: s.ceoName,
        status: s.status,
        grade: s.grade,
      })
      .onConflictDoNothing()
      .returning({ id: suppliers.id });
    if (row) {
      for (const c of s.cats) {
        await db
          .insert(supplierCategories)
          .values({ supplierId: row.id, categoryId: await cat(c) })
          .onConflictDoNothing();
      }
    }
  }
  const demoItems = [
    {
      name: tr('브라켓 하우징'),
      spec: 'AL6061 T6, 120x80x15',
      itemType: 'component' as const,
      cat: 'CP-MCH',
      uom: 'EA',
      drawingNo: 'DWG-1001',
    },
    {
      name: tr('커버 케이스 (사출)'),
      spec: tr('PC+ABS, 블랙'),
      itemType: 'component' as const,
      cat: 'CP-INJ',
      uom: 'EA',
      drawingNo: 'DWG-1002',
    },
    {
      name: tr('육각볼트 M6x20'),
      spec: 'SUS304',
      itemType: 'component' as const,
      cat: 'CP-FST',
      uom: 'EA',
      drawingNo: null,
    },
    {
      name: tr('메인 PCB 어셈블리'),
      spec: tr('4층 FR-4, 100x60'),
      itemType: 'component' as const,
      cat: 'CP-PCB',
      uom: 'EA',
      drawingNo: 'DWG-2001',
    },
    {
      name: tr('냉연강판'),
      spec: 'SPCC 1.2t x 1219 x 2438',
      itemType: 'raw' as const,
      cat: 'RM-STL',
      uom: 'SHEET',
      drawingNo: null,
    },
    {
      name: tr('산업용 제어기 ZC-100'),
      spec: '24VDC, IP54',
      itemType: 'finished' as const,
      cat: 'CP-ELE',
      uom: 'EA',
      drawingNo: 'DWG-9001',
    },
  ];
  for (const i of demoItems) {
    await db
      .insert(items)
      .values({
        code: await nextNumber(db, `item:${i.itemType}`, { prefix: itemPrefix(i.itemType), pad: 7 }),
        name: i.name,
        spec: i.spec,
        itemType: i.itemType,
        categoryId: await cat(i.cat),
        uom: i.uom,
        drawingNo: i.drawingNo,
      })
      .onConflictDoNothing();
  }
  logger.info('demo data seeded');
  await seedDemoBomAvl(db, logger);
}
