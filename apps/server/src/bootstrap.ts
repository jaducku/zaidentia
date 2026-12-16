import {
  currencies,
  type Db,
  itemCategories,
  items,
  paymentTerms,
  roles,
  supplierCategories,
  suppliers,
  uoms,
  userRoles,
  users,
} from '@zaidentia/db';
import { SYSTEM_ROLES } from '@zaidentia/shared';
import { msg, t } from '@zaidentia/shared/i18n';
import { eq, sql } from 'drizzle-orm';
import type { AppConfig } from './config.js';
import { seedDemoBomAvl } from './demo-bom.js';
import type { Logger } from './logger.js';
import { seedApprovalPolicies } from './modules/approvals/approval.service.js';
import { seedContractLibrary } from './modules/contracts/library.js';
import { seedEvaluationLibrary } from './modules/evaluation/library.js';
import { itemPrefix } from './modules/masterdata/items.service.js';
import { seedEsgLibrary } from './modules/risk/library.js';
import { recordAudit } from './platform/audit.js';
import { nextNumber } from './platform/numbering.js';

const CURRENCIES = [
  { code: 'KRW', name: msg('대한민국 원'), decimals: 0 },
  { code: 'USD', name: msg('미국 달러'), decimals: 2 },
  { code: 'EUR', name: msg('유로'), decimals: 2 },
  { code: 'JPY', name: msg('일본 엔'), decimals: 0 },
  { code: 'CNY', name: msg('중국 위안'), decimals: 2 },
];

const UOMS = [
  { code: 'EA', name: msg('개'), dimension: 'count' as const },
  { code: 'SET', name: msg('세트'), dimension: 'count' as const },
  { code: 'BOX', name: msg('박스'), dimension: 'count' as const },
  { code: 'ROLL', name: msg('롤'), dimension: 'count' as const },
  { code: 'SHEET', name: msg('장'), dimension: 'count' as const },
  { code: 'KG', name: msg('킬로그램'), dimension: 'mass' as const },
  { code: 'G', name: msg('그램'), dimension: 'mass' as const },
  { code: 'TON', name: msg('톤'), dimension: 'mass' as const },
  { code: 'M', name: msg('미터'), dimension: 'length' as const },
  { code: 'MM', name: msg('밀리미터'), dimension: 'length' as const },
  { code: 'M2', name: msg('제곱미터'), dimension: 'area' as const },
  { code: 'L', name: msg('리터'), dimension: 'volume' as const },
  { code: 'HR', name: msg('시간'), dimension: 'time' as const },
];

const PAYMENT_TERMS = [
  { code: 'NET30', name: msg('월말 마감 30일'), days: 30 },
  { code: 'NET60', name: msg('월말 마감 60일'), days: 60 },
  { code: 'CASH', name: msg('현금 즉시'), days: 0 },
];

/** Manufacturing-oriented default category tree (customers adjust in the console). */
const CATEGORIES: Array<{ code: string; name: string; parent?: string }> = [
  { code: 'RM', name: msg('원자재') },
  { code: 'RM-STL', name: msg('철강'), parent: 'RM' },
  { code: 'RM-NFM', name: msg('비철금속'), parent: 'RM' },
  { code: 'RM-RSN', name: msg('수지/플라스틱'), parent: 'RM' },
  { code: 'CP', name: msg('부품') },
  { code: 'CP-MCH', name: msg('기구/가공품'), parent: 'CP' },
  { code: 'CP-INJ', name: msg('사출품'), parent: 'CP' },
  { code: 'CP-ELE', name: msg('전장/전자부품'), parent: 'CP' },
  { code: 'CP-FST', name: msg('체결부품'), parent: 'CP' },
  { code: 'CP-PCB', name: 'PCB/PBA', parent: 'CP' },
  { code: 'SV', name: msg('외주가공/용역') },
  { code: 'SV-PLT', name: msg('도금/표면처리'), parent: 'SV' },
  { code: 'SV-HTT', name: msg('열처리'), parent: 'SV' },
  { code: 'MRO', name: msg('MRO/소모품') },
  { code: 'PKG', name: msg('포장재') },
];

