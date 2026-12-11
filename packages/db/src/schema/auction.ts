import {
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, timestamps } from './_common.js';
import { items, suppliers, uoms } from './masterdata.js';
import { users } from './platform.js';
import { approvalRequests, rfxEvents } from './sourcing.js';

const qty = () => numeric({ precision: 18, scale: 6, mode: 'number' });
const money = () => numeric({ precision: 20, scale: 4, mode: 'number' });

/**
 * Reverse auction over a lot of lines (ADR-0011). Suppliers bid unit prices for every line; the
 * lot total ranks them. Bids must undercut the supplier's own previous bid by the decrement and
 * stay at or below the ceiling. Bids near the end extend it (soft close).
 */
export const auctions = pgTable(
  'auctions',
  {
    id: id(),
    code: text().notNull().unique(),
    title: text().notNull(),
    description: text(),
    status: text({
      enum: ['draft', 'scheduled', 'running', 'closed', 'awarding', 'awarded', 'cancelled'],
    })
      .notNull()
      .default('draft'),
    currency: text().notNull().default('KRW'),
    /** What suppliers see while bidding: the best total, or only their own rank. */
    visibility: text({ enum: ['price', 'rank'] })
      .notNull()
      .default('rank'),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    /** Current end, moved by soft-close extensions and manual extensions. */
    endsAt: timestamp({ withTimezone: true }).notNull(),
    plannedEndsAt: timestamp({ withTimezone: true }).notNull(),
    extensionMinutes: smallint().notNull().default(3),
    maxExtensions: smallint().notNull().default(10),
    extensionCount: smallint().notNull().default(0),
    decrementType: text({ enum: ['percent', 'amount'] })
      .notNull()
      .default('percent'),
    decrementValue: money().notNull().default(0.5),
    /** Highest acceptable lot total (start price). */
    ceilingTotal: money(),
    /** Reference total the savings are measured against (e.g. the best sealed RFQ quote). */
    baselineTotal: money(),
    paymentTerms: text(),
    deliveryTerms: text(),
    rfxId: uuid().references(() => rfxEvents.id, { onDelete: 'set null' }),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    awardSupplierId: uuid().references(() => suppliers.id),
    awardTotal: money(),
    approvalRequestId: uuid().references(() => approvalRequests.id, { onDelete: 'set null' }),
    publishedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    awardedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    ...timestamps,
  },
  (t) => [index('auctions_status_idx').on(t.status, t.endsAt)],
);

export const auctionLines = pgTable(
  'auction_lines',
  {
    id: id(),
    auctionId: uuid()
      .notNull()
      .references(() => auctions.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    itemId: uuid()
      .notNull()
      .references(() => items.id),
    qty: qty().notNull(),
    uom: text()
      .notNull()
      .references(() => uoms.code),
    /** Internal; never shown to suppliers. */
    targetPrice: money(),
    note: text(),
  },
  (t) => [uniqueIndex('auction_lines_no_uq').on(t.auctionId, t.lineNo)],
);

export const auctionSuppliers = pgTable(
  'auction_suppliers',
  {
    id: id(),
    auctionId: uuid()
      .notNull()
      .references(() => auctions.id, { onDelete: 'cascade' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id),
    /** Bidding rules accepted (required before the first bid). */
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    viewedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('auction_suppliers_uq').on(t.auctionId, t.supplierId)],
);

export const auctionBids = pgTable(
  'auction_bids',
  {
    id: id(),
    auctionId: uuid()
      .notNull()
      .references(() => auctions.id, { onDelete: 'cascade' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    total: money().notNull(),
    lines: jsonb().$type<Array<{ lineId: string; unitPrice: number }>>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auction_bids_supplier_idx').on(t.auctionId, t.supplierId, t.total),
    index('auction_bids_time_idx').on(t.auctionId, t.createdAt),
  ],
);
