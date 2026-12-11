import { auditEvents, type DbOrTx } from '@zaidentia/db';
import { desc, sql } from 'drizzle-orm';
import { canonicalJson, sha256Hex } from './crypto.js';

export type AuditChannel = (typeof auditEvents.$inferInsert)['channel'];

export interface AuditEntry {
  channel: AuditChannel;
  actorType: 'user' | 'supplier' | 'system';
  actorUserId?: string | null;
  clientId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  outcome?: 'success' | 'failure' | 'denied';
  summary?: string | null;
  data?: Record<string, unknown> | null;
  ip?: string | null;
  requestId?: string | null;
}

// Arbitrary constant; serializes chain appends across processes.
const AUDIT_CHAIN_LOCK = 7_310_001;

/**
 * Append an audit event to the hash chain. Must run inside a transaction so the
 * advisory lock is held until commit; pass the business transaction when the event
 * describes a data change so both commit (or roll back) together.
 */
export async function appendAudit(tx: DbOrTx, entry: AuditEntry): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK})`);
  const [last] = await tx
    .select({ hash: auditEvents.hash })
    .from(auditEvents)
    .orderBy(desc(auditEvents.id))
    .limit(1);
  const prevHash = last?.hash ?? null;
  const occurredAt = new Date();
  const body = {
    occurredAt: occurredAt.toISOString(),
    channel: entry.channel,
    actorType: entry.actorType,
    actorUserId: entry.actorUserId ?? null,
    clientId: entry.clientId ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    outcome: entry.outcome ?? 'success',
    summary: entry.summary ?? null,
    data: entry.data ?? null,
  };
  const hash = sha256Hex(`${prevHash ?? ''}|${canonicalJson(body)}`);
  await tx.insert(auditEvents).values({
    ...body,
    occurredAt,
    ip: entry.ip ?? null,
    requestId: entry.requestId ?? null,
    prevHash,
    hash,
  });
}

/** Records an event in its own transaction (or a savepoint when given a transaction). */
export async function recordAudit(db: DbOrTx, entry: AuditEntry): Promise<void> {
  await db.transaction((tx) => appendAudit(tx, entry));
}

export interface ChainVerification {
  ok: boolean;
  checked: number;
  brokenAtId?: number;
}

/** Re-computes the chain. Used by the console's integrity check. */
export async function verifyAuditChain(db: DbOrTx, batchSize = 1000): Promise<ChainVerification> {
  let prevHash: string | null = null;
  let lastId = 0;
  let checked = 0;
  for (;;) {
    const rows = await db
      .select()
      .from(auditEvents)
      .where(sql`${auditEvents.id} > ${lastId}`)
      .orderBy(auditEvents.id)
      .limit(batchSize);
    if (rows.length === 0) return { ok: true, checked };
    for (const row of rows) {
      const body = {
        occurredAt: row.occurredAt.toISOString(),
        channel: row.channel,
        actorType: row.actorType,
        actorUserId: row.actorUserId,
        clientId: row.clientId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        outcome: row.outcome,
        summary: row.summary,
        data: row.data,
      };
      const expected = sha256Hex(`${prevHash ?? ''}|${canonicalJson(body)}`);
      if (row.prevHash !== prevHash || row.hash !== expected) {
        return { ok: false, checked, brokenAtId: row.id };
      }
      prevHash = row.hash;
      lastId = row.id;
      checked++;
    }
  }
}
