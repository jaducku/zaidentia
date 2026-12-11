import { index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps } from './_common.js';
import { users } from './platform.js';

/**
 * Bulk import batches (Excel/CSV or rows handed over by the model). A batch is validated
 * first (dry run: `validated`), reviewed by a person in the MCP App view, then committed
 * in one transaction. Rows and the validation report are kept for the audit trail.
 */
export const importBatches = pgTable(
  'import_batches',
  {
    id: id(),
    code: text().notNull().unique(),
    kind: text({ enum: ['suppliers', 'items', 'bom'] }).notNull(),
    status: text({ enum: ['validated', 'committed', 'discarded'] })
      .notNull()
      .default('validated'),
    source: text({ enum: ['file', 'rows'] }).notNull(),
    fileName: text(),
    fileSha256: text(),
    /** Rows as read, keyed by column key, with their sheet row number. */
    rows: jsonb().$type<Array<{ rowNo: number; values: Record<string, string> }>>().notNull(),
    /** Validation report per row (action, issues, key). */
    report: jsonb().$type<unknown>().notNull(),
    rowCount: integer().notNull(),
    errorCount: integer().notNull(),
    warningCount: integer().notNull().default(0),
    /** Commit outcome: counts and created/updated codes per row. */
    result: jsonb().$type<unknown>(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    committedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    committedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('import_batches_created_idx').on(t.createdAt)],
);
