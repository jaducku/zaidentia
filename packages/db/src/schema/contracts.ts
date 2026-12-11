import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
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
import { suppliers } from './masterdata.js';
import { users } from './platform.js';
import { approvalRequests } from './sourcing.js';

const money = () => numeric({ precision: 20, scale: 4, mode: 'number' });

export const CONTRACT_KINDS = ['master', 'quality', 'nda', 'price', 'consignment', 'other'] as const;

/**
 * Reusable clause (ADR-0012). Bodies may hold `{{placeholders}}` that are filled from the
 * contract when a version is made. Clauses are never deleted, only deactivated: contracts keep
 * their own copy, so editing a clause never changes a signed text.
 */
export const contractClauses = pgTable(
  'contract_clauses',
  {
    id: id(),
    code: text().notNull().unique(),
    title: text().notNull(),
    category: text().notNull().default('general'),
    body: text().notNull(),
    /** Must stay in a contract made from a template that lists it. */
    mandatory: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    /** Bumped on every edit of title or body. */
    revision: integer().notNull().default(1),
    updatedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('contract_clauses_category_idx').on(t.category)],
);

export const contractTemplates = pgTable('contract_templates', {
  id: id(),
  code: text().notNull().unique(),
  name: text().notNull(),
  kind: text({ enum: CONTRACT_KINDS }).notNull(),
  description: text(),
  /** Ordered clause ids. */
  clauseIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
  /** Default term of a new contract in months (null = open-ended). */
  defaultTermMonths: smallint(),
  defaultAutoRenew: boolean().notNull().default(false),
  /** Default values for `{{var.*}}` placeholders of new contracts. */
  variables: jsonb().$type<Record<string, string>>().notNull().default({}),
  active: boolean().notNull().default(true),
  updatedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
});

/** One clause as it stands in a contract version. */
export interface ContractClauseContent {
  /** Stable within a contract across versions (used for diffs and supplier comments). */
  key: string;
  clauseId: string | null;
  code: string | null;
  title: string;
  category: string;
  mandatory: boolean;
  /** Text with placeholders, as edited. */
  raw: string;
  /** Text with placeholders filled: what the parties sign. */
  text: string;
}

export interface ContractVersionContent {
  header: {
    title: string;
    kind: string;
    buyerName: string;
    supplierName: string;
    supplierBizRegNo: string;
    supplierCeo: string | null;
    startDate: string;
    endDate: string | null;
    autoRenew: boolean;
    renewalMonths: number | null;
    noticeDays: number;
    amount: number | null;
    currency: string;
    paymentTerms: string | null;
    deliveryTerms: string | null;
  };
  clauses: ContractClauseContent[];
}

/**
 * A contract with one supplier. Negotiation rounds are versions; a contract is signed once.
 * Renewals and amendments are new contracts linked by `previousContractId`.
 */
export const contracts = pgTable(
  'contracts',
  {
    id: id(),
    code: text().notNull().unique(),
    title: text().notNull(),
    kind: text({ enum: CONTRACT_KINDS }).notNull(),
    status: text({
      enum: [
        'draft',
        'approving',
        'signing',
        'changes_requested',
        'active',
        'expired',
        'terminated',
        'superseded',
        'cancelled',
      ],
    })
      .notNull()
      .default('draft'),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id),
    templateId: uuid().references(() => contractTemplates.id, { onDelete: 'set null' }),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    startDate: date().notNull(),
    /** Null = open-ended. */
    endDate: date(),
    autoRenew: boolean().notNull().default(false),
    renewalMonths: smallint(),
    /** Days before the end by which either party must give notice to stop a renewal. */
    noticeDays: smallint().notNull().default(30),
    amount: money(),
    currency: text().notNull().default('KRW'),
    paymentTerms: text(),
    deliveryTerms: text(),
    /** Values for `{{var.*}}` placeholders. */
    variables: jsonb().$type<Record<string, string>>().notNull().default({}),
    currentVersion: integer().notNull().default(1),
    relation: text({ enum: ['new', 'renewal', 'amendment'] })
      .notNull()
      .default('new'),
    previousContractId: uuid().references((): AnyPgColumn => contracts.id, { onDelete: 'set null' }),
    approvalRequestId: uuid().references(() => approvalRequests.id, { onDelete: 'set null' }),
    approvedVersion: integer(),
    sentAt: timestamp({ withTimezone: true }),
    signedAt: timestamp({ withTimezone: true }),
    signedVersion: integer(),
    terminatedAt: timestamp({ withTimezone: true }),
    terminationDate: date(),
    terminationReason: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    renewalCount: smallint().notNull().default(0),
    /** Smallest "days before end" reminder already sent for the current end date. */
    reminderStage: smallint(),
    ...timestamps,
  },
  (t) => [
    index('contracts_supplier_idx').on(t.supplierId, t.status),
    index('contracts_end_idx').on(t.status, t.endDate),
  ],
);

/** Immutable text of a contract per negotiation round. */
export const contractVersions = pgTable(
  'contract_versions',
  {
    id: id(),
    contractId: uuid()
      .notNull()
      .references(() => contracts.id, { onDelete: 'cascade' }),
    versionNo: integer().notNull(),
    content: jsonb().$type<ContractVersionContent>().notNull(),
    /** sha256 of the canonical content; what approvals and signatures refer to. */
    sha256: text().notNull(),
    note: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('contract_versions_uq').on(t.contractId, t.versionNo)],
);

export const contractSignatures = pgTable(
  'contract_signatures',
  {
    id: id(),
    contractId: uuid()
      .notNull()
      .references(() => contracts.id, { onDelete: 'cascade' }),
    versionNo: integer().notNull(),
    party: text({ enum: ['buyer', 'supplier'] }).notNull(),
    /** approval = internal approval line completed; portal = click-to-sign by a supplier user. */
    method: text({ enum: ['approval', 'portal'] }).notNull(),
    signerName: text().notNull(),
    signerTitle: text(),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    sha256: text().notNull(),
    ip: text(),
    userAgent: text(),
    signedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('contract_signatures_uq').on(t.contractId, t.versionNo, t.party)],
);

export const contractComments = pgTable(
  'contract_comments',
  {
    id: id(),
    contractId: uuid()
      .notNull()
      .references(() => contracts.id, { onDelete: 'cascade' }),
    versionNo: integer().notNull(),
    /** Clause the comment is about (null = whole contract). */
    clauseKey: text(),
    party: text({ enum: ['buyer', 'supplier'] }).notNull(),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    body: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('contract_comments_idx').on(t.contractId, t.createdAt)],
);
