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
import { suppliers } from './masterdata.js';
import { files } from './onboarding.js';
import { users } from './platform.js';

const amount = () => numeric({ precision: 20, scale: 2, mode: 'number' });

export type RiskLevelValue = 'low' | 'medium' | 'high' | 'critical';
export type RiskDimensionValue = 'financial' | 'supply' | 'performance' | 'compliance' | 'events';

/** One dimension of a supplier's risk score; `score` is null when there is no data. */
export interface RiskDimensionScore {
  score: number | null;
  /** Why the score is what it is, most significant first. */
  drivers: string[];
}

/**
 * Latest computed risk of each supplier (ADR-0016). Recomputed nightly and whenever an event,
 * financial statement or ESG review of the supplier changes. Higher is riskier (0–100).
 */
export const supplierRiskScores = pgTable(
  'supplier_risk_scores',
  {
    supplierId: uuid()
      .primaryKey()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    score: numeric({ precision: 5, scale: 1, mode: 'number' }).notNull(),
    level: text({ enum: ['low', 'medium', 'high', 'critical'] }).notNull(),
    dimensions: jsonb().$type<Record<RiskDimensionValue, RiskDimensionScore>>().notNull(),
    previousLevel: text({ enum: ['low', 'medium', 'high', 'critical'] }),
    levelChangedAt: timestamp({ withTimezone: true }),
    computedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('supplier_risk_scores_level_idx').on(t.level, t.score)],
);

export interface RiskEventNote {
  at: string;
  by: string | null;
  text: string;
}

/** Something that happened to a supplier and threatens supply: a fire, an insolvency, sanctions. */
export const riskEvents = pgTable(
  'risk_events',
  {
    id: id(),
    code: text().notNull().unique(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    category: text({
      enum: [
        'financial',
        'quality',
        'delivery',
        'disaster',
        'geopolitical',
        'compliance',
        'labor',
        'cyber',
        'other',
      ],
    }).notNull(),
    severity: text({ enum: ['low', 'medium', 'high', 'critical'] }).notNull(),
    status: text({ enum: ['open', 'monitoring', 'closed'] })
      .notNull()
      .default('open'),
    title: text().notNull(),
    description: text().notNull(),
    occurredOn: date({ mode: 'string' }).notNull(),
    source: text(),
    impact: text(),
    mitigation: text(),
    notes: jsonb().$type<RiskEventNote[]>().notNull().default([]),
    reportedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    closedAt: timestamp({ withTimezone: true }),
    closedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    closeComment: text(),
    ...timestamps,
  },
  (t) => [
    index('risk_events_supplier_idx').on(t.supplierId, t.status),
    index('risk_events_status_idx').on(t.status, t.severity),
  ],
);

/** A supplier's financial statement for one fiscal year, in millions of KRW. */
export const supplierFinancials = pgTable(
  'supplier_financials',
  {
    id: id(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    fiscalYear: integer().notNull(),
    revenue: amount(),
    operatingProfit: amount(),
    netIncome: amount(),
    totalAssets: amount(),
    totalLiabilities: amount(),
    currentAssets: amount(),
    currentLiabilities: amount(),
    creditRating: text(),
    ratedBy: text(),
    source: text(),
    note: text(),
    updatedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [uniqueIndex('supplier_financials_uq').on(t.supplierId, t.fiscalYear)],
);

export interface EsgQuestion {
  key: string;
  section: 'environment' | 'social' | 'governance';
  text: string;
  help?: string | null;
  type: 'yes_no' | 'choice' | 'number' | 'text';
  options?: Array<{ value: string; label: string; points: number }>;
  /** Points of the best answer; 0 for unscored questions. */
  points: number;
  /** yes_no: whether "yes" earns the points. */
  yesIsGood: boolean;
  required: boolean;
  evidence: 'none' | 'optional' | 'on_yes' | 'required';
}

/** A versioned ESG self-assessment questionnaire. Saving a used version makes a new one. */
export const esgQuestionnaires = pgTable(
  'esg_questionnaires',
  {
    id: id(),
    code: text().notNull(),
    version: integer().notNull().default(1),
    name: text().notNull(),
    description: text(),
    questions: jsonb().$type<EsgQuestion[]>().notNull(),
    includeMinerals: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [uniqueIndex('esg_questionnaires_uq').on(t.code, t.version)],
);

/** One round of sending a questionnaire to a set of suppliers. */
export const esgCampaigns = pgTable(
  'esg_campaigns',
  {
    id: id(),
    code: text().notNull().unique(),
    name: text().notNull(),
    questionnaireId: uuid()
      .notNull()
      .references(() => esgQuestionnaires.id, { onDelete: 'restrict' }),
    status: text({ enum: ['draft', 'open', 'closed', 'cancelled'] })
      .notNull()
      .default('draft'),
    dueDate: date({ mode: 'string' }),
    message: text(),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    launchedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    ...timestamps,
  },
  (t) => [index('esg_campaigns_status_idx').on(t.status)],
);

export interface EsgAnswer {
  value: boolean | number | string | null;
  comment?: string | null;
}

export interface MineralDeclaration {
  metals: Array<'tin' | 'tantalum' | 'tungsten' | 'gold' | 'cobalt' | 'mica'>;
  policy?: boolean | null;
  smelters: Array<{
    metal: 'tin' | 'tantalum' | 'tungsten' | 'gold' | 'cobalt' | 'mica';
    name: string;
    smelterId?: string | null;
    country?: string | null;
    status: 'conformant' | 'active' | 'non_conformant' | 'unknown';
  }>;
  note?: string | null;
}

/** One supplier's answers in a campaign. */
export const esgResponses = pgTable(
  'esg_responses',
  {
    id: id(),
    campaignId: uuid()
      .notNull()
      .references(() => esgCampaigns.id, { onDelete: 'cascade' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    status: text({ enum: ['requested', 'draft', 'submitted', 'returned', 'accepted', 'expired'] })
      .notNull()
      .default('requested'),
    round: integer().notNull().default(1),
    answers: jsonb().$type<Record<string, EsgAnswer>>().notNull().default({}),
    minerals: jsonb().$type<MineralDeclaration>(),
    /** 0–100, computed on submission. */
    score: numeric({ precision: 5, scale: 1, mode: 'number' }),
    sectionScores: jsonb().$type<Record<string, number | null>>(),
    rating: text(),
    submittedAt: timestamp({ withTimezone: true }),
    submittedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp({ withTimezone: true }),
    reviewedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewComment: text(),
    reminderStage: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('esg_responses_uq').on(t.campaignId, t.supplierId),
    index('esg_responses_supplier_idx').on(t.supplierId, t.status),
  ],
);

export const esgResponseFiles = pgTable(
  'esg_response_files',
  {
    id: id(),
    responseId: uuid()
      .notNull()
      .references(() => esgResponses.id, { onDelete: 'cascade' }),
    questionKey: text().notNull(),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    uploadedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('esg_response_files_response_idx').on(t.responseId, t.questionKey)],
);
