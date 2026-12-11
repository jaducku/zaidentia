import { type DbOrTx, numberSequences } from '@zaidentia/db';
import { sql } from 'drizzle-orm';

/**
 * Atomically allocate the next document number for a sequence.
 * `period` lets sequences reset yearly (e.g. RFQ-2026-00001).
 */
export async function nextNumber(
  db: DbOrTx,
  code: string,
  opts: { prefix: string; period?: string; pad?: number },
): Promise<string> {
  const period = opts.period ?? '';
  const [row] = await db
    .insert(numberSequences)
    .values({ code, period, nextValue: 2 })
    .onConflictDoUpdate({
      target: [numberSequences.code, numberSequences.period],
      set: { nextValue: sql`${numberSequences.nextValue} + 1` },
    })
    .returning({ value: sql<number>`${numberSequences.nextValue} - 1` });
  const value = String(row!.value).padStart(opts.pad ?? 6, '0');
  return period ? `${opts.prefix}-${period}-${value}` : `${opts.prefix}-${value}`;
}
