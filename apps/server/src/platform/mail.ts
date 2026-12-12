import { type DbOrTx, notificationPreferences, notifications, outboundMessages, users } from '@zaidentia/db';
import type { EmailMode, NotificationTopic } from '@zaidentia/shared';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import type { Logger } from '../logger.js';

export interface MailMessage {
  to: string;
  subject: string;
  body: string;
  relatedType?: string;
  relatedId?: string;
}

/** The notification topic of a message, from what it is about (ADR-0018). */
export function topicOf(relatedType: string | undefined | null): NotificationTopic {
  switch (relatedType) {
    case 'approval':
    case 'approval_delegation':
      return 'approval';
    case 'rfx':
    case 'auction':
      return 'sourcing';
    case 'contract':
      return 'contract';
    case 'purchase_order':
      return 'order';
    case 'ncr':
    case 'ppap':
    case 'inspection_lot':
      return 'quality';
    case 'evaluation_cycle':
    case 'evaluation_scorecard':
    case 'car':
      return 'performance';
    case 'supplier_document':
    case 'supplier_application':
    case 'supplier_invitation':
      return 'onboarding';
    case 'esg_response':
    case 'supplier':
    case 'risk_event':
      return 'risk';
    default:
      return 'general';
  }
}

async function insertOutbound(tx: DbOrTx, message: MailMessage): Promise<string> {
  const [row] = await tx
    .insert(outboundMessages)
    .values({
      toAddress: message.to,
      subject: message.subject,
      body: message.body,
      relatedType: message.relatedType,
      relatedId: message.relatedId,
    })
    .returning({ id: outboundMessages.id });
  return row!.id;
}

/**
 * Sends a message inside the caller's transaction, so a rollback leaves nothing behind.
 *
 * - A recipient who is an active SRM user (internal or supplier portal) always gets an in-app
 *   notification. Whether it is also e-mailed follows their preference for the topic:
 *   at once (the default), in the daily digest, or not at all.
 * - Anyone else (an invited company without an account) is e-mailed.
 *
 * Returns the outbox id when an e-mail was queued.
 */
export async function queueMail(tx: DbOrTx, message: MailMessage): Promise<string | null> {
  const [user] = await tx
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(sql`lower(${users.email}) = lower(${message.to})`)
    .limit(1);
  if (user?.status !== 'active') return insertOutbound(tx, message);

  const topic = topicOf(message.relatedType);
  const [pref] = await tx
    .select({ email: notificationPreferences.email })
    .from(notificationPreferences)
    .where(and(eq(notificationPreferences.userId, user.id), eq(notificationPreferences.topic, topic)));
  const mode: EmailMode = pref?.email ?? 'immediate';
  const messageId = mode === 'immediate' ? await insertOutbound(tx, message) : null;
  await tx.insert(notifications).values({
    userId: user.id,
    topic,
    title: message.subject,
    body: message.body,
    relatedType: message.relatedType,
    relatedId: message.relatedId,
    email: mode,
    messageId,
  });
  return messageId;
}

export interface MailTransport {
  send(message: { from: string; to: string; subject: string; text: string }): Promise<void>;
}

const MAX_ATTEMPTS = 5;

/**
 * Delivers queued messages. Without a transport (no SMTP configured) messages are marked
 * `not_configured`, so the people who need the content (e.g. an invitation link) get it from
 * the screen that created it instead.
 */
export async function deliverQueuedMail(
  db: DbOrTx,
  transport: MailTransport | null,
  from: string,
  logger: Logger,
  batch = 50,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const out = { sent: 0, failed: 0, skipped: 0 };
  const rows = await db
    .select()
    .from(outboundMessages)
    .where(and(eq(outboundMessages.status, 'queued'), lt(outboundMessages.attempts, MAX_ATTEMPTS)))
    .orderBy(asc(outboundMessages.createdAt))
    .limit(batch)
    .for('update', { skipLocked: true });
  for (const m of rows) {
    if (!transport) {
      await db
        .update(outboundMessages)
        .set({ status: 'not_configured' })
        .where(eq(outboundMessages.id, m.id));
      out.skipped++;
      continue;
    }
    try {
      await transport.send({ from, to: m.toAddress, subject: m.subject, text: m.body });
      await db
        .update(outboundMessages)
        .set({ status: 'sent', sentAt: new Date(), attempts: sql`${outboundMessages.attempts} + 1` })
        .where(eq(outboundMessages.id, m.id));
      out.sent++;
    } catch (err) {
      const attempts = m.attempts + 1;
      await db
        .update(outboundMessages)
        .set({
          attempts,
          lastError: (err as Error).message.slice(0, 500),
          status: attempts >= MAX_ATTEMPTS ? 'failed' : 'queued',
        })
        .where(eq(outboundMessages.id, m.id));
      logger.warn({ err, messageId: m.id, attempts }, 'mail delivery failed');
      out.failed++;
    }
  }
  return out;
}
