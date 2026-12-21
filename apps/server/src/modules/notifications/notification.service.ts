import { type Db, notificationPreferences, notifications, outboundMessages, users } from '@zaidentia/db';
import {
  DIGEST_HOUR,
  EMAIL_MODE_LABELS,
  type EmailMode,
  NOTIFICATION_RETENTION_DAYS,
  NOTIFICATION_TOPIC_LABELS,
  NOTIFICATION_TOPICS,
  type NotificationListInput,
  type NotificationMarkReadInput,
  type NotificationPreferencesSetInput,
  type NotificationTopic,
  type OutboxListInput,
  SUPPLIER_NOTIFICATION_TOPICS,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, count, desc, eq, ilike, inArray, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, notFound } from '../../platform/errors.js';
import { localeOr, runWithLocale } from '../../platform/i18n.js';
import { type Actor, requirePermission } from '../actor.js';

export interface NotificationView {
  id: string;
  topic: NotificationTopic;
  topicLabel: string;
  title: string;
  body: string;
  relatedType: string | null;
  relatedId: string | null;
  email: 'immediate' | 'digest' | 'off' | 'none';
  read: boolean;
  createdAt: string;
}

export interface PreferenceView {
  topic: NotificationTopic;
  label: string;
  email: EmailMode;
  emailLabel: string;
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
}

/** The digest cut-off of the Korean day that contains `now`: today at DIGEST_HOUR (KST). */
export function digestCutoff(now: Date): Date {
  const day = new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(`${day}T${String(DIGEST_HOUR).padStart(2, '0')}:00:00+09:00`);
}

/**
 * The user's own notifications and e-mail preferences, the daily digest and the outbox view
 * for administrators (ADR-0018). Notifications are created by `queueMail`.
 */
export class NotificationService {
  constructor(private readonly db: Db) {}

  private me(actor: Actor): string {
    if (!actor.userId) throw forbidden(t`로그인한 사용자만 알림을 볼 수 있습니다.`);
    return actor.userId;
  }

  private topicsFor(actor: Actor): readonly NotificationTopic[] {
    return actor.supplierId ? SUPPLIER_NOTIFICATION_TOPICS : NOTIFICATION_TOPICS;
  }

  async list(input: NotificationListInput, actor: Actor) {
    const userId = this.me(actor);
    const conds: SQL[] = [eq(notifications.userId, userId)];
    if (input.unreadOnly) conds.push(isNull(notifications.readAt));
    const topics = [input.topic ?? []].flat();
    if (topics.length) conds.push(inArray(notifications.topic, topics));
    if (input.before) conds.push(lt(notifications.createdAt, new Date(input.before)));
    const rows = await this.db
      .select()
      .from(notifications)
      .where(and(...conds))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(input.limit + 1);
    const more = rows.length > input.limit;
    const items: NotificationView[] = rows.slice(0, input.limit).map((r) => ({
      id: r.id,
      topic: r.topic as NotificationTopic,
      topicLabel: NOTIFICATION_TOPIC_LABELS[r.topic as NotificationTopic] ?? r.topic,
      title: r.title,
      body: r.body,
      relatedType: r.relatedType,
      relatedId: r.relatedId,
      email: r.email,
      read: r.readAt !== null,
      createdAt: r.createdAt.toISOString(),
    }));
    return {
      items,
      unread: await this.unreadCount(actor),
      next: more ? items.at(-1)!.createdAt : null,
    };
  }

  async unreadCount(actor: Actor): Promise<number> {
    const userId = this.me(actor);
    const [row] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return row?.n ?? 0;
  }

