import { sql } from 'drizzle-orm';
import { index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { id } from './_common.js';
import { outboundMessages } from './onboarding.js';
import { users } from './platform.js';

/**
 * In-app notifications (ADR-0018). Every message sent to a known user (internal or supplier
 * portal) is kept here, whether or not it is also e-mailed.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    topic: text().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    relatedType: text(),
    relatedId: uuid(),
    /** immediate: e-mailed at once; digest: waits for the daily summary; off / none: not e-mailed. */
    email: text({ enum: ['immediate', 'digest', 'off', 'none'] }).notNull(),
    messageId: uuid().references(() => outboundMessages.id, { onDelete: 'set null' }),
    digestedAt: timestamp({ withTimezone: true }),
    readAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notifications_user_idx').on(t.userId, t.createdAt),
    index('notifications_unread_idx').on(t.userId).where(sql`${t.readAt} is null`),
    index('notifications_digest_idx')
      .on(t.userId)
      .where(sql`${t.email} = 'digest' and ${t.digestedAt} is null`),
  ],
);

/** E-mail mode per user and topic; a missing row means `immediate`. */
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    topic: text().notNull(),
    email: text({ enum: ['immediate', 'digest', 'off'] }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.topic] })],
);
