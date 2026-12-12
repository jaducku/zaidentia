import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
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
import { bomHeaders, items, suppliers, uoms } from './masterdata.js';
import { users } from './platform.js';

const qty = () => numeric({ precision: 18, scale: 6, mode: 'number' });
const money = () => numeric({ precision: 20, scale: 4, mode: 'number' });

// ---------------------------------------------------------------------------- approvals

/**
 * Approval lines by subject and amount. The policy with the highest `minAmount` not above the
 * request amount applies; each step names the role whose members may approve it.
 */
export const approvalPolicies = pgTable(
  'approval_policies',
  {
    id: id(),
    subjectType: text().notNull(),
    name: text().notNull(),
    currency: text().notNull().default('KRW'),
    minAmount: money().notNull().default(0),
    steps: jsonb().$type<Array<{ roleCode: string; label: string }>>().notNull(),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [index('approval_policies_subject_idx').on(t.subjectType, t.minAmount)],
);

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: id(),
    code: text().notNull().unique(),
    subjectType: text().notNull(),
    subjectId: uuid().notNull(),
    title: text().notNull(),
    /** What is being approved, frozen at request time (the approver sees exactly this). */
    snapshot: jsonb().$type<Record<string, unknown>>().notNull(),
    amount: money(),
    currency: text(),
    status: text({ enum: ['pending', 'approved', 'rejected', 'withdrawn'] })
      .notNull()
      .default('pending'),
    currentStep: smallint().notNull().default(1),
    requestedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reason: text(),
    decidedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('approval_requests_subject_idx').on(t.subjectType, t.subjectId),
    index('approval_requests_status_idx').on(t.status),
    uniqueIndex('approval_requests_open_uq')
      .on(t.subjectType, t.subjectId)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/**
 * Approval delegation (대결, ADR-0019). During the period the delegate may decide steps the
 * delegator could decide, on the delegator's behalf. The delegator keeps their own authority.
 * `subjectTypes` null means every kind of approval. Revoking ends it early.
 */
export const approvalDelegations = pgTable(
  'approval_delegations',
  {
    id: id(),
    delegatorId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    delegateId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    subjectTypes: text().array(),
    reason: text().notNull(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp({ withTimezone: true }),
    revokedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('approval_delegations_delegator_idx').on(t.delegatorId, t.endsAt),
    index('approval_delegations_delegate_idx').on(t.delegateId, t.endsAt),
    check('approval_delegations_not_self', sql`${t.delegatorId} <> ${t.delegateId}`),
    check('approval_delegations_period', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const approvalSteps = pgTable(
  'approval_steps',
  {
    id: id(),
    requestId: uuid()
      .notNull()
      .references(() => approvalRequests.id, { onDelete: 'cascade' }),
    stepNo: smallint().notNull(),
    roleCode: text().notNull(),
    label: text().notNull(),
    status: text({ enum: ['waiting', 'pending', 'approved', 'rejected', 'cancelled'] })
      .notNull()
      .default('waiting'),
    decidedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp({ withTimezone: true }),
    /** Set when a delegate decided the step for this user (대결). */
    onBehalfOf: uuid().references(() => users.id, { onDelete: 'set null' }),
    delegationId: uuid().references(() => approvalDelegations.id, { onDelete: 'set null' }),
    comment: text(),
  },
  (t) => [
    uniqueIndex('approval_steps_request_step_uq').on(t.requestId, t.stepNo),
    index('approval_steps_pending_idx').on(t.roleCode).where(sql`${t.status} = 'pending'`),
  ],
);

// ---------------------------------------------------------------------------- RFx

export const rfxEvents = pgTable(
  'rfx_events',
  {
    id: id(),
    code: text().notNull().unique(),
    rfxType: text({ enum: ['rfi', 'rfq', 'rfp'] }).notNull(),
    title: text().notNull(),
    description: text(),
    status: text({
      enum: ['draft', 'published', 'closed', 'opened', 'awarding', 'awarded', 'cancelled'],
    })
      .notNull()
      .default('draft'),
    currency: text().notNull().default('KRW'),
    paymentTerms: text(),
    deliveryTerms: text(),
    /** Quotes stay sealed (contents hidden from buyers) until the round is opened. */
    sealed: boolean().notNull().default(true),
    /** Whether suppliers must break each quoted unit price down into cost elements. */
    costBreakdown: text({ enum: ['none', 'optional', 'required'] })
      .notNull()
      .default('none'),
    currentRound: smallint().notNull().default(1),
    sourceBomId: uuid().references(() => bomHeaders.id, { onDelete: 'set null' }),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    publishedAt: timestamp({ withTimezone: true }),
    awardedAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    ...timestamps,
  },
  (t) => [index('rfx_events_status_idx').on(t.status)],
);

export const rfxRounds = pgTable(
  'rfx_rounds',
  {
    id: id(),
    rfxId: uuid()
      .notNull()
      .references(() => rfxEvents.id, { onDelete: 'cascade' }),
    round: smallint().notNull(),
    dueAt: timestamp({ withTimezone: true }).notNull(),
    /** Message to the suppliers of this round (e.g. what to improve in a negotiation round). */
    message: text(),
    startedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    openedAt: timestamp({ withTimezone: true }),
    openedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [uniqueIndex('rfx_rounds_uq').on(t.rfxId, t.round)],
);

export const rfxLines = pgTable(
  'rfx_lines',
  {
    id: id(),
    rfxId: uuid()
      .notNull()
      .references(() => rfxEvents.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    qty: qty().notNull(),
    uom: text()
      .notNull()
      .references(() => uoms.code),
    needBy: date({ mode: 'string' }),
    /** Internal target price: never shown to suppliers. */
    targetPrice: money(),
    note: text(),
  },
  (t) => [uniqueIndex('rfx_lines_no_uq').on(t.rfxId, t.lineNo), index('rfx_lines_item_idx').on(t.itemId)],
);

export const rfxSuppliers = pgTable(
  'rfx_suppliers',
  {
    id: id(),
    rfxId: uuid()
      .notNull()
      .references(() => rfxEvents.id, { onDelete: 'cascade' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    /** Last round the supplier was invited to; it may quote only in the current round. */
    activeRound: smallint().notNull().default(1),
    status: text({ enum: ['invited', 'viewed', 'declined', 'quoted'] })
      .notNull()
      .default('invited'),
    source: text({ enum: ['avl', 'manual'] })
      .notNull()
      .default('manual'),
    viewedAt: timestamp({ withTimezone: true }),
    declineReason: text(),
    ...timestamps,
  },
  (t) => [uniqueIndex('rfx_suppliers_uq').on(t.rfxId, t.supplierId)],
);

export const rfxQuotes = pgTable(
  'rfx_quotes',
  {
    id: id(),
    rfxId: uuid()
      .notNull()
      .references(() => rfxEvents.id, { onDelete: 'cascade' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    round: smallint().notNull(),
    status: text({ enum: ['submitted', 'withdrawn'] })
      .notNull()
      .default('submitted'),
    /** Times this round's quote was (re)submitted before the deadline. */
    revision: integer().notNull().default(1),
    currency: text().notNull(),
    validUntil: date({ mode: 'string' }),
    paymentTerms: text(),
    note: text(),
    totalAmount: money(),
    submittedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    submittedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rfx_quotes_uq').on(t.rfxId, t.supplierId, t.round)],
);

export const rfxQuoteLines = pgTable(
  'rfx_quote_lines',
  {
    id: id(),
    quoteId: uuid()
      .notNull()
      .references(() => rfxQuotes.id, { onDelete: 'cascade' }),
    rfxLineId: uuid()
      .notNull()
      .references(() => rfxLines.id, { onDelete: 'cascade' }),
    noBid: boolean().notNull().default(false),
    unitPrice: money(),
    leadTimeDays: integer(),
    moq: qty(),
    /** One-time cost (tooling, mould, NRE) quoted for this line. */
    toolingCost: money(),
    remark: text(),
  },
  (t) => [uniqueIndex('rfx_quote_lines_uq').on(t.quoteId, t.rfxLineId)],
);

/** Q&A. A question comes from one supplier; a public answer goes to every invited supplier. */
export const rfxMessages = pgTable(
  'rfx_messages',
  {
    id: id(),
    rfxId: uuid()
      .notNull()
      .references(() => rfxEvents.id, { onDelete: 'cascade' }),
    supplierId: uuid().references(() => suppliers.id, { onDelete: 'cascade' }),
    parentId: uuid(),
    authorType: text({ enum: ['buyer', 'supplier'] }).notNull(),
    authorUserId: uuid().references(() => users.id, { onDelete: 'set null' }),
    body: text().notNull(),
    isPublic: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('rfx_messages_rfx_idx').on(t.rfxId, t.createdAt)],
);

export const rfxAwards = pgTable(
  'rfx_awards',
  {
    id: id(),
    rfxId: uuid()
      .notNull()
      .references(() => rfxEvents.id, { onDelete: 'cascade' }),
    rfxLineId: uuid()
      .notNull()
      .references(() => rfxLines.id, { onDelete: 'cascade' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    quoteLineId: uuid()
      .notNull()
      .references(() => rfxQuoteLines.id, { onDelete: 'restrict' }),
    qty: qty().notNull(),
    unitPrice: money().notNull(),
    currency: text().notNull(),
    leadTimeDays: integer(),
    status: text({ enum: ['proposed', 'awarded', 'rejected'] })
      .notNull()
      .default('proposed'),
    approvalRequestId: uuid().references(() => approvalRequests.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('rfx_awards_rfx_idx').on(t.rfxId), index('rfx_awards_supplier_idx').on(t.supplierId)],
);
