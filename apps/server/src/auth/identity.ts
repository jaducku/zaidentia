import { type Db, users } from '@zaidentia/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

export interface IdentityClaims {
  sub: string;
  email?: string | undefined;
  emailVerified?: boolean | undefined;
  /** Okta puts the login (email) in `sub` for workforce users; used as an email fallback. */
}

export type ResolveResult =
  | { ok: true; userId: string; userType: 'internal' | 'supplier' }
  | { ok: false; reason: 'not_provisioned' | 'disabled' };

/**
 * Maps an IdP identity to an SRM user. Users are provisioned in SRM (with roles) by an
 * administrator; on first login the IdP subject is linked through the verified email.
 */
export async function resolveUser(db: Db, claims: IdentityClaims): Promise<ResolveResult> {
  const [bySub] = await db.select().from(users).where(eq(users.idpSubject, claims.sub)).limit(1);
  let user = bySub;

  if (!user) {
    const email = claims.email ?? (claims.sub.includes('@') ? claims.sub : undefined);
    if (!email || claims.emailVerified === false) return { ok: false, reason: 'not_provisioned' };
    const [byEmail] = await db
      .update(users)
      .set({ idpSubject: claims.sub })
      .where(and(sql`lower(${users.email}) = ${email.toLowerCase()}`, isNull(users.idpSubject)))
      .returning();
    user = byEmail;
  }

  if (!user) return { ok: false, reason: 'not_provisioned' };
  if (user.status !== 'active') return { ok: false, reason: 'disabled' };
  return { ok: true, userId: user.id, userType: user.userType };
}

export async function touchLastLogin(db: Db, userId: string): Promise<void> {
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
}
