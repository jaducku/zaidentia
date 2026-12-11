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
import { files } from './onboarding.js';
import { users } from './platform.js';
import { priceRecords } from './pricing.js';
import { approvalRequests, rfxAwards, rfxEvents } from './sourcing.js';

const qty = () => numeric({ precision: 18, scale: 6, mode: 'number' });
const money = () => numeric({ precision: 20, scale: 4, mode: 'number' });

/**
 * Purchase order to one supplier (ADR-0014). Lines are the delivery schedule: a split delivery
 * is several lines of the same item with their own dates. The supplier confirms each line in
 * the portal; deviations and later changes go through change requests that bump the revision.
 */
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: id(),
    code: text().notNull().unique(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    status: text({ enum: ['draft', 'approving', 'issued', 'confirmed', 'closed', 'cancelled'] })
      .notNull()
      .default('draft'),
    currency: text().notNull().default('KRW'),
    paymentTerms: text(),
    deliveryTerms: text(),
    shipTo: text(),
    /** Shown to the supplier. */
    note: text(),
    source: text({ enum: ['manual', 'rfx', 'auction'] })
      .notNull()
      .default('manual'),
    rfxId: uuid().references(() => rfxEvents.id, { onDelete: 'set null' }),
    auctionId: uuid().references(() => auctions.id, { onDelete: 'set null' }),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    approvalRequestId: uuid().references(() => approvalRequests.id, { onDelete: 'set null' }),
    /** Bumped by every accepted change after issue. */
    revision: integer().notNull().default(0),
    totalAmount: money().notNull().default(0),
    /** The supplier should confirm by this date. */
    ackDueDate: date({ mode: 'string' }),
    issuedAt: timestamp({ withTimezone: true }),
    confirmedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    closeReason: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    reminderStage: text(),
    ...timestamps,
  },
  (t) => [
    index('purchase_orders_supplier_idx').on(t.supplierId, t.status),
    index('purchase_orders_status_idx').on(t.status, t.ackDueDate),
  ],
);

export const poLines = pgTable(
  'po_lines',
  {
    id: id(),
    poId: uuid()
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    qty: qty().notNull(),
    uom: text()
      .notNull()
      .references(() => uoms.code),
    unitPrice: money().notNull(),
    amount: money().notNull(),
    needDate: date({ mode: 'string' }).notNull(),
    /** The supplier's confirmed date (null until confirmed). */
    promisedDate: date({ mode: 'string' }),
    status: text({ enum: ['open', 'cancelled'] })
      .notNull()
      .default('open'),
    /** Quantity on shipping notices not cancelled (in transit or received). */
    shippedQty: qty().notNull().default(0),
    receivedQty: qty().notNull().default(0),
    rejectedQty: qty().notNull().default(0),
    /** Date the line was received in full (accepted + rejected ≥ ordered). */
    completedOn: date({ mode: 'string' }),
    priceRecordId: uuid().references(() => priceRecords.id, { onDelete: 'set null' }),
    rfxAwardId: uuid().references(() => rfxAwards.id, { onDelete: 'set null' }),
    note: text(),
    reminderStage: text(),
  },
  (t) => [
    uniqueIndex('po_lines_no_uq').on(t.poId, t.lineNo),
    index('po_lines_item_idx').on(t.itemId),
    index('po_lines_due_idx').on(t.status, t.needDate),
  ],
);

/**
 * One change to an order. `update` and `split` refer to an existing line; `add` (buyer only)
 * appends a line; `cancel` cancels a line that has nothing shipped.
 */
export type PoChange =
  | {
      op: 'update';
      lineNo: number;
      qty?: number;
      unitPrice?: number;
      needDate?: string;
      promisedDate?: string;
    }
  | { op: 'split'; lineNo: number; parts: Array<{ qty: number; date: string }> }
  | { op: 'add'; itemId: string; qty: number; unitPrice: number; needDate: string; note?: string | null }
  | { op: 'cancel'; lineNo: number };

/**
 * A proposed change. The supplier's answer to an order with deviations is a `confirmation`
 * proposal; either side can propose a `change` later. The other side accepts or rejects it.
 */
export const poChangeRequests = pgTable(
  'po_change_requests',
  {
    id: id(),
    poId: uuid()
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    seq: integer().notNull(),
    initiator: text({ enum: ['buyer', 'supplier'] }).notNull(),
    kind: text({ enum: ['confirmation', 'change'] }).notNull(),
    status: text({ enum: ['open', 'accepted', 'rejected', 'withdrawn'] })
      .notNull()
      .default('open'),
    reason: text(),
    changes: jsonb().$type<PoChange[]>().notNull(),
    /** Order revision the change was proposed against. */
    baseRevision: integer().notNull(),
    response: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    decidedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('po_change_requests_seq_uq').on(t.poId, t.seq)],
);

/** Advance shipping notice: what the supplier shipped against one order. */
export const asns = pgTable(
  'asns',
  {
    id: id(),
    code: text().notNull().unique(),
    poId: uuid()
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    status: text({ enum: ['shipped', 'received', 'cancelled'] })
      .notNull()
      .default('shipped'),
    shipDate: date({ mode: 'string' }).notNull(),
    eta: date({ mode: 'string' }),
    carrier: text(),
    trackingNo: text(),
    note: text(),
    packingFileId: uuid().references(() => files.id, { onDelete: 'set null' }),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    receivedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('asns_po_idx').on(t.poId), index('asns_supplier_idx').on(t.supplierId, t.status)],
);

export const asnLines = pgTable(
  'asn_lines',
  {
    id: id(),
    asnId: uuid()
      .notNull()
      .references(() => asns.id, { onDelete: 'cascade' }),
    poLineId: uuid()
      .notNull()
      .references(() => poLines.id, { onDelete: 'restrict' }),
    qty: qty().notNull(),
    lotNo: text(),
  },
  (t) => [uniqueIndex('asn_lines_uq').on(t.asnId, t.poLineId)],
);

/** Goods receipt: what arrived, with or without a shipping notice. */
export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: id(),
    code: text().notNull().unique(),
    poId: uuid()
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    asnId: uuid().references(() => asns.id, { onDelete: 'set null' }),
    receivedOn: date({ mode: 'string' }).notNull(),
    note: text(),
    receivedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('goods_receipts_po_idx').on(t.poId),
    index('goods_receipts_supplier_idx').on(t.supplierId, t.receivedOn),
  ],
);

export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    id: id(),
    receiptId: uuid()
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: 'cascade' }),
    poLineId: uuid()
      .notNull()
      .references(() => poLines.id, { onDelete: 'restrict' }),
    acceptedQty: qty().notNull(),
    rejectedQty: qty().notNull().default(0),
    rejectReason: text(),
    lotNo: text(),
  },
  (t) => [index('goods_receipt_lines_line_idx').on(t.poLineId)],
);
