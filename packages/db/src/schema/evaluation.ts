import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, timestamps } from './_common.js';
import { suppliers } from './masterdata.js';
import { files } from './onboarding.js';
import { users } from './platform.js';
import { approvalRequests } from './sourcing.js';

const score = () => numeric({ precision: 7, scale: 2, mode: 'number' });

/** QCDD + ESG. */
export const EVALUATION_AREAS = ['quality', 'cost', 'delivery', 'development', 'esg'] as const;
export type EvaluationArea = (typeof EVALUATION_AREAS)[number];

/** Metrics the server measures from SRM data; `manual` values are entered by an evaluator. */
export const EVALUATION_METRIC_SOURCES = [
  'manual',
  'quality_cert',
  'esg_cert',
  'contract_coverage',
  'rfx_response_rate',
  'rfx_price_index',
  'po_otd',
  'receipt_ppm',
  'inspection_lar',
  'esg_score',
] as const;
export type EvaluationMetricSource = (typeof EVALUATION_METRIC_SOURCES)[number];

/** One line of an evaluation sheet (ADR-0013). */
export interface EvaluationCriterion {
  /** Stable within the template, e.g. `Q1`. */
  key: string;
  area: EvaluationArea;
  name: string;
  description: string | null;
  /** Points out of the template's 100. */
  weight: number;
  /** `rating`: evaluator gives 1–5 (score = rating × 20). `metric`: a measured value mapped by bands. */
  method: 'rating' | 'metric';
  source: EvaluationMetricSource | null;
  unit: string | null;
  higherIsBetter: boolean;
  /**
   * Checked in order: the first band the value reaches (≥ `at` when higher is better, ≤ `at`
   * otherwise) gives the score; no band gives `elseScore`.
   */
  bands: Array<{ at: number; score: number }>;
  elseScore: number;
}

export interface EvaluationGradeBand {
  grade: string;
  /** Lowest total (0–100) that still earns the grade. */
  min: number;
  label: string;
  /** What the grade means for the supplier (shown on the portal), e.g. "물량 우선 배정". */
  consequence: string | null;
}

export const evaluationTemplates = pgTable('evaluation_templates', {
  id: id(),
  code: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  criteria: jsonb().$type<EvaluationCriterion[]>().notNull(),
  grades: jsonb().$type<EvaluationGradeBand[]>().notNull(),
  /** Grades that get a corrective action request drafted when results are published. */
  carGrades: text().array().notNull().default(sql`'{}'::text[]`),
  active: boolean().notNull().default(true),
  /** Bumped on every change; cycles keep their own copy of the sheet. */
  revision: integer().notNull().default(1),
  updatedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
});

/** Metric value measured (or entered) for one supplier, with a short note on where it came from. */
export interface EvaluationMetricValue {
  value: number | null;
  detail: string;
}

export interface EvaluationAdjustment {
  score: number | null;
  na: boolean;
  reason: string;
  by: string;
  at: string;
  /** Score before the adjustment (for the audit view). */
  from: number | null;
}

/** An evaluation round over a period for a set of suppliers, scored by assigned evaluators. */
export const evaluationCycles = pgTable(
  'evaluation_cycles',
  {
    id: id(),
    code: text().notNull().unique(),
    name: text().notNull(),
    templateId: uuid().references(() => evaluationTemplates.id, { onDelete: 'set null' }),
    templateCode: text().notNull(),
    templateRevision: integer().notNull(),
    criteria: jsonb().$type<EvaluationCriterion[]>().notNull(),
    grades: jsonb().$type<EvaluationGradeBand[]>().notNull(),
    carGrades: text().array().notNull().default(sql`'{}'::text[]`),
    periodStart: date({ mode: 'string' }).notNull(),
    periodEnd: date({ mode: 'string' }).notNull(),
    /** Evaluators' deadline. */
    dueDate: date({ mode: 'string' }).notNull(),
    /** Days after publication in which a supplier may object. */
    objectionDays: smallint().notNull().default(14),
    status: text({ enum: ['draft', 'scoring', 'review', 'approving', 'published', 'cancelled'] })
      .notNull()
      .default('draft'),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    approvalRequestId: uuid().references(() => approvalRequests.id, { onDelete: 'set null' }),
    startedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    publishedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    /** Last evaluator reminder sent: days before the due date (3) or 0 once overdue. */
    reminderStage: smallint(),
    ...timestamps,
  },
  (t) => [index('evaluation_cycles_status_idx').on(t.status)],
);

export const evaluationEvaluators = pgTable(
  'evaluation_evaluators',
  {
    cycleId: uuid()
      .notNull()
      .references(() => evaluationCycles.id, { onDelete: 'cascade' }),
    area: text({ enum: EVALUATION_AREAS }).notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.cycleId, t.area, t.userId] }),
    index('evaluation_evaluators_user_idx').on(t.userId),
  ],
);

