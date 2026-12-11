import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, timestamps } from './_common.js';

export const orgUnits = pgTable(
  'org_units',
  {
    id: id(),
    unitType: text({ enum: ['company', 'plant', 'purchasing_org', 'department'] }).notNull(),
    code: text().notNull(),
    name: text().notNull(),
    parentId: uuid().references((): AnyPgColumn => orgUnits.id, { onDelete: 'restrict' }),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex('org_units_type_code_uq').on(t.unitType, t.code)],
);

export const currencies = pgTable('currencies', {
  code: text().primaryKey(),
  name: text().notNull(),
  decimals: integer().notNull().default(2),
  active: boolean().notNull().default(true),
});

export const uoms = pgTable('uoms', {
  code: text().primaryKey(),
  name: text().notNull(),
  dimension: text({ enum: ['count', 'length', 'mass', 'volume', 'area', 'time', 'other'] })
    .notNull()
    .default('count'),
  active: boolean().notNull().default(true),
});

export const paymentTerms = pgTable('payment_terms', {
  code: text().primaryKey(),
  name: text().notNull(),
  days: integer().notNull().default(0),
  active: boolean().notNull().default(true),
});

export const itemCategories = pgTable(
  'item_categories',
  {
    id: id(),
    code: text().notNull().unique(),
    name: text().notNull(),
    parentId: uuid().references((): AnyPgColumn => itemCategories.id, { onDelete: 'restrict' }),
    level: integer().notNull().default(1),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [index('item_categories_parent_idx').on(t.parentId)],
);

export const items = pgTable(
  'items',
  {
    id: id(),
    code: text().notNull().unique(),
    name: text().notNull(),
    spec: text(),
    itemType: text({ enum: ['raw', 'component', 'semi', 'finished', 'service', 'mro'] }).notNull(),
    categoryId: uuid().references(() => itemCategories.id, { onDelete: 'set null' }),
    uom: text()
      .notNull()
      .references(() => uoms.code),
    status: text({ enum: ['active', 'inactive', 'obsolete'] })
      .notNull()
      .default('active'),
    drawingNo: text(),
    makerName: text(),
    makerPartNo: text(),
    attributes: jsonb().notNull().default({}),
    ...timestamps,
  },
  (t) => [
    index('items_category_idx').on(t.categoryId),
    index('items_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
    index('items_spec_trgm_idx').using('gin', sql`${t.spec} gin_trgm_ops`),
  ],
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: id(),
    code: text().notNull().unique(),
    name: text().notNull(),
    bizRegNo: text().notNull(),
    ceoName: text(),
    country: text().notNull().default('KR'),
    address: text(),
    phone: text(),
    email: text(),
    website: text(),
    currency: text()
      .notNull()
      .default('KRW')
      .references(() => currencies.code),
    status: text({ enum: ['prospect', 'pending', 'approved', 'suspended', 'blocked'] })
      .notNull()
      .default('prospect'),
    grade: text(),
    memo: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('suppliers_biz_reg_no_uq').on(t.bizRegNo),
    index('suppliers_status_idx').on(t.status),
    index('suppliers_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
  ],
);

export const supplierContacts = pgTable(
  'supplier_contacts',
  {
    id: id(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    email: text(),
    phone: text(),
    title: text(),
    isPrimary: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [index('supplier_contacts_supplier_idx').on(t.supplierId)],
);

/** 소싱그룹: categories a supplier is qualified to supply. */
export const supplierCategories = pgTable(
  'supplier_categories',
  {
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    categoryId: uuid()
      .notNull()
      .references(() => itemCategories.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.supplierId, t.categoryId] })],
);

/**
 * BOM header: one revision of the bill of materials of a parent item.
 * Lifecycle draft → released → obsolete; only drafts are editable, and at most one revision
 * per (item, bomType) is released at a time.
 */
export const bomHeaders = pgTable(
  'bom_headers',
  {
    id: id(),
    itemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    /** engineering (EBOM, design) or manufacturing (MBOM, used for explosion and sourcing). */
    bomType: text({ enum: ['engineering', 'manufacturing'] })
      .notNull()
      .default('manufacturing'),
    revision: text().notNull(),
    status: text({ enum: ['draft', 'released', 'obsolete'] })
      .notNull()
      .default('draft'),
    /** Quantity of the parent the line quantities refer to (usually 1). */
    baseQty: numeric({ precision: 18, scale: 6, mode: 'number' }).notNull().default(1),
    description: text(),
    /** Engineering change order reference and reason for this revision. */
    ecoNo: text(),
    changeReason: text(),
    effectiveFrom: date({ mode: 'string' }),
    effectiveTo: date({ mode: 'string' }),
    releasedAt: timestamp({ withTimezone: true }),
    releasedBy: uuid(),
    createdBy: uuid(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('bom_headers_item_type_rev_uq').on(t.itemId, t.bomType, t.revision),
    uniqueIndex('bom_headers_one_released_uq').on(t.itemId, t.bomType).where(sql`${t.status} = 'released'`),
    index('bom_headers_item_idx').on(t.itemId),
  ],
);

export const bomLines = pgTable(
  'bom_lines',
  {
    id: id(),
    bomId: uuid()
      .notNull()
      .references(() => bomHeaders.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    componentItemId: uuid()
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    qty: numeric({ precision: 18, scale: 6, mode: 'number' }).notNull(),
    uom: text()
      .notNull()
      .references(() => uoms.code),
    /** Expected scrap/loss in percent; explosion multiplies by (1 + scrapPct/100). */
    scrapPct: numeric({ precision: 6, scale: 3, mode: 'number' }).notNull().default(0),
    /** buy: purchased, make: produced in-house, consigned: 사급 (supplied to the vendor). */
    procurement: text({ enum: ['buy', 'make', 'consigned'] })
      .notNull()
      .default('buy'),
    /** Reference designators / mounting position. */
    position: text(),
    remark: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('bom_lines_bom_line_uq').on(t.bomId, t.lineNo),
    index('bom_lines_component_idx').on(t.componentItemId),
  ],
);

/**
 * Approved Vendor List: which suppliers may supply an item, or a whole item category.
 * Item-level entries override category-level ones for the same supplier.
 */
export const avlEntries = pgTable(
  'avl_entries',
  {
    id: id(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    itemId: uuid().references(() => items.id, { onDelete: 'cascade' }),
    categoryId: uuid().references(() => itemCategories.id, { onDelete: 'cascade' }),
    status: text({ enum: ['candidate', 'approved', 'conditional', 'suspended'] })
      .notNull()
      .default('candidate'),
    /** 1 = primary source. */
    priority: integer().notNull().default(1),
    /** Planned allocation share in percent (approved + conditional of one item ≤ 100). */
    sharePct: numeric({ precision: 5, scale: 2, mode: 'number' }),
    supplierPartNo: text(),
    leadTimeDays: integer(),
    moq: numeric({ precision: 18, scale: 6, mode: 'number' }),
    validFrom: date({ mode: 'string' }),
    validTo: date({ mode: 'string' }),
    note: text(),
    statusReason: text(),
    approvedAt: timestamp({ withTimezone: true }),
    approvedBy: uuid(),
    ...timestamps,
  },
  (t) => [
    check('avl_entries_target_ck', sql`(${t.itemId} is null) <> (${t.categoryId} is null)`),
    uniqueIndex('avl_entries_item_supplier_uq')
      .on(t.itemId, t.supplierId)
      .where(sql`${t.itemId} is not null`),
    uniqueIndex('avl_entries_category_supplier_uq')
      .on(t.categoryId, t.supplierId)
      .where(sql`${t.categoryId} is not null`),
    index('avl_entries_supplier_idx').on(t.supplierId),
  ],
);
