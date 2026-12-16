import { type Db, roles, userRoles, users } from '@zaidentia/db';
import { isPermission, type Permission } from '@zaidentia/shared';
import { isLocale, type Locale } from '@zaidentia/shared/i18n';
import { eq } from 'drizzle-orm';
import { defaultLocale } from '../platform/i18n.js';

export interface Principal {
  userId: string;
  email: string;
  name: string;
  userType: 'internal' | 'supplier';
  supplierId: string | null;
  /** Preferred language (ADR-0027). */
  locale: Locale;
  roles: string[];
  permissions: ReadonlySet<Permission>;
}

export async function loadPrincipal(db: Db, userId: string): Promise<Principal | null> {
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      userType: users.userType,
      supplierId: users.supplierId,
      status: users.status,
      locale: users.locale,
      roleCode: roles.code,
      permissions: roles.permissions,
    })
    .from(users)
    .leftJoin(userRoles, eq(userRoles.userId, users.id))
    .leftJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(users.id, userId));
  const first = rows[0];
  if (first?.status !== 'active') return null;
  const perms = new Set<Permission>();
  const roleCodes: string[] = [];
  for (const row of rows) {
    if (row.roleCode) roleCodes.push(row.roleCode);
    for (const p of row.permissions ?? []) if (isPermission(p)) perms.add(p);
  }
  return {
    userId: first.id,
    email: first.email,
    name: first.name,
    userType: first.userType,
    supplierId: first.supplierId,
    locale: isLocale(first.locale) ? first.locale : defaultLocale(),
    roles: roleCodes,
    permissions: perms,
  };
}

export function hasPermission(principal: Principal, permission: Permission): boolean {
  return principal.permissions.has(permission);
}
