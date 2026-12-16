import {
  currencies,
  type Db,
  itemCategories,
  paymentTerms,
  roles,
  uoms,
  userRoles,
  users,
} from '@zaidentia/db';
import { SYSTEM_ROLES } from '@zaidentia/shared';
import { msg, t, tr } from '@zaidentia/shared/i18n';
import { eq, sql } from 'drizzle-orm';
import type { AppConfig } from './config.js';

import type { Logger } from './logger.js';
import { seedApprovalPolicies } from './modules/approvals/approval.service.js';
import { seedContractLibrary } from './modules/contracts/library.js';
import { seedEvaluationLibrary } from './modules/evaluation/library.js';
import { seedEsgLibrary } from './modules/risk/library.js';
import { recordAudit } from './platform/audit.js';
import { defaultLocale } from './platform/i18n.js';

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
  // Reference names are stored in the installation's language (the current locale at startup).
  const named = <T extends { name: string }>(rows: T[]) => rows.map((r) => ({ ...r, name: tr(r.name) }));
  await db.insert(currencies).values(named(CURRENCIES)).onConflictDoNothing();
  await db.insert(uoms).values(named(UOMS)).onConflictDoNothing();
  await db.insert(paymentTerms).values(named(PAYMENT_TERMS)).onConflictDoNothing();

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
      .values({ code: c.code, name: tr(c.name), parentId, level: c.parent ? 2 : 1 })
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
        .values({ email, name: config.INITIAL_ADMIN_NAME, userType: 'internal', locale: defaultLocale() })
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

/** Base demo starter (cli seed --demo), kept here for its callers. */
export { seedDemo } from './demo/base.js';
