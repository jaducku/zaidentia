import { sql } from 'drizzle-orm';
import {
  boolean,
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
import { correctiveActions } from './evaluation.js';
import { items, suppliers } from './masterdata.js';
import { files } from './onboarding.js';
import { users } from './platform.js';
import { goodsReceiptLines, goodsReceipts, poLines, purchaseOrders } from './procurement.js';

const qty = () => numeric({ precision: 18, scale: 6, mode: 'number' });

/** One inspection characteristic: a measured dimension or a pass/fail attribute. */
export interface InspectionCharacteristic {
  key: string;
  name: string;
  kind: 'measure' | 'attribute';
  nominal?: number | null;
  lsl?: number | null;
  usl?: number | null;
  unit?: string | null;
  /** A single defect on a critical characteristic rejects the lot. */
  critical?: boolean;
  method?: string | null;
}

/** Sampling actually applied to a lot: sample size n, accept number Ac and reject number Re. */
export interface SamplingPlan {
  mode: 'aql' | 'fixed' | 'full';
  aql: number | null;
  codeLetter: string | null;
  sampleSize: number;
  accept: number;
  reject: number;
}

export interface InspectionResult {
  key: string;
  inspected: number;
  defects: number;
  values: number[];
  note?: string | null;
}

/**
 * Incoming inspection standard for an item, optionally for one supplier (ADR-0015). A
 * supplier-specific plan overrides the item's general plan; `skip` lets a qualified supplier's
 * goods go straight to stock.
 */
export const inspectionPlans = pgTable(
  'inspection_plans',
  {
    id: id(),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    supplierId: uuid().references(() => suppliers.id, { onDelete: 'cascade' }),
    mode: text({ enum: ['aql', 'fixed', 'full', 'skip'] }).notNull(),
    aql: numeric({ precision: 6, scale: 3, mode: 'number' }),
    sampleSize: integer(),
    acceptNo: integer(),
    characteristics: jsonb().$type<InspectionCharacteristic[]>().notNull().default([]),
    note: text(),
    active: boolean().notNull().default(true),
    revision: integer().notNull().default(1),
    updatedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('inspection_plans_item_uq').on(t.itemId).where(sql`${t.supplierId} is null`),
    uniqueIndex('inspection_plans_item_supplier_uq')
      .on(t.itemId, t.supplierId)
      .where(sql`${t.supplierId} is not null`),
  ],
);

/** A received quantity waiting for, or judged by, incoming inspection. */
export const inspectionLots = pgTable(
  'inspection_lots',
  {
    id: id(),
    code: text().notNull().unique(),
    receiptId: uuid()
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: 'restrict' }),
    receiptLineId: uuid()
      .notNull()
      .unique()
      .references(() => goodsReceiptLines.id, { onDelete: 'restrict' }),
    poId: uuid()
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    poLineId: uuid()
      .notNull()
      .references(() => poLines.id, { onDelete: 'restrict' }),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    planId: uuid().references(() => inspectionPlans.id, { onDelete: 'set null' }),
    planRevision: integer(),
    lotNo: text(),
    lotQty: qty().notNull(),
    receivedOn: date({ mode: 'string' }).notNull(),
    sampling: jsonb().$type<SamplingPlan>().notNull(),
    characteristics: jsonb().$type<InspectionCharacteristic[]>().notNull().default([]),
    status: text({ enum: ['pending', 'accepted', 'rejected'] })
      .notNull()
      .default('pending'),
    results: jsonb().$type<InspectionResult[]>().notNull().default([]),
    defects: integer(),
    note: text(),
    inspectedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    inspectedAt: timestamp({ withTimezone: true }),
    ncrId: uuid(),
    reminderStage: text(),
    ...timestamps,
  },
  (t) => [
    index('inspection_lots_status_idx').on(t.status, t.receivedOn),
    index('inspection_lots_supplier_idx').on(t.supplierId, t.inspectedAt),
    index('inspection_lots_po_idx').on(t.poId),
  ],
);

/**
 * Nonconformance report. Lots rejected in inspection open one automatically; others are raised
 * by hand (process or customer complaints). The disposition decides what happens to the stock;
 * an 8D request to the supplier runs as a corrective action request.
 */