  /** Marks the caller's own notifications read; ids of other users are ignored. */
  async markRead(input: NotificationMarkReadInput, actor: Actor) {
    const userId = this.me(actor);
    const conds: SQL[] = [eq(notifications.userId, userId), isNull(notifications.readAt)];
    if (!input.all) conds.push(inArray(notifications.id, input.ids ?? []));
    const rows = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(...conds))
      .returning({ id: notifications.id });
    return { marked: rows.length, unread: await this.unreadCount(actor) };
  }

  async preferences(actor: Actor): Promise<PreferenceView[]> {
    const userId = this.me(actor);
    const rows = await this.db
      .select()
      .from(notificationPreferences)
      .where(eq(notificationPreferences.userId, userId));
    const set = new Map(rows.map((r) => [r.topic, r.email]));
    return this.topicsFor(actor).map((topic) => {
      const email = set.get(topic) ?? 'immediate';
      return { topic, label: NOTIFICATION_TOPIC_LABELS[topic], email, emailLabel: EMAIL_MODE_LABELS[email] };
    });
  }

  async setPreferences(input: NotificationPreferencesSetInput, actor: Actor): Promise<PreferenceView[]> {
    const userId = this.me(actor);
    const allowed = new Set(this.topicsFor(actor));
    for (const p of input.preferences) {
      if (!allowed.has(p.topic)) {
        throw new DomainError(
          'VALIDATION',
          t`'${NOTIFICATION_TOPIC_LABELS[p.topic]}' 알림은 설정할 수 없습니다.`,
        );
      }
    }
    await this.db.transaction(async (tx) => {
      for (const p of input.preferences) {
        await tx
          .insert(notificationPreferences)
          .values({ userId, topic: p.topic, email: p.email })
          .onConflictDoUpdate({
            target: [notificationPreferences.userId, notificationPreferences.topic],
            set: { email: p.email, updatedAt: new Date() },
          });
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'notification.preferences.set',
        entityType: 'user',
        entityId: userId,
        summary: t`알림 메일 설정: ${input.preferences
          .map((p) => `${NOTIFICATION_TOPIC_LABELS[p.topic]} ${EMAIL_MODE_LABELS[p.email]}`)
          .join(', ')}`,
      });
    });
    return this.preferences(actor);
  }

  // ---------------------------------------------------------------- worker

  /**
   * Sends each user one summary of the notifications they asked to receive as a digest.
   * Runs hourly; from DIGEST_HOUR (KST) it sends what arrived before today's cut-off, so a
   * user gets at most one digest a day. Rows are locked, so concurrent runs do not double-send.
   */
  async sendDigests(now = new Date()): Promise<{ users: number; notifications: number }> {
    const cutoff = digestCutoff(now);
    if (now < cutoff) return { users: 0, notifications: 0 };
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: notifications.id,
          userId: notifications.userId,
          topic: notifications.topic,
          title: notifications.title,
          createdAt: notifications.createdAt,
        })
        .from(notifications)
        .where(
          and(
            eq(notifications.email, 'digest'),
            isNull(notifications.digestedAt),
            lt(notifications.createdAt, cutoff),
          ),
        )
        .orderBy(notifications.userId, notifications.createdAt)
        .for('update', { skipLocked: true });
      if (!rows.length) return { users: 0, notifications: 0 };
      const byUser = groupBy(rows, (r) => r.userId);
      const people = await tx
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          type: users.userType,
          status: users.status,
          locale: users.locale,
        })
        .from(users)
        .where(inArray(users.id, [...byUser.keys()]));
      const day = new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
      let sent = 0;
      for (const u of people) {
        const list = byUser.get(u.id) ?? [];
        if (u.status !== 'active' || !list.length) continue;
        const sections = groupBy(list, (r) => r.topic);
        // The digest is sent by a background job: render it in the recipient's language.
        const { subject, body } = runWithLocale(localeOr(u.locale), () => ({
          subject: t`[SRM 알림 요약] ${day} · ${list.length}건`,
          body:
            `${t`${u.name}님, 지난 하루 동안의 SRM 알림 ${list.length}건입니다.`}\n\n` +
            [...sections.entries()]
              .map(
                ([topic, items]) =>
                  `■ ${NOTIFICATION_TOPIC_LABELS[topic as NotificationTopic] ?? topic} (${items.length})\n` +
                  items.map((i) => `- ${i.title}`).join('\n'),
              )
              .join('\n\n') +
            '\n\n' +
            (u.type === 'supplier'
              ? t`자세한 내용은 협력사 포털의 알림함에서 확인하세요.`
              : t`Claude 또는 ChatGPT에서 "내 알림 보여줘"라고 요청해 확인하세요.`) +
            `\n${t`수신 방식은 알림 설정에서 바꿀 수 있습니다.`}`,
        }));
        await tx.insert(outboundMessages).values({
          toAddress: u.email,
          subject,
          body,
          relatedType: 'notification_digest',
          relatedId: u.id,
        });
        sent++;
      }
      await tx
        .update(notifications)
        .set({ digestedAt: now })
        .where(
          inArray(
            notifications.id,
            rows.map((r) => r.id),
          ),
        );
      return { users: sent, notifications: rows.length };
    });
  }

  /** Deletes read notifications past the retention period. */
  async purge(now = new Date()): Promise<number> {
    const limit = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const rows = await this.db
      .delete(notifications)
      .where(and(lt(notifications.createdAt, limit), sql`${notifications.readAt} is not null`))
      .returning({ id: notifications.id });
    return rows.length;
  }

  // ---------------------------------------------------------------- console: outbox

  async outbox(input: OutboxListInput, actor: Actor) {
    requirePermission(actor, 'admin:system');
    const conds: SQL[] = [];
    if (input.status) conds.push(eq(outboundMessages.status, input.status));
    if (input.q) {
      const like = `%${input.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(or(ilike(outboundMessages.toAddress, like), ilike(outboundMessages.subject, like))!);
    }
    const where = conds.length ? and(...conds) : undefined;
    const [rows, totals, byStatus] = await Promise.all([
      this.db
        .select({
          id: outboundMessages.id,
          to: outboundMessages.toAddress,
          subject: outboundMessages.subject,
          status: outboundMessages.status,
          attempts: outboundMessages.attempts,
          lastError: outboundMessages.lastError,
          relatedType: outboundMessages.relatedType,
          createdAt: outboundMessages.createdAt,
          sentAt: outboundMessages.sentAt,
        })
        .from(outboundMessages)
        .where(where)
        .orderBy(desc(outboundMessages.createdAt), desc(outboundMessages.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ n: count() }).from(outboundMessages).where(where),
      this.db
        .select({ status: outboundMessages.status, n: count() })
        .from(outboundMessages)
        .groupBy(outboundMessages.status),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        sentAt: r.sentAt?.toISOString() ?? null,
      })),
      total: totals[0]?.n ?? 0,
      page: input.page,
      pageSize: input.pageSize,
      counts: Object.fromEntries(byStatus.map((r) => [r.status, r.n])) as Record<string, number>,
    };
  }

  /** Puts a failed or undelivered message back in the queue (e.g. after SMTP was fixed). */
  async retry(id: string, actor: Actor) {
    requirePermission(actor, 'admin:system');
    return this.db.transaction(async (tx) => {
      const [m] = await tx.select().from(outboundMessages).where(eq(outboundMessages.id, id)).for('update');
      if (!m) throw notFound(t`메일`, id);
      if (m.status !== 'failed' && m.status !== 'not_configured') {
        throw new DomainError('INVALID_STATE', t`실패했거나 발송되지 않은 메일만 다시 보낼 수 있습니다.`);
      }
      await tx
        .update(outboundMessages)
        .set({ status: 'queued', attempts: 0, lastError: null })
        .where(eq(outboundMessages.id, id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'mail.retry',
        entityType: 'outbound_message',
        entityId: id,
        summary: t`메일 재발송: ${m.toAddress} · ${m.subject}`,
      });
      return { id, status: 'queued' as const };
    });
  }
}
