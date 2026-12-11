import {
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, timestamps } from './_common.js';
import { auctions } from './auction.js';
import { items, suppliers, uoms } from './masterdata.js';
import { users } from './platform.js';
import { rfxAwards, rfxEvents, rfxQuoteLines } from './sourcing.js';

const qty = () => numeric({ precision: 18, scale: 6, mode: 'number' });
const money = () => numeric({ precision: 20, scale: 4, mode: 'number' });

/** One cost element of a unit price (per one unit of the item). */
export interface CostLine {
  category: 'material' | 'process' | 'overhead' | 'logistics' | 'profit' | 'other';
  name: string;
  spec?: string | null;
  qty?: number | null;
  unit?: string | null;
  unitCost?: number | null;
  amount: number;
}
export type CostTotals = Partial<Record<CostLine['category'], number>>;

/**
 * Price master: the agreed unit price of an item from a supplier, valid for a date range and
 * from a minimum order quantity (price tiers). A new record closes the overlapping open one of
 * the same item × supplier × currency × tier, so history stays gap-free and queryable by date.
 */
export const priceRecords = pgTable(
  'price_records',
  {
    id: id(),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    currency: text().notNull(),
    unitPrice: money().notNull(),
    uom: text()
      .notNull()
      .references(() => uoms.code),
    /** Applies to orders of at least this quantity (0 = any). */
    minQty: qty().notNull().default(0),
    validFrom: date({ mode: 'string' }).notNull(),
    validTo: date({ mode: 'string' }),
    leadTimeDays: integer(),
    moq: qty(),
    paymentTerms: text(),
    deliveryTerms: text(),
    status: text({ enum: ['active', 'superseded', 'cancelled'] })
      .notNull()
      .default('active'),
    source: text({ enum: ['rfx', 'auction', 'manual', 'import'] }).notNull(),
    rfxId: uuid().references(() => rfxEvents.id, { onDelete: 'set null' }),
    rfxAwardId: uuid().references(() => rfxAwards.id, { onDelete: 'set null' }),
    auctionId: uuid().references(() => auctions.id, { onDelete: 'set null' }),
    reason: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('price_records_item_idx').on(t.itemId, t.supplierId, t.validFrom),
    index('price_records_supplier_idx').on(t.supplierId),
  ],
);

/** A supplier's cost breakdown of one quoted unit price (submitted with the quote). */
export const costBreakdowns = pgTable(
  'cost_breakdowns',
  {
    id: id(),
    quoteLineId: uuid()
      .notNull()
      .references(() => rfxQuoteLines.id, { onDelete: 'cascade' }),
    currency: text().notNull(),
    total: money().notNull(),
    totals: jsonb().$type<CostTotals>().notNull(),
    lines: jsonb().$type<CostLine[]>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('cost_breakdowns_quote_line_uq').on(t.quoteLineId)],
);

/** Internal should-cost estimate of an item: the reference for judging quotes. Latest wins. */
export const shouldCosts = pgTable(
  'should_costs',
  {
    id: id(),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    currency: text().notNull(),
    total: money().notNull(),
    totals: jsonb().$type<CostTotals>().notNull(),
    lines: jsonb().$type<CostLine[]>().notNull(),
    basis: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('should_costs_item_idx').on(t.itemId, t.createdAt)],
);