export const ncrs = pgTable(
  'ncrs',
  {
    id: id(),
    code: text().notNull().unique(),
    source: text({ enum: ['incoming', 'process', 'customer', 'other'] }).notNull(),
    status: text({ enum: ['open', 'issued', 'closed', 'cancelled'] })
      .notNull()
      .default('open'),
    title: text().notNull(),
    description: text().notNull(),
    defectType: text({
      enum: [
        'dimension',
        'appearance',
        'function',
        'material',
        'packaging',
        'labeling',
        'documentation',
        'other',
      ],
    })
      .notNull()
      .default('other'),
    severity: text({ enum: ['minor', 'major', 'critical'] })
      .notNull()
      .default('major'),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    itemId: uuid().references(() => items.id, { onDelete: 'restrict' }),
    poId: uuid().references(() => purchaseOrders.id, { onDelete: 'set null' }),
    inspectionLotId: uuid().references(() => inspectionLots.id, { onDelete: 'set null' }),
    lotNo: text(),
    /** Quantity concerned (the lot, or what was found on the line). */
    affectedQty: qty(),
    /** Nonconforming units found. */
    defectQty: qty(),
    disposition: text({ enum: ['return', 'sort', 'rework', 'use_as_is', 'scrap'] }),
    /** Quantity moved from accepted to rejected on the receipt by the disposition. */
    rejectedQty: qty(),
    dispositionNote: text(),
    dispositionedAt: timestamp({ withTimezone: true }),
    dispositionedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    claimAmount: numeric({ precision: 20, scale: 4, mode: 'number' }),
    claimCurrency: text(),
    claimNote: text(),
    carId: uuid().references(() => correctiveActions.id, { onDelete: 'set null' }),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    issuedAt: timestamp({ withTimezone: true }),
    ackAt: timestamp({ withTimezone: true }),
    ackBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ackComment: text(),
    disputed: boolean().notNull().default(false),
    closedAt: timestamp({ withTimezone: true }),
    closeComment: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    ...timestamps,
  },
  (t) => [index('ncrs_supplier_idx').on(t.supplierId, t.createdAt), index('ncrs_status_idx').on(t.status)],
);

export const ncrAttachments = pgTable(
  'ncr_attachments',
  {
    id: id(),
    ncrId: uuid()
      .notNull()
      .references(() => ncrs.id, { onDelete: 'cascade' }),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    uploadedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ncr_attachments_ncr_idx').on(t.ncrId)],
);

/** Production part approval request to a supplier for one item (ADR-0015). */
export const ppapSubmissions = pgTable(
  'ppap_submissions',
  {
    id: id(),
    code: text().notNull().unique(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    level: integer().notNull().default(3),
    reason: text({
      enum: ['new_part', 'engineering_change', 'tooling', 'supplier_change', 'process_change', 'other'],
    }).notNull(),
    drawingRevision: text(),
    requestNote: text(),
    status: text({ enum: ['draft', 'requested', 'submitted', 'interim', 'approved', 'cancelled'] })
      .notNull()
      .default('draft'),
    round: integer().notNull().default(0),
    dueDate: date({ mode: 'string' }),
    interimUntil: date({ mode: 'string' }),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    requestedAt: timestamp({ withTimezone: true }),
    submittedAt: timestamp({ withTimezone: true }),
    submittedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    submitNote: text(),
    decidedAt: timestamp({ withTimezone: true }),
    decidedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    decisionComment: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    reminderStage: text(),
    ...timestamps,
  },
  (t) => [index('ppap_supplier_idx').on(t.supplierId, t.status), index('ppap_item_idx').on(t.itemId)],
);

export const ppapElements = pgTable(
  'ppap_elements',
  {
    id: id(),
    ppapId: uuid()
      .notNull()
      .references(() => ppapSubmissions.id, { onDelete: 'cascade' }),
    element: integer().notNull(),
    status: text({ enum: ['pending', 'submitted', 'accepted', 'rejected'] })
      .notNull()
      .default('pending'),
    note: text(),
    comment: text(),
    submittedAt: timestamp({ withTimezone: true }),
    reviewedAt: timestamp({ withTimezone: true }),
  },
  (t) => [uniqueIndex('ppap_elements_uq').on(t.ppapId, t.element)],
);

export const ppapFiles = pgTable(
  'ppap_files',
  {
    id: id(),
    ppapId: uuid()
      .notNull()
      .references(() => ppapSubmissions.id, { onDelete: 'cascade' }),
    element: integer().notNull(),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    round: integer().notNull(),
    uploadedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ppap_files_ppap_idx').on(t.ppapId, t.element)],
);

/** Each decision on a submission round, with the per-element verdicts. */
export const ppapReviews = pgTable(
  'ppap_reviews',
  {
    id: id(),
    ppapId: uuid()
      .notNull()
      .references(() => ppapSubmissions.id, { onDelete: 'cascade' }),
    round: integer().notNull(),
    decision: text({ enum: ['approved', 'interim', 'rejected'] }).notNull(),
    comment: text(),
    elements: jsonb()
      .$type<Array<{ element: number; status: 'accepted' | 'rejected'; comment: string | null }>>()
      .notNull()
      .default([]),
    interimUntil: date({ mode: 'string' }),
    decidedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ppap_reviews_ppap_idx').on(t.ppapId)],
);
