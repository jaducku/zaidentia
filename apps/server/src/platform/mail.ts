import { type DbOrTx, outboundMessages } from '@zaidentia/db';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import type { Logger } from '../logger.js';

export interface MailMessage {
  to: string;
  subject: string;
  body: string;
  relatedType?: string;
  relatedId?: string;
}

/** Queues an e-mail in the outbox (inside the caller's transaction); the worker delivers it. */
export async function queueMail(tx: DbOrTx, message: MailMessage): Promise<string> {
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
