import { type Db, type DbOrTx, users } from '@zaidentia/db';
import { LOCALE_NAMES, type Locale } from '@zaidentia/shared/i18n';
import { eq } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import type { Actor } from '../actor.js';

/**
 * Personal preferences of the signed-in account (ADR-0027). Each person sets their own:
 * MCP (`srm_preferences_set`), the admin console and the supplier portal all write here.
 */
export async function setUserLocale(db: DbOrTx, actor: Actor, locale: Locale): Promise<void> {
  const userId = actor.userId;
  if (!userId) return;
  await db.transaction(async (tx) => {
    const [before] = await tx.select({ locale: users.locale }).from(users).where(eq(users.id, userId));
    if (before?.locale === locale) return;
    await tx.update(users).set({ locale, updatedAt: new Date() }).where(eq(users.id, userId));
    await appendAudit(tx, {
      ...actor.audit,
      action: 'user.locale_change',
      entityType: 'user',
      entityId: userId,
      summary: `Language: ${before?.locale ?? '-'} → ${locale} (${LOCALE_NAMES[locale]})`,
      data: { from: before?.locale ?? null, to: locale },
    });
  });
}

export class AccountService {
  constructor(private readonly db: Db) {}

  async locale(userId: string): Promise<Locale | null> {
    const [row] = await this.db.select({ locale: users.locale }).from(users).where(eq(users.id, userId));
    return (row?.locale as Locale | undefined) ?? null;
  }

  setLocale(actor: Actor, locale: Locale): Promise<void> {
    return setUserLocale(this.db, actor, locale);
  }
}