/** Idempotent first-boot initialisation: reference data, system roles, initial admin. */
export async function bootstrap(
  db: Db,
  config: Pick<AppConfig, 'INITIAL_ADMIN_EMAIL' | 'INITIAL_ADMIN_NAME'>,
  logger: Logger,
) {
  await db.insert(currencies).values(CURRENCIES).onConflictDoNothing();
  await db.insert(uoms).values(UOMS).onConflictDoNothing();
  await db.insert(paymentTerms).values(PAYMENT_TERMS).onConflictDoNothing();

  for (const c of CATEGORIES) {
    const parentId = c.parent
      ? (
          await db
            .select({ id: itemCategories.id })
            .from(itemCategories)
            .where(eq(itemCategories.code, c.parent))
        )[0]?.id
      : undefined;
    await db
      .insert(itemCategories)
      .values({ code: c.code, name: c.name, parentId, level: c.parent ? 2 : 1 })
      .onConflictDoNothing();
  }

  // System roles: keep permissions in sync with the product definition.
  for (const r of SYSTEM_ROLES) {
    await db
      .insert(roles)
      .values({
        code: r.code,
        name: r.name,
        description: r.description,
        permissions: r.permissions,
        isSystem: true,
      })
      .onConflictDoUpdate({
        target: roles.code,
        set: { permissions: r.permissions, name: r.name, description: r.description, isSystem: true },
      });
  }
  await seedApprovalPolicies(db);
  await seedContractLibrary(db);
  await seedEvaluationLibrary(db);
  await seedEsgLibrary(db);

  if (config.INITIAL_ADMIN_EMAIL) {
    const email = config.INITIAL_ADMIN_EMAIL.toLowerCase();
    const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
    if (!existing) {
      const [admin] = await db
        .insert(users)
        .values({ email, name: config.INITIAL_ADMIN_NAME, userType: 'internal' })
        .returning();
      const adminRoles = await db
        .select({ id: roles.id })
        .from(roles)
        .where(sql`${roles.code} in ('system_admin', 'purchasing_manager')`);
      if (adminRoles.length) {
        await db.insert(userRoles).values(adminRoles.map((r) => ({ userId: admin!.id, roleId: r.id })));
      }
      await recordAudit(db, {
        channel: 'system',
        actorType: 'system',
        action: 'bootstrap.admin.create',
        entityType: 'user',
        entityId: admin!.id,
        summary: t`초기 관리자 등록: ${email}`,
      });
      logger.info({ email }, 'initial administrator created');
    }
  }
}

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
      name: '대한정밀(주)', // i18n-ignore: demo record (data)
      bizRegNo: '220-81-62517',
      ceoName: '김정밀', // i18n-ignore: demo record (data)
      status: 'approved' as const,
      grade: 'A',
      cats: ['CP-MCH', 'CP-FST'],
    },
    {
      name: '세진사출', // i18n-ignore: demo record (data)
      bizRegNo: '120-86-27356',
      ceoName: '이세진', // i18n-ignore: demo record (data)
      status: 'approved' as const,
      grade: 'B',
      cats: ['CP-INJ'],
    },
    {
      name: '한빛전자부품(주)', // i18n-ignore: demo record (data)
      bizRegNo: '107-87-11437',
      ceoName: '박한빛', // i18n-ignore: demo record (data)
      status: 'pending' as const,
      grade: null,
      cats: ['CP-ELE', 'CP-PCB'],
    },
    {
      name: '동양스틸', // i18n-ignore: demo record (data)
      bizRegNo: '104-81-53114',
      ceoName: '최동양', // i18n-ignore: demo record (data)
      status: 'approved' as const,
      grade: 'A',
      cats: ['RM-STL'],
    },
    {
      name: '미래표면처리', // i18n-ignore: demo record (data)
      bizRegNo: '138-81-29875',
      ceoName: '정미래', // i18n-ignore: demo record (data)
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
      name: '브라켓 하우징', // i18n-ignore: demo record (data)
      spec: 'AL6061 T6, 120x80x15',
      itemType: 'component' as const,
      cat: 'CP-MCH',
      uom: 'EA',
      drawingNo: 'DWG-1001',
    },
    {
      name: '커버 케이스 (사출)', // i18n-ignore: demo record (data)
      spec: 'PC+ABS, 블랙', // i18n-ignore: demo record (data)
      itemType: 'component' as const,
      cat: 'CP-INJ',
      uom: 'EA',
      drawingNo: 'DWG-1002',
    },
    {
      name: '육각볼트 M6x20', // i18n-ignore: demo record (data)
      spec: 'SUS304',
      itemType: 'component' as const,
      cat: 'CP-FST',
      uom: 'EA',
      drawingNo: null,
    },
    {
      name: '메인 PCB 어셈블리', // i18n-ignore: demo record (data)
      spec: '4층 FR-4, 100x60', // i18n-ignore: demo record (data)
      itemType: 'component' as const,
      cat: 'CP-PCB',
      uom: 'EA',
      drawingNo: 'DWG-2001',
    },
    {
      name: '냉연강판', // i18n-ignore: demo record (data)
      spec: 'SPCC 1.2t x 1219 x 2438',
      itemType: 'raw' as const,
      cat: 'RM-STL',
      uom: 'SHEET',
      drawingNo: null,
    },
    {
      name: '산업용 제어기 ZC-100', // i18n-ignore: demo record (data)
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