/** One supplier in one cycle. Totals are stored when scoring closes and kept current afterwards. */
export const evaluationScorecards = pgTable(
  'evaluation_scorecards',
  {
    id: id(),
    cycleId: uuid()
      .notNull()
      .references(() => evaluationCycles.id, { onDelete: 'cascade' }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    /** Measured metrics by source (refreshed at start and at close). */
    metrics: jsonb().$type<Record<string, EvaluationMetricValue>>().notNull().default({}),
    metricsAt: timestamp({ withTimezone: true }),
    /** Reviewer overrides by criterion key. */
    adjustments: jsonb().$type<Record<string, EvaluationAdjustment>>().notNull().default({}),
    totalScore: score(),
    grade: text(),
    rank: integer(),
    previousGrade: text(),
    previousScore: score(),
    /** Feedback to the supplier (shown on the portal once published). */
    feedback: text(),
    acknowledgedAt: timestamp({ withTimezone: true }),
    acknowledgedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('evaluation_scorecards_uq').on(t.cycleId, t.supplierId),
    index('evaluation_scorecards_supplier_idx').on(t.supplierId),
  ],
);

/** An evaluator's entry for one criterion of one scorecard. */
export const evaluationScores = pgTable(
  'evaluation_scores',
  {
    id: id(),
    scorecardId: uuid()
      .notNull()
      .references(() => evaluationScorecards.id, { onDelete: 'cascade' }),
    criterionKey: text().notNull(),
    evaluatorId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** 1–5 for rating criteria. */
    rating: smallint(),
    /** Entered metric value for manual metric criteria. */
    value: numeric({ precision: 20, scale: 4, mode: 'number' }),
    /** Not applicable to this supplier (excluded; the other weights are scaled up). */
    na: boolean().notNull().default(false),
    /** Internal remark (never shown to the supplier). */
    comment: text(),
    ...timestamps,
  },
  (t) => [uniqueIndex('evaluation_scores_uq').on(t.scorecardId, t.criterionKey, t.evaluatorId)],
);

export const evaluationObjections = pgTable(
  'evaluation_objections',
  {
    id: id(),
    scorecardId: uuid()
      .notNull()
      .references(() => evaluationScorecards.id, { onDelete: 'cascade' }),
    criterionKey: text(),
    body: text().notNull(),
    submittedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    status: text({ enum: ['open', 'accepted', 'rejected'] })
      .notNull()
      .default('open'),
    response: text(),
    respondedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    respondedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('evaluation_objections_scorecard_idx').on(t.scorecardId)],
);

// ---------------------------------------------------------------- corrective actions

export const CAR_SOURCES = ['evaluation', 'quality', 'delivery', 'audit', 'other'] as const;
export const CAR_SEVERITIES = ['minor', 'major', 'critical'] as const;

export interface CarFinding {
  title: string;
  detail: string | null;
  criterionKey: string | null;
}

/** Supplier's plan (8D-style) or completion report. */
export interface CarResponseContent {
  containment?: string | null;
  rootCause?: string | null;
  correctiveAction?: string | null;
  preventiveAction?: string | null;
  owner?: string | null;
  targetDate?: string | null;
  /** Completion report. */
  result?: string | null;
}

/**
 * Corrective action request (시정조치 요구). The supplier answers with a plan, carries it out and
 * reports completion with evidence; the buyer accepts or returns each step.
 */
export const correctiveActions = pgTable(
  'corrective_actions',
  {
    id: id(),
    code: text().notNull().unique(),
    title: text().notNull(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    source: text({ enum: CAR_SOURCES }).notNull().default('other'),
    scorecardId: uuid().references(() => evaluationScorecards.id, { onDelete: 'set null' }),
    severity: text({ enum: CAR_SEVERITIES }).notNull().default('minor'),
    description: text().notNull(),
    findings: jsonb().$type<CarFinding[]>().notNull().default([]),
    status: text({
      enum: [
        'draft',
        'issued',
        'plan_submitted',
        'in_progress',
        'completion_submitted',
        'closed',
        'cancelled',
      ],
    })
      .notNull()
      .default('draft'),
    ownerId: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** Plan due. */
    responseDueDate: date({ mode: 'string' }),
    /** Completion due (from the accepted plan unless the buyer set one). */
    completionDueDate: date({ mode: 'string' }),
    issuedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    closeComment: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    /** e.g. `plan:3`, `plan:0`, `done:7`, `done:0`: last reminder sent. */
    reminderStage: text(),
    ...timestamps,
  },
  (t) => [
    index('corrective_actions_supplier_idx').on(t.supplierId),
    index('corrective_actions_status_idx').on(t.status),
    index('corrective_actions_scorecard_idx').on(t.scorecardId),
  ],
);

export const carResponses = pgTable(
  'car_responses',
  {
    id: id(),
    carId: uuid()
      .notNull()
      .references(() => correctiveActions.id, { onDelete: 'cascade' }),
    kind: text({ enum: ['plan', 'completion'] }).notNull(),
    round: smallint().notNull(),
    content: jsonb().$type<CarResponseContent>().notNull(),
    submittedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    submittedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    decision: text({ enum: ['accepted', 'rejected'] }),
    reviewComment: text(),
    reviewedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp({ withTimezone: true }),
  },
  (t) => [uniqueIndex('car_responses_uq').on(t.carId, t.kind, t.round)],
);

/** Evidence files. Supplier uploads stay unattached (`responseId` null) until sent with a response. */
export const carAttachments = pgTable(
  'car_attachments',
  {
    id: id(),
    carId: uuid()
      .notNull()
      .references(() => correctiveActions.id, { onDelete: 'cascade' }),
    responseId: uuid().references(() => carResponses.id, { onDelete: 'set null' }),
    fileId: uuid()
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    party: text({ enum: ['buyer', 'supplier'] }).notNull(),
    uploadedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('car_attachments_car_idx').on(t.carId)],
);
