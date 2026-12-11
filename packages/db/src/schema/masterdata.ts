import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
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
