import { sql } from 'drizzle-orm';
import {
  bigint,
  customType,
  date,
  index,
  integer,
  jsonb,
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

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * Uploaded files. Content lives in `file_contents` (storage `db`, the default) or on a
 * filesystem volume (storage `fs`, key = relative path). Content is immutable: a new
 * version of a document is a new file.
 */
export const files = pgTable(
  'files',
  {
    id: id(),
    originalName: text().notNull(),
    contentType: text().notNull(),
    size: bigint({ mode: 'number' }).notNull(),
    sha256: text().notNull(),
    storage: text({ enum: ['db', 'fs'] }).notNull(),
    storageKey: text(),
    uploadedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('files_sha256_idx').on(t.sha256)],
);

export const fileContents = pgTable('file_contents', {
  fileId: uuid()
    .primaryKey()
    .references(() => files.id, { onDelete: 'cascade' }),
  data: bytea().notNull(),
});

/** Invitation to a prospective supplier to self-register on the portal. */
export const supplierInvitations = pgTable(
  'supplier_invitations',
  {
    id: id(),
    code: text().notNull().unique(),
    /** sha256 of the one-time token sent in the link; the token itself is never stored. */
    tokenHash: text().notNull(),
    companyName: text().notNull(),
    bizRegNo: text(),
    contactName: text().notNull(),
    email: text().notNull(),
    message: text(),
    categoryIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** Existing (prospect) supplier record the invitee completes, if the buyer registered it first. */
    supplierId: uuid().references(() => suppliers.id, { onDelete: 'set null' }),
    status: text({ enum: ['sent', 'registered', 'revoked'] })
      .notNull()
      .default('sent'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    registeredAt: timestamp({ withTimezone: true }),
    registeredUserId: uuid().references(() => users.id, { onDelete: 'set null' }),
    invitedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('supplier_invitations_token_uq').on(t.tokenHash),
    index('supplier_invitations_email_idx').on(sql`lower(${t.email})`),
  ],
);

/**
 * Onboarding application (등록 신청): what the supplier submits for approval.
 * draft → submitted → approved | rejected, or submitted → returned (보완 요청) → submitted.
 */
export const supplierApplications = pgTable(
  'supplier_applications',
  {
    id: id(),
    code: text().notNull().unique(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    invitationId: uuid().references(() => supplierInvitations.id, { onDelete: 'set null' }),
    status: text({ enum: ['draft', 'submitted', 'returned', 'approved', 'rejected'] })
      .notNull()
      .default('draft'),
    bankName: text(),
    bankAccountHolder: text(),
    /** AES-GCM encrypted account number; only the masked form is shown by default. */
    bankAccountEnc: text(),
    bankAccountMasked: text(),
    /** Supplier's note to the reviewer (main products, capacity, ...). */
    introduction: text(),
    submittedAt: timestamp({ withTimezone: true }),
    submitCount: integer().notNull().default(0),
    reviewedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp({ withTimezone: true }),
    /** Reason given with the last return/approve/reject decision. */
    decisionReason: text(),
    history: jsonb()
      .$type<Array<{ at: string; status: string; by: string; reason?: string }>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    ...timestamps,
  },
  (t) => [
    index('supplier_applications_status_idx').on(t.status),
    uniqueIndex('supplier_applications_open_uq')
      .on(t.supplierId)
      .where(sql`${t.status} in ('draft', 'submitted', 'returned')`),
  ],
);

/**
 * Supplier documents (business licence, bank statement, certifications) with expiry.
 * Renewing a document adds a new row that supersedes the previous one of the same type.
 */
export const supplierDocuments = pgTable(
  'supplier_documents',
  {
    id: id(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    docType: text().notNull(),
    title: text(),
    certNo: text(),
    issuer: text(),
    issuedOn: date({ mode: 'string' }),
    expiresOn: date({ mode: 'string' }),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    status: text({ enum: ['submitted', 'verified', 'rejected', 'superseded'] })
      .notNull()
      .default('submitted'),
    reviewNote: text(),
    reviewedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp({ withTimezone: true }),
    uploadedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    supersedesId: uuid(),
    /** Last expiry reminder sent: days-before threshold (60/30/7) or 0 once expired. */
    reminderStage: smallint(),
    ...timestamps,
  },
  (t) => [
    index('supplier_documents_supplier_idx').on(t.supplierId, t.docType),
    index('supplier_documents_expiry_idx')
      .on(t.expiresOn)
      .where(sql`${t.status} in ('submitted', 'verified')`),
  ],
);

/** Outbox for e-mail. The worker delivers via SMTP when configured. */
export const outboundMessages = pgTable(
  'outbound_messages',
  {
    id: id(),
    toAddress: text().notNull(),
    subject: text().notNull(),
    body: text().notNull(),
    status: text({ enum: ['queued', 'sent', 'failed', 'not_configured'] })
      .notNull()
      .default('queued'),
    attempts: integer().notNull().default(0),
    lastError: text(),
    relatedType: text(),
    relatedId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
  },
  (t) => [index('outbound_messages_status_idx').on(t.status, t.createdAt)],
);
