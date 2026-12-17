import {
  correctiveActions,
  type Db,
  type DbOrTx,
  type EvaluationCriterion,
  type EvaluationGradeBand,
  type EvaluationMetricSource,
  evaluationCycles,
  evaluationEvaluators,
  evaluationObjections,
  evaluationScorecards,
  evaluationScores,
  evaluationTemplates,
  itemCategories,
  roles,
  supplierCategories,
  suppliers,
  userRoles,
  users,
} from '@zaidentia/db';
import {
  EVALUATION_AREA_LABELS,
  EVALUATION_CYCLE_STATUS_LABELS,
  EVALUATION_METRIC_LABELS,
  EVALUATION_REMINDER_DAYS,
  type EvaluationAdjustInput,
  type EvaluationArea,
  type EvaluationCycleCreateInput,
  type EvaluationCycleListInput,
  type EvaluationCycleStatus,
  type EvaluationCycleUpdateInput,
  type EvaluationObjectionResolveInput,
  type EvaluationScoreSaveInput,
  type EvaluationTemplateSaveInput,
  OBJECTION_STATUS_LABELS,
  type Page,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, inArray, lt, ne, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import type { ApprovalRequestRow, ApprovalService } from '../approvals/approval.service.js';
import { koDate } from '../contracts/render.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';
import { type CarService, type CarSummary, evaluationPrefill } from './car.service.js';
import { measureMetrics } from './metrics.js';
import {
  type CriterionResult,
  computeScorecard,
  needsEvaluator,
  ranks,
  type ScorecardResult,
  type ScoreEntry,
  validateSheet,
} from './scoring.js';

export const EVALUATION_APPROVAL = 'evaluation';

type CycleRow = typeof evaluationCycles.$inferSelect;
type ScorecardRow = typeof evaluationScorecards.$inferSelect;
type TemplateRow = typeof evaluationTemplates.$inferSelect;

/** A criterion scored below this (0–100) is listed as a weakness on the result and in CARs. */
export const WEAK_SCORE = 60;

export interface CriterionView extends EvaluationCriterion {
  areaLabel: string;
  sourceLabel: string | null;
  needsEvaluator: boolean;
}

export interface EvaluationTemplateView {
  id: string;
  code: string;
  name: string;
  description: string | null;
  criteria: CriterionView[];
  areas: Array<{ area: EvaluationArea; label: string; weight: number }>;
  grades: EvaluationGradeBand[];
  carGrades: string[];
  active: boolean;
  revision: number;
  updatedAt: string;
}

export interface CycleSummary {
  id: string;
  code: string;
  name: string;
  status: EvaluationCycleStatus;
  statusLabel: string;
  template: { code: string; revision: number };
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  overdue: boolean;
  supplierCount: number;
  progress: { entered: number; expected: number; percent: number };
  owner: string | null;
  publishedAt: string | null;
}

export interface ScorecardRowView {
  id: string;
  supplier: { id: string; code: string; name: string };
  total: number | null;
  grade: string | null;
  rank: number | null;
  previousGrade: string | null;
  complete: boolean;
  missing: number;
  areas: Record<string, number | null>;
  weak: number;
  openObjections: number;
  cars: number;
}

export interface CycleDetail extends CycleSummary {
  criteria: CriterionView[];
  grades: EvaluationGradeBand[];
  carGrades: string[];
  objectionDays: number;
  objectionUntil: string | null;
  evaluators: Array<{
    area: EvaluationArea;
    areaLabel: string;
    needed: boolean;
    users: Array<{ id: string; name: string; email: string; entered: number; expected: number }>;
  }>;
  scorecards: ScorecardRowView[];
  gradeCounts: Record<string, number>;
  average: number | null;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  cancelReason: string | null;
  warnings: string[];
  /** Areas the caller is an evaluator for. */
  myAreas: EvaluationArea[];
  can: { edit: boolean; start: boolean; close: boolean; submit: boolean; cancel: boolean; score: boolean };
}

export interface SheetView {
  cycle: CycleSummary;
  areas: EvaluationArea[];
  criteria: CriterionView[];
  rows: Array<{
    scorecardId: string;
    supplier: { id: string; code: string; name: string };
    entries: Record<
      string,
      { rating: number | null; value: number | null; na: boolean; comment: string | null }
    >;
    done: number;
  }>;
  progress: { entered: number; expected: number };
  editable: boolean;
}

export interface ScorecardDetail {
  id: string;
  cycle: {
    id: string;
    code: string;
    name: string;
    status: EvaluationCycleStatus;
    statusLabel: string;
    periodStart: string;
    periodEnd: string;
    publishedAt: string | null;
  };
  supplier: { id: string; code: string; name: string };
  total: number | null;
  grade: string | null;
  gradeLabel: string | null;
  consequence: string | null;
  rank: number | null;
  of: number;
  previousGrade: string | null;
  previousScore: number | null;
  complete: boolean;
  areas: ScorecardResult['areas'];
  criteria: Array<
    CriterionResult & {
      areaLabel: string;
      weak: boolean;
      adjustment: {
        score: number | null;
        na: boolean;
        reason: string;
        by: string;
        at: string;
        from: number | null;
      } | null;
      evaluations: Array<{
        evaluator: string;
        rating: number | null;
        value: number | null;
        na: boolean;
        comment: string | null;
      }>;
    }
  >;
  grades: EvaluationGradeBand[];
  carGrades: string[];
  feedback: string | null;
  acknowledgedAt: string | null;
  objections: Array<{
    id: string;
    criterionKey: string | null;
    criterionName: string | null;
    body: string;
    status: 'open' | 'accepted' | 'rejected';
    statusLabel: string;
    response: string | null;
    createdAt: string;
    respondedAt: string | null;
  }>;
  cars: CarSummary[];
  history: Array<{
    cycleCode: string;
    cycleName: string;
    periodEnd: string;
    total: number | null;
    grade: string | null;
  }>;
  can: { feedback: boolean; adjust: boolean; createCar: boolean; resolve: boolean };
}

/**
 * Supplier evaluation (ADR-0013): sheets of QCDD+ESG criteria, cycles scored by assigned
 * evaluators and measured metrics, review with audited adjustments, approval, publication on the
 * portal with objections, and CAR drafts for low grades.
 */
export class EvaluationService {
  constructor(
    private readonly db: Db,
    private readonly approvals: ApprovalService,
    private readonly cars: CarService,
    private readonly opts: { portalUrl: string },
  ) {
    approvals.register(EVALUATION_APPROVAL, {
      onApproved: (tx, req, actor) => this.onApproved(tx, req, actor),
      onClosed: (tx, req, outcome, actor) => this.onApprovalClosed(tx, req, outcome, actor),
    });
    cars.weakCriteria = async (db, scorecardId) => {
      const sc = await this.scorecardRow(db, scorecardId);
      const cycle = await this.cycleRow(db, sc.cycleId);
      const result = (await this.results(db, cycle, [sc])).get(sc.id)!;
      return weakOf(result);
    };
  }

  // ================================================================ templates

  async listTemplates(input: { includeInactive: boolean }, actor: Actor) {
    requirePermission(actor, 'evaluation:read');
    const rows = await this.db
      .select()
      .from(evaluationTemplates)
      .where(input.includeInactive ? undefined : eq(evaluationTemplates.active, true))
      .orderBy(asc(evaluationTemplates.code));
    return rows.map(templateView);
  }

  async getTemplate(ref: { templateId?: string; code?: string }, actor: Actor) {
    requirePermission(actor, 'evaluation:read');
    return templateView(await this.templateRow(this.db, ref));
  }

  async saveTemplate(input: EvaluationTemplateSaveInput, actor: Actor) {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const prev = input.templateId ? await this.templateRow(tx, { templateId: input.templateId }) : null;
      if (!prev) {
        if (!input.code || !input.name || !input.criteria || !input.grades) {
          throw new DomainError('VALIDATION', t`새 평가표에는 code, name, criteria, grades가 필요합니다.`);
        }
        const [dup] = await tx
          .select({ id: evaluationTemplates.id })
          .from(evaluationTemplates)
          .where(eq(evaluationTemplates.code, input.code.toUpperCase()));
        if (dup) throw new DomainError('CONFLICT', t`이미 있는 평가표 코드입니다: ${input.code}`);
      }
      const criteria = input.criteria?.map(normCriterion) ?? prev!.criteria;
      const grades = input.grades?.map((g) => ({ ...g, consequence: g.consequence ?? null })) ?? prev!.grades;
      const carGrades = input.carGrades ?? prev?.carGrades ?? [];
      validateSheet(criteria, grades, carGrades);
      const values = {
        name: input.name ?? prev!.name,
        description: input.description !== undefined ? input.description : (prev?.description ?? null),
        criteria,
        grades: [...grades].sort((a, b) => b.min - a.min),
        carGrades,
        active: input.active ?? prev?.active ?? true,
        updatedBy: actor.userId,
      };
      let row: TemplateRow;
      if (prev) {
        [row] = (await tx
          .update(evaluationTemplates)
          .set({ ...values, revision: prev.revision + 1, updatedAt: new Date() })
          .where(eq(evaluationTemplates.id, prev.id))
          .returning()) as [TemplateRow];
      } else {
        [row] = (await tx
          .insert(evaluationTemplates)
          .values({ code: input.code!.toUpperCase(), ...values })
          .returning()) as [TemplateRow];
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: prev ? 'evaluation.template.update' : 'evaluation.template.create',
        entityType: 'evaluation_template',
        entityId: row.id,
        summary: prev
          ? t`평가표 수정 ${row.code} r${row.revision} (항목 ${criteria.length}개)`
          : t`평가표 등록 ${row.code} r${row.revision} (항목 ${criteria.length}개)`,
      });
      return templateView(row);
    });
  }

  // ================================================================ cycles

  async listCycles(input: EvaluationCycleListInput, actor: Actor): Promise<Page<CycleSummary>> {
    if (input.mine) requirePermission(actor, 'evaluation:write');
    else requirePermission(actor, 'evaluation:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(evaluationCycles.status, input.statuses));
    if (input.mine) {
      filters.push(
        sql`exists (select 1 from ${evaluationEvaluators} e where e.cycle_id = ${evaluationCycles.id} and e.user_id = ${actor.userId})`,
      );
    }
    const where = and(...filters);
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(evaluationCycles)
        .where(where)
        .orderBy(desc(evaluationCycles.createdAt), desc(evaluationCycles.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(evaluationCycles).where(where),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.cycleSummary(this.db, r))),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  async getCycle(cycleId: string, actor: Actor, db: DbOrTx = this.db): Promise<CycleDetail> {
    if (!actor.permissions.has('evaluation:read')) requirePermission(actor, 'evaluation:write');
    const cycle = await this.cycleRow(db, cycleId);
    const summary = await this.cycleSummary(db, cycle);
    const cards = await this.scorecardRows(db, cycle.id);
    const results = await this.results(db, cycle, cards);
    const supplierMap = await this.suppliersOf(
      db,
      cards.map((c) => c.supplierId),
    );
    const evaluators = await this.evaluatorRows(db, cycle.id);
    const counts = await this.entryCounts(db, cycle);
    const humanAreas = new Set(cycle.criteria.filter(needsEvaluator).map((c) => c.area));
    const areas = [...new Set(cycle.criteria.map((c) => c.area))];
    const objections = cards.length
      ? await db
          .select({ scorecardId: evaluationObjections.scorecardId, n: count() })
          .from(evaluationObjections)
          .where(
            and(
              inArray(
                evaluationObjections.scorecardId,
                cards.map((c) => c.id),
              ),
              eq(evaluationObjections.status, 'open'),
            ),
          )
          .groupBy(evaluationObjections.scorecardId)
      : [];
    const carCounts = cards.length
      ? await db
          .select({ scorecardId: correctiveActions.scorecardId, n: count() })
          .from(correctiveActions)
          .where(
            and(
              inArray(
                correctiveActions.scorecardId,
                cards.map((c) => c.id),
              ),
              ne(correctiveActions.status, 'cancelled'),
            ),
          )
          .groupBy(correctiveActions.scorecardId)
      : [];
    const liveRanks = ranks(cards.map((c) => ({ id: c.id, total: results.get(c.id)!.total })));
    const scorecards: ScorecardRowView[] = cards
      .map((c) => {
        const r = results.get(c.id)!;
        return {
          id: c.id,
          supplier: supplierMap.get(c.supplierId)!,
          total: r.total,
          grade: r.grade,
          rank: liveRanks.get(c.id) ?? null,
          previousGrade: c.previousGrade,
          complete: r.complete,
          missing: r.missing.length,
          areas: Object.fromEntries(r.areas.map((a) => [a.area, a.score])),
          weak: weakOf(r).length,
          openObjections: objections.find((o) => o.scorecardId === c.id)?.n ?? 0,
          cars: carCounts.find((o) => o.scorecardId === c.id)?.n ?? 0,
        };
      })
      .sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || a.supplier.name.localeCompare(b.supplier.name));
    const scoredTotals = scorecards.map((s) => s.total).filter((tpl): tpl is number => tpl !== null);
    const gradeCounts: Record<string, number> = {};
    for (const g of cycle.grades) gradeCounts[g.grade] = 0;
    for (const s of scorecards) if (s.grade) gradeCounts[s.grade] = (gradeCounts[s.grade] ?? 0) + 1;

    const warnings: string[] = [];
    const missingAreas = [...humanAreas].filter((a) => !evaluators.some((e) => e.area === a));
    if (missingAreas.length && ['draft', 'scoring'].includes(cycle.status)) {
      warnings.push(t`평가자가 없는 영역: ${missingAreas.map((a) => EVALUATION_AREA_LABELS[a]).join(', ')}`);
    }
    if (cycle.status === 'draft' && !cards.length) warnings.push(t`대상 협력사가 없습니다.`);
    if (['scoring', 'review'].includes(cycle.status)) {
      const incomplete = scorecards.filter((s) => !s.complete).length;
      if (incomplete) {
        warnings.push(
          cycle.status === 'scoring'
            ? t`점수가 빠진 협력사 ${incomplete}곳 (평가자 입력 대기)`
            : t`점수가 빠진 협력사 ${incomplete}곳: 항목을 조정(점수 입력 또는 해당 없음)해야 결재를 올릴 수 있습니다.`,
        );
      }
    }
    const approval = cycle.approvalRequestId
      ? await this.approvals.get(cycle.approvalRequestId, actor, db).catch(() => null)
      : null;
    const myAreas = evaluators.filter((e) => e.userId === actor.userId).map((e) => e.area);
    const manage = actor.permissions.has('evaluation:manage');
    return {
      ...summary,
      criteria: cycle.criteria.map(criterionView),
      grades: cycle.grades,
      carGrades: cycle.carGrades,
      objectionDays: cycle.objectionDays,
      objectionUntil: cycle.publishedAt ? addDays(dayOf(cycle.publishedAt), cycle.objectionDays) : null,
      evaluators: areas.map((area) => ({
        area,
        areaLabel: EVALUATION_AREA_LABELS[area],
        needed: humanAreas.has(area),
        users: evaluators
          .filter((e) => e.area === area)
          .map((e) => ({
            id: e.userId,
            name: e.name,
            email: e.email,
            entered: counts.get(`${e.userId}|${area}`) ?? 0,
            expected:
              cards.length * cycle.criteria.filter((c) => c.area === area && needsEvaluator(c)).length,
          })),
      })),
      scorecards,
      gradeCounts,
      average: scoredTotals.length
        ? Math.round((scoredTotals.reduce((a, b) => a + b, 0) / scoredTotals.length) * 100) / 100
        : null,
      approval: approval
        ? { id: approval.id, code: approval.code, status: approval.status, statusLabel: approval.statusLabel }
        : null,
      cancelReason: cycle.cancelReason,
      warnings,
      myAreas: [...new Set(myAreas)],
      can: {
        edit: manage && (cycle.status === 'draft' || cycle.status === 'scoring'),
        start: manage && cycle.status === 'draft',
        close: manage && cycle.status === 'scoring',
        submit: manage && cycle.status === 'review',
        cancel: manage && ['draft', 'scoring', 'review'].includes(cycle.status),
        score: cycle.status === 'scoring' && myAreas.length > 0 && actor.permissions.has('evaluation:write'),
      },
    };
  }

  async createCycle(input: EvaluationCycleCreateInput, actor: Actor): Promise<CycleDetail> {
    requirePermission(actor, 'evaluation:manage');
    checkDates(input.periodStart, input.periodEnd, input.dueDate);
    return this.db.transaction(async (tx) => {
      const template = await this.templateRow(tx, { templateId: input.templateId, code: input.templateCode });
      if (!template.active) throw invalidState(t`사용 중지된 평가표입니다: ${template.code}`);
      const supplierIds = await this.resolveSuppliers(tx, input);
      const code = await nextNumber(tx, 'evaluation', {
        prefix: 'EVC',
        period: String(new Date().getFullYear()),
        pad: 4,
      });
      const [cycle] = await tx
        .insert(evaluationCycles)
        .values({
          code,
          name: input.name,
          templateId: template.id,
          templateCode: template.code,
          templateRevision: template.revision,
          criteria: template.criteria,
          grades: template.grades,
          carGrades: template.carGrades,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          dueDate: input.dueDate,
          objectionDays: input.objectionDays,
          ownerId: actor.userId,
        })
        .returning();
      if (supplierIds.length) {
        await tx
          .insert(evaluationScorecards)
          .values(supplierIds.map((supplierId) => ({ cycleId: cycle!.id, supplierId })));
      }
      for (const e of input.evaluators) await this.setEvaluators(tx, cycle!, e.area, e.users);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.cycle.create',
        entityType: 'evaluation_cycle',
        entityId: cycle!.id,
        summary: t`평가 회차 작성 ${code}: ${input.name} (${template.code}, 협력사 ${supplierIds.length}곳)`,
      });
      return this.getCycle(cycle!.id, actor, tx);
    });
  }

  async updateCycle(input: EvaluationCycleUpdateInput, actor: Actor): Promise<CycleDetail> {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const cycle = await this.lockCycle(tx, input.cycleId);
      if (cycle.status !== 'draft' && cycle.status !== 'scoring') {
        throw invalidState(t`${EVALUATION_CYCLE_STATUS_LABELS[cycle.status]} 상태에서는 바꿀 수 없습니다.`);
      }
      const draft = cycle.status === 'draft';
      const draftOnly = [
        'name',
        'periodStart',
        'periodEnd',
        'objectionDays',
        'addSuppliers',
        'removeSuppliers',
      ] as const;
      if (!draft && draftOnly.some((k) => input[k] !== undefined)) {
        throw invalidState(t`평가가 시작된 뒤에는 마감일과 평가자만 바꿀 수 있습니다.`);
      }
      const set: Partial<typeof evaluationCycles.$inferInsert> = {};
      if (input.name !== undefined) set.name = input.name;
      if (input.periodStart !== undefined) set.periodStart = input.periodStart;
      if (input.periodEnd !== undefined) set.periodEnd = input.periodEnd;
      if (input.objectionDays !== undefined) set.objectionDays = input.objectionDays;
      if (input.dueDate !== undefined) {
        set.dueDate = input.dueDate;
        set.reminderStage = null;
      }
      checkDates(
        set.periodStart ?? cycle.periodStart,
        set.periodEnd ?? cycle.periodEnd,
        set.dueDate ?? cycle.dueDate,
      );
      if (Object.keys(set).length) {
        await tx
          .update(evaluationCycles)
          .set({ ...set, updatedAt: new Date() })
          .where(eq(evaluationCycles.id, cycle.id));
      }
      const changes: string[] = Object.keys(set);
      if (input.addSuppliers?.length) {
        const ids = await this.resolveSuppliers(tx, { suppliers: input.addSuppliers, allApproved: false });
        await tx
          .insert(evaluationScorecards)
          .values(ids.map((supplierId) => ({ cycleId: cycle.id, supplierId })))
          .onConflictDoNothing();
        changes.push(t`협력사 추가 ${ids.length}`);
      }
      if (input.removeSuppliers?.length) {
        const ids = await Promise.all(
          input.removeSuppliers.map(async (r) => (await this.supplierRef(tx, r)).id),
        );
        await tx
          .delete(evaluationScorecards)
          .where(
            and(eq(evaluationScorecards.cycleId, cycle.id), inArray(evaluationScorecards.supplierId, ids)),
          );
        changes.push(t`협력사 제외 ${ids.length}`);
      }
      for (const e of input.setEvaluators ?? []) {
        const added = await this.setEvaluators(tx, cycle, e.area, e.users);
        changes.push(t`${EVALUATION_AREA_LABELS[e.area]} 평가자 ${e.users.length}명`);
        if (!draft && added.length) await this.mailEvaluators(tx, cycle, added);
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.cycle.update',
        entityType: 'evaluation_cycle',
        entityId: cycle.id,
        summary: t`평가 회차 수정 ${cycle.code}: ${changes.join(', ') || t`변경 없음`}`,
      });
      return this.getCycle(cycle.id, actor, tx);
    });
  }

  async startCycle(input: { cycleId: string; reason?: string }, actor: Actor): Promise<CycleDetail> {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const cycle = await this.lockCycle(tx, input.cycleId);
      if (cycle.status !== 'draft')
        throw invalidState(t`${EVALUATION_CYCLE_STATUS_LABELS[cycle.status]} 상태입니다.`);
      const cards = await this.scorecardRows(tx, cycle.id);
      if (!cards.length) throw new DomainError('VALIDATION', t`대상 협력사가 없습니다.`);
      if (cycle.dueDate < today()) throw new DomainError('VALIDATION', t`평가 마감일이 이미 지났습니다.`);
      const evaluators = await this.evaluatorRows(tx, cycle.id);
      const missing = [...new Set(cycle.criteria.filter(needsEvaluator).map((c) => c.area))].filter(
        (a) => !evaluators.some((e) => e.area === a),
      );
      if (missing.length) {
        throw new DomainError(
          'VALIDATION',
          t`평가자를 지정하지 않은 영역이 있습니다: ${missing.map((a) => EVALUATION_AREA_LABELS[a]).join(', ')}`,
        );
      }
      await this.refreshMetrics(tx, cycle, cards);
      const now = new Date();
      await tx
        .update(evaluationCycles)
        .set({ status: 'scoring', startedAt: now, updatedAt: now })
        .where(eq(evaluationCycles.id, cycle.id));
      await this.mailEvaluators(tx, cycle, evaluators);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.cycle.start',
        entityType: 'evaluation_cycle',
        entityId: cycle.id,
        summary: t`평가 시작 ${cycle.code}: 협력사 ${cards.length}곳, 평가자 ${new Set(evaluators.map((e) => e.userId)).size}명 (마감 ${cycle.dueDate})`,
        data: { reason: input.reason ?? null },
      });
      return this.getCycle(cycle.id, actor, tx);
    });
  }

  async closeCycle(input: { cycleId: string; reason?: string }, actor: Actor): Promise<CycleDetail> {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const cycle = await this.lockCycle(tx, input.cycleId);
      if (cycle.status !== 'scoring')
        throw invalidState(t`${EVALUATION_CYCLE_STATUS_LABELS[cycle.status]} 상태입니다.`);
      const cards = await this.scorecardRows(tx, cycle.id);
      await this.refreshMetrics(tx, cycle, cards);
      const now = new Date();
      await tx
        .update(evaluationCycles)
        .set({ status: 'review', closedAt: now, updatedAt: now })
        .where(eq(evaluationCycles.id, cycle.id));
      const stats = await this.persistTotals(tx, { ...cycle, status: 'review' });
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.cycle.close',
        entityType: 'evaluation_cycle',
        entityId: cycle.id,
        summary: t`평가 입력 마감 ${cycle.code}: 검토 단계 (점수 누락 ${stats.incomplete}곳)`,
        data: { reason: input.reason ?? null },
      });
      return this.getCycle(cycle.id, actor, tx);
    });
  }

  async submitCycle(input: { cycleId: string; reason?: string }, actor: Actor): Promise<CycleDetail> {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const cycle = await this.lockCycle(tx, input.cycleId);
      if (cycle.status !== 'review')
        throw invalidState(t`${EVALUATION_CYCLE_STATUS_LABELS[cycle.status]} 상태입니다.`);
      const stats = await this.persistTotals(tx, cycle);
      if (stats.incomplete) {
        throw new DomainError(
          'VALIDATION',
          t`점수가 빠진 협력사가 ${stats.incomplete}곳 있습니다. 빠진 항목을 조정(점수 입력 또는 해당 없음)한 뒤 올리세요.`,
        );
      }
      const detail = await this.getCycle(cycle.id, actor, tx);
      const cards = detail.scorecards;
      const adjustments = (await this.scorecardRows(tx, cycle.id)).reduce(
        (a, c) => a + Object.keys(c.adjustments).length,
        0,
      );
      const line = (s: ScorecardRowView) => ({
        supplier: s.supplier.name,
        total: s.total,
        grade: s.grade,
        previousGrade: s.previousGrade,
      });
      const req = await this.approvals.submit(
        tx,
        {
          subjectType: EVALUATION_APPROVAL,
          subjectId: cycle.id,
          title: t`${cycle.code} ${cycle.name} 결과`,
          snapshot: {
            cycleCode: cycle.code,
            name: cycle.name,
            template: `${cycle.templateCode} r${cycle.templateRevision}`,
            period: `${cycle.periodStart} ~ ${cycle.periodEnd}`,
            supplierCount: cards.length,
            average: detail.average,
            gradeCounts: cycle.grades.map((g) => ({
              grade: g.grade,
              label: g.label,
              count: detail.gradeCounts[g.grade] ?? 0,
            })),
            top: cards.slice(0, 5).map(line),
            bottom: cards.length > 5 ? cards.slice(-5).reverse().map(line) : [],
            downgraded: cards
              .filter(
                (s) =>
                  s.previousGrade &&
                  s.grade &&
                  gradeIndex(cycle.grades, s.grade) > gradeIndex(cycle.grades, s.previousGrade),
              )
              .map(line),
            carTargets: cards.filter((s) => s.grade && cycle.carGrades.includes(s.grade)).map(line),
            adjustments,
          },
          amount: null,
          currency: null,
          reason: input.reason,
        },
        actor,
      );
      await tx
        .update(evaluationCycles)
        .set({ status: 'approving', approvalRequestId: req.id, updatedAt: new Date() })
        .where(eq(evaluationCycles.id, cycle.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.cycle.submit',
        entityType: 'evaluation_cycle',
        entityId: cycle.id,
        summary: t`평가 결과 결재 상신 ${cycle.code} (결재 ${req.code})`,
      });
      return this.getCycle(cycle.id, actor, tx);
    });
  }

  private async onApproved(tx: DbOrTx, req: ApprovalRequestRow, actor: Actor) {
    const cycle = await this.lockCycle(tx, req.subjectId);
    if (cycle.status !== 'approving') throw invalidState(t`평가 결과 결재 대기 상태가 아닙니다.`);
    const now = new Date();
    const published = { ...cycle, status: 'published' as const, publishedAt: now };
    await tx
      .update(evaluationCycles)
      .set({ status: 'published', publishedAt: now, updatedAt: now })
      .where(eq(evaluationCycles.id, cycle.id));
    await this.persistTotals(tx, published);
    const cards = await this.scorecardRows(tx, cycle.id);
    const results = await this.results(tx, published, cards);
    const supplierMap = await this.suppliersOf(
      tx,
      cards.map((c) => c.supplierId),
    );
    const objectionUntil = addDays(dayOf(now), cycle.objectionDays);
    const drafted: string[] = [];
    for (const c of cards) {
      const s = supplierMap.get(c.supplierId)!;
      await tx
        .update(suppliers)
        .set({ grade: c.grade, updatedAt: now })
        .where(eq(suppliers.id, c.supplierId));
      const band = cycle.grades.find((g) => g.grade === c.grade);
      await this.mailSupplier(
        tx,
        c.supplierId,
        () => t`[협력사 평가 결과] ${cycle.name}`,
        () =>
          t`${cycle.name}(${cycle.periodStart} ~ ${cycle.periodEnd}) 평가 결과를 알려 드립니다.\n종합 ${c.totalScore}점, ${c.grade}등급(${band?.label ?? ''})${
            band?.consequence ? `\n${band.consequence}` : ''
          }\n\n협력사 포털에서 항목별 점수를 확인하세요.${
            cycle.objectionDays
              ? t` 이의가 있으면 ${koDate(objectionUntil)}까지 포털에서 신청할 수 있습니다.`
              : ''
          }\n${this.link(c.id)}`,
        c.id,
      );
      if (c.grade && cycle.carGrades.includes(c.grade)) {
        const weak = weakOf(results.get(c.id)!);
        const pre = evaluationPrefill(published, c, null, weak);
        const car = await this.cars.draftForEvaluation(
          tx,
          {
            supplierId: c.supplierId,
            scorecardId: c.id,
            title: pre.title,
            description: pre.description,
            findings: pre.findings,
            severity: gradeIndex(cycle.grades, c.grade) === cycle.grades.length - 1 ? 'major' : 'minor',
            ownerId: cycle.ownerId,
          },
          actor,
        );
        drafted.push(`${car.code} ${s.name} (${c.grade})`);
      }
    }
    await this.mailOwner(
      tx,
      cycle,
      () => t`[평가 결과 공개] ${cycle.name}`,
      () =>
        t`${cycle.code} ${cycle.name} 결과가 결재(${req.code})를 마치고 협력사에 공개되었습니다 (${cards.length}곳).${
          drafted.length
            ? t`\n\n시정조치 요구(CAR) 초안 ${drafted.length}건을 만들었습니다. 내용을 확인해 발행하세요:\n${drafted.map((d) => `- ${d}`).join('\n')}`
            : ''
        }`,
    );
    await appendAudit(tx, {
      ...actor.audit,
      action: 'evaluation.cycle.publish',
      entityType: 'evaluation_cycle',
      entityId: cycle.id,
      summary: t`평가 결과 공개 ${cycle.code}: ${cards.length}곳, CAR 초안 ${drafted.length}건 (${req.code})`,
    });
  }

  private async onApprovalClosed(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    outcome: 'rejected' | 'withdrawn',
    actor: Actor,
  ) {
    const cycle = await this.lockCycle(tx, req.subjectId);
    if (cycle.status === 'approving') {
      await tx
        .update(evaluationCycles)
        .set({ status: 'review', updatedAt: new Date() })
        .where(eq(evaluationCycles.id, cycle.id));
    }
    await appendAudit(tx, {
      ...actor.audit,
      action: 'evaluation.cycle.approval_closed',
      entityType: 'evaluation_cycle',
      entityId: cycle.id,
      summary:
        outcome === 'rejected'
          ? t`평가 결과 결재 반려 ${cycle.code}: 검토 단계로 되돌림`
          : t`평가 결과 결재 회수 ${cycle.code}: 검토 단계로 되돌림`,
    });
  }

  async cancelCycle(input: { cycleId: string; reason: string }, actor: Actor): Promise<CycleDetail> {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const cycle = await this.lockCycle(tx, input.cycleId);
      if (!['draft', 'scoring', 'review'].includes(cycle.status)) {
        throw invalidState(
          cycle.status === 'approving'
            ? t`결재 중입니다. 결재를 먼저 회수하세요.`
            : t`${EVALUATION_CYCLE_STATUS_LABELS[cycle.status]} 상태에서는 취소할 수 없습니다.`,
        );
      }
      const now = new Date();
      await tx
        .update(evaluationCycles)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: input.reason, updatedAt: now })
        .where(eq(evaluationCycles.id, cycle.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.cycle.cancel',
        entityType: 'evaluation_cycle',
        entityId: cycle.id,
        summary: t`평가 회차 취소 ${cycle.code}`,
        data: { reason: input.reason },
      });
      return this.getCycle(cycle.id, actor, tx);
    });
  }

  // ================================================================ scoring (evaluators)

  async sheet(
    input: { cycleId: string; area?: EvaluationArea },
    actor: Actor,
    db: DbOrTx = this.db,
  ): Promise<SheetView> {
    requirePermission(actor, 'evaluation:write');
    const cycle = await this.cycleRow(db, input.cycleId);
    const mine = (await this.evaluatorRows(db, cycle.id))
      .filter((e) => e.userId === actor.userId)
      .map((e) => e.area);
    if (!mine.length) throw forbidden(t`이 평가 회차의 평가자로 지정되지 않았습니다.`);
    if (input.area && !mine.includes(input.area)) {
      throw forbidden(t`${EVALUATION_AREA_LABELS[input.area]} 영역의 평가자가 아닙니다.`);
    }
    const areas = input.area ? [input.area] : [...new Set(mine)];
    const criteria = cycle.criteria.filter((c) => areas.includes(c.area) && needsEvaluator(c));
    const cards = await this.scorecardRows(db, cycle.id);
    const supplierMap = await this.suppliersOf(
      db,
      cards.map((c) => c.supplierId),
    );
    const entries = cards.length
      ? await db
          .select()
          .from(evaluationScores)
          .where(
            and(
              inArray(
                evaluationScores.scorecardId,
                cards.map((c) => c.id),
              ),
              eq(evaluationScores.evaluatorId, actor.userId!),
            ),
          )
      : [];
    const keys = new Set(criteria.map((c) => c.key));
    const rows = cards
      .map((c) => {
        const mineHere = entries.filter((e) => e.scorecardId === c.id && keys.has(e.criterionKey));
        return {
          scorecardId: c.id,
          supplier: supplierMap.get(c.supplierId)!,
          entries: Object.fromEntries(
            mineHere.map((e) => [
              e.criterionKey,
              { rating: e.rating, value: e.value, na: e.na, comment: e.comment },
            ]),
          ),
          done: mineHere.length,
        };
      })
      .sort((a, b) => a.supplier.name.localeCompare(b.supplier.name));
    return {
      cycle: await this.cycleSummary(db, cycle),
      areas,
      criteria: criteria.map(criterionView),
      rows,
      progress: { entered: rows.reduce((a, r) => a + r.done, 0), expected: rows.length * criteria.length },
      editable: cycle.status === 'scoring',
    };
  }

  async saveScores(input: EvaluationScoreSaveInput, actor: Actor): Promise<SheetView> {
    requirePermission(actor, 'evaluation:write');
    return this.db.transaction(async (tx) => {
      const cycle = await this.cycleRow(tx, input.cycleId);
      if (cycle.status !== 'scoring') {
        throw invalidState(
          t`평가중인 회차에만 점수를 입력할 수 있습니다 (현재: ${EVALUATION_CYCLE_STATUS_LABELS[cycle.status]}).`,
        );
      }
      const mine = new Set(
        (await this.evaluatorRows(tx, cycle.id)).filter((e) => e.userId === actor.userId).map((e) => e.area),
      );
      if (!mine.size) throw forbidden(t`이 평가 회차의 평가자로 지정되지 않았습니다.`);
      const cards = await this.scorecardRows(tx, cycle.id);
      const supplierMap = await this.suppliersOf(
        tx,
        cards.map((c) => c.supplierId),
      );
      const cardBySupplier = new Map<string, ScorecardRow>();
      for (const c of cards) {
        const s = supplierMap.get(c.supplierId)!;
        cardBySupplier.set(c.supplierId, c);
        cardBySupplier.set(s.code.toUpperCase(), c);
      }
      let saved = 0;
      let cleared = 0;
      for (const e of input.entries) {
        const card = cardBySupplier.get(e.supplier) ?? cardBySupplier.get(e.supplier.toUpperCase());
        if (!card)
          throw new DomainError('VALIDATION', t`이 회차의 평가 대상이 아닌 협력사입니다: ${e.supplier}`);
        const c = cycle.criteria.find((x) => x.key === e.criterionKey);
        if (!c) throw new DomainError('VALIDATION', t`평가 항목이 없습니다: ${e.criterionKey}`);
        if (!needsEvaluator(c))
          throw new DomainError('VALIDATION', t`${c.key} ${c.name}은(는) 자동 측정 항목입니다.`);
        if (!mine.has(c.area))
          throw forbidden(t`${EVALUATION_AREA_LABELS[c.area]} 영역의 평가자가 아닙니다 (${c.key}).`);
        const where = and(
          eq(evaluationScores.scorecardId, card.id),
          eq(evaluationScores.criterionKey, c.key),
          eq(evaluationScores.evaluatorId, actor.userId!),
        );
        if (e.clear) {
          await tx.delete(evaluationScores).where(where);
          cleared++;
          continue;
        }
        const na = e.na ?? false;
        const rating = c.method === 'rating' && !na ? (e.rating ?? null) : null;
        const value = c.method === 'metric' && !na ? (e.value ?? null) : null;
        if (!na && c.method === 'rating' && rating === null) {
          throw new DomainError(
            'VALIDATION',
            t`${c.key} ${c.name}: 1~5점(rating)이나 해당 없음(na)을 주세요.`,
          );
        }
        if (!na && c.method === 'metric' && value === null) {
          throw new DomainError(
            'VALIDATION',
            t`${c.key} ${c.name}: 측정값(value${c.unit ? `, ${c.unit}` : ''})이나 해당 없음(na)을 주세요.`,
          );
        }
        await tx
          .insert(evaluationScores)
          .values({
            scorecardId: card.id,
            criterionKey: c.key,
            evaluatorId: actor.userId!,
            rating,
            value,
            na,
            comment: e.comment ?? null,
          })
          .onConflictDoUpdate({
            target: [
              evaluationScores.scorecardId,
              evaluationScores.criterionKey,
              evaluationScores.evaluatorId,
            ],
            set: {
              rating,
              value,
              na,
              ...(e.comment !== undefined ? { comment: e.comment } : {}),
              updatedAt: new Date(),
            },
          });
        saved++;
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.score.save',
        entityType: 'evaluation_cycle',
        entityId: cycle.id,
        summary: t`평가 점수 입력 ${cycle.code}: ${saved}건${cleared ? t`, 삭제 ${cleared}건` : ''}`,
      });
      return this.sheet({ cycleId: cycle.id }, actor, tx);
    });
  }

  // ================================================================ results

  async scorecard(
    ref: { scorecardId?: string; cycleId?: string; supplier?: string },
    actor: Actor,
    db: DbOrTx = this.db,
  ): Promise<ScorecardDetail> {
    requirePermission(actor, 'evaluation:read');
    let sc: ScorecardRow;
    if (ref.scorecardId) {
      sc = await this.scorecardRow(db, ref.scorecardId);
    } else if (ref.supplier) {
      const s = await this.supplierRef(db, ref.supplier);
      const [row] = await db
        .select({ sc: evaluationScorecards })
        .from(evaluationScorecards)
        .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
        .where(
          and(
            eq(evaluationScorecards.supplierId, s.id),
            ref.cycleId
              ? eq(evaluationScorecards.cycleId, ref.cycleId)
              : ne(evaluationCycles.status, 'cancelled'),
          ),
        )
        .orderBy(desc(evaluationCycles.periodEnd), desc(evaluationCycles.createdAt))
        .limit(1);
      if (!row) throw notFound(t`평가 결과`, ref.supplier);
      sc = row.sc;
    } else {
      throw new DomainError('VALIDATION', t`scorecardId나 supplier를 주세요.`);
    }
    const cycle = await this.cycleRow(db, sc.cycleId);
    const result = (await this.results(db, cycle, [sc])).get(sc.id)!;
    const [supplier] = [...(await this.suppliersOf(db, [sc.supplierId])).values()];
    const entries = await db
      .select({ e: evaluationScores, name: users.name })
      .from(evaluationScores)
      .innerJoin(users, eq(users.id, evaluationScores.evaluatorId))
      .where(eq(evaluationScores.scorecardId, sc.id))
      .orderBy(asc(users.name));
    const objections = await db
      .select()
      .from(evaluationObjections)
      .where(eq(evaluationObjections.scorecardId, sc.id))
      .orderBy(asc(evaluationObjections.createdAt));
    const [{ n: of } = { n: 0 }] = await db
      .select({ n: count() })
      .from(evaluationScorecards)
      .where(eq(evaluationScorecards.cycleId, cycle.id));
    const band = cycle.grades.find((g) => g.grade === result.grade);
    const manage = actor.permissions.has('evaluation:manage');
    const reviewed = ['review', 'approving', 'published'].includes(cycle.status);
    return {
      id: sc.id,
      cycle: {
        id: cycle.id,
        code: cycle.code,
        name: cycle.name,
        status: cycle.status,
        statusLabel: EVALUATION_CYCLE_STATUS_LABELS[cycle.status],
        periodStart: cycle.periodStart,
        periodEnd: cycle.periodEnd,
        publishedAt: cycle.publishedAt?.toISOString() ?? null,
      },
      supplier: supplier!,
      total: result.total,
      grade: result.grade,
      gradeLabel: band?.label ?? null,
      consequence: band?.consequence ?? null,
      rank: reviewed ? sc.rank : null,
      of,
      previousGrade: sc.previousGrade,
      previousScore: sc.previousScore,
      complete: result.complete,
      areas: result.areas,
      criteria: result.criteria.map((r) => ({
        ...r,
        areaLabel: EVALUATION_AREA_LABELS[r.area],
        weak: r.score !== null && r.score < WEAK_SCORE,
        adjustment: sc.adjustments[r.key] ?? null,
        evaluations: entries
          .filter((x) => x.e.criterionKey === r.key)
          .map((x) => ({
            evaluator: x.name,
            rating: x.e.rating,
            value: x.e.value,
            na: x.e.na,
            comment: x.e.comment,
          })),
      })),
      grades: cycle.grades,
      carGrades: cycle.carGrades,
      feedback: sc.feedback,
      acknowledgedAt: sc.acknowledgedAt?.toISOString() ?? null,
      objections: objections.map((o) => objectionView(o, cycle.criteria)),
      cars: actor.permissions.has('car:read') ? await this.cars.forScorecard(db, sc.id) : [],
      history: await this.history(db, sc.supplierId, cycle.id),
      can: {
        feedback: manage && ['draft', 'scoring', 'review'].includes(cycle.status),
        adjust: manage && cycle.status === 'review',
        createCar: actor.permissions.has('car:write') && reviewed,
        resolve: manage && cycle.status === 'published' && objections.some((o) => o.status === 'open'),
      },
    };
  }

  async setFeedback(input: { scorecardId: string; feedback: string | null }, actor: Actor) {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const sc = await this.scorecardRow(tx, input.scorecardId, true);
      const cycle = await this.cycleRow(tx, sc.cycleId);
      if (!['draft', 'scoring', 'review'].includes(cycle.status)) {
        throw invalidState(t`결재에 올린 뒤에는 의견을 바꿀 수 없습니다.`);
      }
      await tx
        .update(evaluationScorecards)
        .set({ feedback: input.feedback, updatedAt: new Date() })
        .where(eq(evaluationScorecards.id, sc.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.feedback',
        entityType: 'evaluation_scorecard',
        entityId: sc.id,
        summary: input.feedback ? t`평가 종합 의견 작성 ${cycle.code}` : t`평가 종합 의견 삭제 ${cycle.code}`,
      });
      return this.scorecard({ scorecardId: sc.id }, actor, tx);
    });
  }

  async adjust(input: EvaluationAdjustInput, actor: Actor): Promise<ScorecardDetail> {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const sc = await this.scorecardRow(tx, input.scorecardId, true);
      const cycle = await this.lockCycle(tx, sc.cycleId);
      if (cycle.status !== 'review') {
        throw invalidState(t`점수 조정은 검토 단계에서만 할 수 있습니다 (공개 후에는 이의신청 처리로).`);
      }
      await this.applyAdjustment(tx, cycle, sc, input, actor);
      await this.persistTotals(tx, cycle);
      return this.scorecard({ scorecardId: sc.id }, actor, tx);
    });
  }

  private async applyAdjustment(
    tx: DbOrTx,
    cycle: CycleRow,
    sc: ScorecardRow,
    input: { criterionKey: string; score?: number | null; na?: boolean; revert?: boolean; reason: string },
    actor: Actor,
  ) {
    const c = cycle.criteria.find((x) => x.key === input.criterionKey);
    if (!c) throw new DomainError('VALIDATION', t`평가 항목이 없습니다: ${input.criterionKey}`);
    const adjustments = { ...sc.adjustments };
    const before = (await this.results(tx, cycle, [sc])).get(sc.id)!.criteria.find((r) => r.key === c.key)!;
    if (input.revert) {
      if (!adjustments[c.key]) throw invalidState(t`${c.key}에는 조정이 없습니다.`);
      delete adjustments[c.key];
    } else {
      const na = input.na ?? false;
      if (!na && (input.score === undefined || input.score === null)) {
        throw new DomainError('VALIDATION', t`조정 점수(score, 0~100)나 해당 없음(na)을 주세요.`);
      }
      adjustments[c.key] = {
        score: na ? null : input.score!,
        na,
        reason: input.reason,
        by: actor.name,
        at: new Date().toISOString(),
        // Keep the score before the first adjustment, even when it was missing (null).
        from: sc.adjustments[c.key] ? sc.adjustments[c.key]!.from : before.score,
      };
    }
    await tx
      .update(evaluationScorecards)
      .set({ adjustments, updatedAt: new Date() })
      .where(eq(evaluationScorecards.id, sc.id));
    const [s] = [...(await this.suppliersOf(tx, [sc.supplierId])).values()];
    await appendAudit(tx, {
      ...actor.audit,
      action: input.revert ? 'evaluation.adjust.revert' : 'evaluation.adjust',
      entityType: 'evaluation_scorecard',
      entityId: sc.id,
      summary: input.revert
        ? t`평가 점수 조정 취소 ${cycle.code} ${s?.name} ${c.key}`
        : t`평가 점수 조정 ${cycle.code} ${s?.name} ${c.key}: ${before.score ?? '-'} → ${input.na ? t`해당 없음` : input.score}`,
      data: { reason: input.reason, criterionKey: c.key },
    });
  }

  async resolveObjection(input: EvaluationObjectionResolveInput, actor: Actor): Promise<ScorecardDetail> {
    requirePermission(actor, 'evaluation:manage');
    return this.db.transaction(async (tx) => {
      const [o] = await tx
        .select()
        .from(evaluationObjections)
        .where(eq(evaluationObjections.id, input.objectionId))
        .for('update');
      if (!o) throw notFound(t`이의신청`, input.objectionId);
      if (o.status !== 'open') throw invalidState(t`이미 처리한 이의신청입니다.`);
      if (input.adjust && input.decision !== 'accepted') {
        throw new DomainError('VALIDATION', t`점수 조정은 이의를 수용할 때만 할 수 있습니다.`);
      }
      const sc = await this.scorecardRow(tx, o.scorecardId, true);
      const cycle = await this.lockCycle(tx, sc.cycleId);
      if (cycle.status !== 'published') throw invalidState(t`공개된 평가 결과가 아닙니다.`);
      const now = new Date();
      await tx
        .update(evaluationObjections)
        .set({
          status: input.decision,
          response: input.response,
          respondedBy: actor.userId,
          respondedAt: now,
        })
        .where(eq(evaluationObjections.id, o.id));
      let change = () => '';
      if (input.adjust) {
        const before = { total: sc.totalScore, grade: sc.grade };
        await this.applyAdjustment(
          tx,
          cycle,
          sc,
          { ...input.adjust, reason: t`이의신청 수용: ${input.response}` },
          actor,
        );
        await this.persistTotals(tx, cycle);
        const after = await this.scorecardRow(tx, sc.id);
        await tx
          .update(suppliers)
          .set({ grade: after.grade, updatedAt: now })
          .where(eq(suppliers.id, sc.supplierId));
        change = () =>
          t`\n점수 변경: ${before.total}점 ${before.grade}등급 → ${after.totalScore}점 ${after.grade}등급`;
      }
      await this.mailSupplier(
        tx,
        sc.supplierId,
        () =>
          input.decision === 'accepted'
            ? t`[평가 이의신청 수용] ${cycle.name}`
            : t`[평가 이의신청 기각] ${cycle.name}`,
        () =>
          input.decision === 'accepted'
            ? t`${cycle.name} 평가 결과에 대한 이의신청을 수용했습니다.\n답변: ${input.response}${change()}\n${this.link(sc.id)}`
            : t`${cycle.name} 평가 결과에 대한 이의신청을 기각했습니다.\n답변: ${input.response}${change()}\n${this.link(sc.id)}`,
        sc.id,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: `evaluation.objection.${input.decision === 'accepted' ? 'accept' : 'reject'}`,
        entityType: 'evaluation_scorecard',
        entityId: sc.id,
        summary:
          input.decision === 'accepted'
            ? t`평가 이의신청 수용 ${cycle.code}${change().replace('\n', ' ')}`
            : t`평가 이의신청 기각 ${cycle.code}${change().replace('\n', ' ')}`,
        data: { objectionId: o.id },
      });
      return this.scorecard({ scorecardId: sc.id }, actor, tx);
    });
  }

  /** Reminds evaluators with unfinished sheets before the due date and once overdue. */
  async tick(day = today()): Promise<{ reminded: number }> {
    const rows = await this.db
      .select({ id: evaluationCycles.id })
      .from(evaluationCycles)
      .where(
        and(
          eq(evaluationCycles.status, 'scoring'),
          lt(evaluationCycles.dueDate, addDays(day, EVALUATION_REMINDER_DAYS + 1)),
        ),
      );
    let reminded = 0;
    for (const { id } of rows) {
      await this.db.transaction(async (tx) => {
        const cycle = await this.lockCycle(tx, id);
        if (cycle.status !== 'scoring') return;
        const left = daysBetween(day, cycle.dueDate);
        const stage = left < 0 ? 0 : EVALUATION_REMINDER_DAYS;
        if (cycle.reminderStage !== null && cycle.reminderStage <= stage) return;
        await tx
          .update(evaluationCycles)
          .set({ reminderStage: stage })
          .where(eq(evaluationCycles.id, cycle.id));
        const cards = await this.scorecardRows(tx, cycle.id);
        const counts = await this.entryCounts(tx, cycle);
        const late = (await this.evaluatorRows(tx, cycle.id)).filter(
          (e) =>
            (counts.get(`${e.userId}|${e.area}`) ?? 0) <
            cards.length * cycle.criteria.filter((c) => c.area === e.area && needsEvaluator(c)).length,
        );
        for (const email of new Set(late.map((e) => e.email))) {
          await queueMail(tx, {
            to: email,
            subject: () =>
              left < 0
                ? t`[협력사 평가 마감 지남] ${cycle.name}`
                : t`[협력사 평가 마감 ${left}일 전] ${cycle.name}`,
            body: () =>
              t`${cycle.code} ${cycle.name}의 평가 입력 마감일은 ${koDate(cycle.dueDate)}입니다. 아직 입력하지 않은 항목이 있습니다.\nClaude 또는 ChatGPT에서 "내 평가표 보여줘"라고 요청해 입력하세요.`,
            relatedType: 'evaluation_cycle',
            relatedId: cycle.id,
          });
          reminded++;
        }
        if (left < 0 && late.length) {
          await this.mailOwner(
            tx,
            cycle,
            () => t`[협력사 평가 마감 지남] ${cycle.name}`,
            () =>
              t`${cycle.code} 입력 마감(${koDate(cycle.dueDate)})이 지났습니다. 미입력 평가자: ${[...new Set(late.map((e) => e.name))].join(', ')}\n마감을 연장하거나 입력을 마감하고 검토 단계에서 조정하세요.`,
          );
        }
      });
    }
    return { reminded };
  }

  // ================================================================ supplier (portal)

  async portalList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select({ sc: evaluationScorecards, cycle: evaluationCycles })
      .from(evaluationScorecards)
      .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
      .where(and(eq(evaluationScorecards.supplierId, supplierId), eq(evaluationCycles.status, 'published')))
      .orderBy(desc(evaluationCycles.publishedAt));
    const open = rows.length
      ? await this.db
          .select({ scorecardId: evaluationObjections.scorecardId })
          .from(evaluationObjections)
          .where(
            and(
              inArray(
                evaluationObjections.scorecardId,
                rows.map((r) => r.sc.id),
              ),
              eq(evaluationObjections.status, 'open'),
            ),
          )
      : [];
    return rows.map(({ sc, cycle }) => {
      const band = cycle.grades.find((g) => g.grade === sc.grade);
      return {
        id: sc.id,
        cycleName: cycle.name,
        period: `${cycle.periodStart} ~ ${cycle.periodEnd}`,
        publishedAt: cycle.publishedAt!.toISOString(),
        total: sc.totalScore,
        grade: sc.grade,
        gradeLabel: band?.label ?? null,
        previousGrade: sc.previousGrade,
        acknowledged: !!sc.acknowledgedAt,
        objectionOpen: open.some((o) => o.scorecardId === sc.id),
      };
    });
  }

  async portalGet(scorecardId: string, actor: Actor, db: DbOrTx = this.db) {
    const { sc, cycle } = await this.portalRow(db, scorecardId, requireSupplier(actor));
    const result = (await this.results(db, cycle, [sc])).get(sc.id)!;
    const band = cycle.grades.find((g) => g.grade === sc.grade);
    const objections = await db
      .select()
      .from(evaluationObjections)
      .where(eq(evaluationObjections.scorecardId, sc.id))
      .orderBy(asc(evaluationObjections.createdAt));
    const until = addDays(dayOf(cycle.publishedAt!), cycle.objectionDays);
    const cars = (await this.cars.forScorecard(db, sc.id)).filter(
      (c) => c.status !== 'draft' && c.status !== 'cancelled',
    );
    return {
      id: sc.id,
      cycleName: cycle.name,
      period: `${cycle.periodStart} ~ ${cycle.periodEnd}`,
      publishedAt: cycle.publishedAt!.toISOString(),
      total: sc.totalScore,
      grade: sc.grade,
      gradeLabel: band?.label ?? null,
      consequence: band?.consequence ?? null,
      previousGrade: sc.previousGrade,
      previousScore: sc.previousScore,
      areas: result.areas,
      // Internal evaluator remarks and names stay internal; values and scores are shown.
      criteria: result.criteria.map((r) => ({
        key: r.key,
        area: r.area,
        areaLabel: EVALUATION_AREA_LABELS[r.area],
        name: r.name,
        weight: r.weight,
        unit: r.unit,
        method: r.method,
        value: r.value,
        rating: r.rating,
        score: r.score,
        points: r.points,
        na: r.na,
        weak: r.score !== null && r.score < WEAK_SCORE,
        adjusted: r.origin === 'adjusted',
      })),
      grades: cycle.grades.map((g) => ({
        grade: g.grade,
        min: g.min,
        label: g.label,
        consequence: g.consequence,
      })),
      feedback: sc.feedback,
      acknowledgedAt: sc.acknowledgedAt?.toISOString() ?? null,
      objectionUntil: until,
      canObject: cycle.objectionDays > 0 && today() <= until && !objections.some((o) => o.status === 'open'),
      objections: objections.map((o) => objectionView(o, cycle.criteria)),
      cars: cars.map((c) => ({
        id: c.id,
        code: c.code,
        title: c.title,
        statusLabel: c.statusLabel,
        dueDate: c.dueDate,
      })),
    };
  }

  async portalAcknowledge(scorecardId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const { sc, cycle } = await this.portalRow(tx, scorecardId, supplierId);
      if (!sc.acknowledgedAt) {
        await tx
          .update(evaluationScorecards)
          .set({ acknowledgedAt: new Date(), acknowledgedBy: actor.userId })
          .where(eq(evaluationScorecards.id, sc.id));
        await appendAudit(tx, {
          ...actor.audit,
          action: 'evaluation.acknowledge',
          entityType: 'evaluation_scorecard',
          entityId: sc.id,
          summary: t`협력사 평가 결과 확인 ${cycle.code}`,
        });
      }
      return this.portalGet(sc.id, actor, tx);
    });
  }

  async portalObject(
    scorecardId: string,
    input: { criterionKey?: string | null; body: string },
    actor: Actor,
  ) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const { sc, cycle } = await this.portalRow(tx, scorecardId, supplierId);
      const until = addDays(dayOf(cycle.publishedAt!), cycle.objectionDays);
      if (!cycle.objectionDays || today() > until) throw invalidState(t`이의신청 기간이 지났습니다.`);
      const [open] = await tx
        .select({ id: evaluationObjections.id })
        .from(evaluationObjections)
        .where(and(eq(evaluationObjections.scorecardId, sc.id), eq(evaluationObjections.status, 'open')))
        .for('update');
      if (open) throw invalidState(t`검토 중인 이의신청이 있습니다. 답변을 받은 뒤 다시 신청하세요.`);
      const c = input.criterionKey ? cycle.criteria.find((x) => x.key === input.criterionKey) : null;
      if (input.criterionKey && !c) throw new DomainError('VALIDATION', t`평가 항목을 찾을 수 없습니다.`);
      await tx.insert(evaluationObjections).values({
        scorecardId: sc.id,
        criterionKey: c?.key ?? null,
        body: input.body,
        submittedBy: actor.userId,
      });
      const [s] = [...(await this.suppliersOf(tx, [supplierId])).values()];
      await this.mailOwner(
        tx,
        cycle,
        () => t`[평가 이의신청] ${s?.name} ${cycle.name}`,
        () =>
          t`${s?.name}이(가) ${cycle.code} ${cycle.name} 결과에 이의를 신청했습니다${c ? ` (${c.key} ${c.name})` : ''}.\n\n${input.body}\n\nClaude 또는 ChatGPT에서 "${s?.name} 평가 결과 보여줘"라고 요청해 처리하세요.`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'evaluation.objection.submit',
        entityType: 'evaluation_scorecard',
        entityId: sc.id,
        summary: t`평가 이의신청 ${cycle.code}${c ? ` ${c.key}` : ''}`,
      });
      return this.portalGet(sc.id, actor, tx);
    });
  }

  // ================================================================ internals

  /** Live results of scorecards (from entries, metrics and adjustments). */
  private async results(db: DbOrTx, cycle: CycleRow, cards: ScorecardRow[]) {
    const out = new Map<string, ScorecardResult>();
    if (!cards.length) return out;
    const rows = await db
      .select()
      .from(evaluationScores)
      .where(
        inArray(
          evaluationScores.scorecardId,
          cards.map((c) => c.id),
        ),
      );
    for (const c of cards) {
      const entries = new Map<string, ScoreEntry[]>();
      for (const r of rows) {
        if (r.scorecardId !== c.id) continue;
        const list = entries.get(r.criterionKey) ?? [];
        list.push({ evaluatorId: r.evaluatorId, rating: r.rating, value: r.value, na: r.na });
        entries.set(r.criterionKey, list);
      }
      out.set(
        c.id,
        computeScorecard(cycle.criteria, cycle.grades, {
          entries,
          metrics: c.metrics,
          adjustments: c.adjustments,
        }),
      );
    }
    return out;
  }

  /** Stores totals, grades, ranks and the previous result of every scorecard of a cycle. */
  private async persistTotals(tx: DbOrTx, cycle: CycleRow) {
    const cards = await this.scorecardRows(tx, cycle.id);
    const results = await this.results(tx, cycle, cards);
    const rankMap = ranks(cards.map((c) => ({ id: c.id, total: results.get(c.id)!.total })));
    const prev = await this.previousResults(
      tx,
      cycle,
      cards.map((c) => c.supplierId),
    );
    let incomplete = 0;
    for (const c of cards) {
      const r = results.get(c.id)!;
      if (!r.complete) incomplete++;
      const p = prev.get(c.supplierId);
      await tx
        .update(evaluationScorecards)
        .set({
          totalScore: r.total,
          grade: r.grade,
          rank: rankMap.get(c.id) ?? null,
          previousGrade: p?.grade ?? null,
          previousScore: p?.total ?? null,
          updatedAt: new Date(),
        })
        .where(eq(evaluationScorecards.id, c.id));
    }
    return { incomplete };
  }

  private async previousResults(tx: DbOrTx, cycle: CycleRow, supplierIds: string[]) {
    const out = new Map<string, { grade: string | null; total: number | null }>();
    if (!supplierIds.length) return out;
    const rows = await tx
      .select({
        supplierId: evaluationScorecards.supplierId,
        grade: evaluationScorecards.grade,
        total: evaluationScorecards.totalScore,
      })
      .from(evaluationScorecards)
      .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
      .where(
        and(
          inArray(evaluationScorecards.supplierId, supplierIds),
          eq(evaluationCycles.status, 'published'),
          ne(evaluationCycles.id, cycle.id),
          lt(evaluationCycles.periodEnd, cycle.periodEnd),
        ),
      )
      .orderBy(desc(evaluationCycles.periodEnd), desc(evaluationCycles.publishedAt));
    for (const r of rows)
      if (!out.has(r.supplierId)) out.set(r.supplierId, { grade: r.grade, total: r.total });
    return out;
  }

  private async history(db: DbOrTx, supplierId: string, exceptCycleId: string) {
    const rows = await db
      .select({
        code: evaluationCycles.code,
        name: evaluationCycles.name,
        periodEnd: evaluationCycles.periodEnd,
        total: evaluationScorecards.totalScore,
        grade: evaluationScorecards.grade,
      })
      .from(evaluationScorecards)
      .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
      .where(
        and(
          eq(evaluationScorecards.supplierId, supplierId),
          eq(evaluationCycles.status, 'published'),
          ne(evaluationCycles.id, exceptCycleId),
        ),
      )
      .orderBy(desc(evaluationCycles.periodEnd))
      .limit(8);
    return rows.map((r) => ({
      cycleCode: r.code,
      cycleName: r.name,
      periodEnd: r.periodEnd,
      total: r.total,
      grade: r.grade,
    }));
  }

  private async refreshMetrics(tx: DbOrTx, cycle: CycleRow, cards: ScorecardRow[]) {
    const sources = new Set(
      cycle.criteria
        .filter((c) => c.method === 'metric' && c.source && c.source !== 'manual')
        .map((c) => c.source as EvaluationMetricSource),
    );
    if (!sources.size || !cards.length) return;
    const measured = await measureMetrics(
      tx,
      sources,
      cards.map((c) => c.supplierId),
      { start: cycle.periodStart, end: cycle.periodEnd },
    );
    const now = new Date();
    for (const c of cards) {
      const metrics = measured.get(c.supplierId) ?? {};
      c.metrics = metrics;
      await tx
        .update(evaluationScorecards)
        .set({ metrics, metricsAt: now, updatedAt: now })
        .where(eq(evaluationScorecards.id, c.id));
    }
  }

  private async cycleSummary(db: DbOrTx, cycle: CycleRow): Promise<CycleSummary> {
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(evaluationScorecards)
      .where(eq(evaluationScorecards.cycleId, cycle.id));
    const evaluators = await this.evaluatorRows(db, cycle.id);
    const counts = await this.entryCounts(db, cycle);
    let expected = 0;
    let entered = 0;
    for (const e of evaluators) {
      expected += n * cycle.criteria.filter((c) => c.area === e.area && needsEvaluator(c)).length;
      entered += counts.get(`${e.userId}|${e.area}`) ?? 0;
    }
    const owner = cycle.ownerId
      ? ((await db.select({ name: users.name }).from(users).where(eq(users.id, cycle.ownerId)))[0]?.name ??
        null)
      : null;
    return {
      id: cycle.id,
      code: cycle.code,
      name: cycle.name,
      status: cycle.status,
      statusLabel: EVALUATION_CYCLE_STATUS_LABELS[cycle.status],
      template: { code: cycle.templateCode, revision: cycle.templateRevision },
      periodStart: cycle.periodStart,
      periodEnd: cycle.periodEnd,
      dueDate: cycle.dueDate,
      overdue: cycle.status === 'scoring' && cycle.dueDate < today(),
      supplierCount: n,
      progress: { entered, expected, percent: expected ? Math.round((entered / expected) * 100) : 0 },
      owner,
      publishedAt: cycle.publishedAt?.toISOString() ?? null,
    };
  }

  /** Entries per `evaluator|area` (criteria the evaluator is assigned for, current suppliers only). */
  private async entryCounts(db: DbOrTx, cycle: CycleRow) {
    const rows = await db
      .select({ evaluatorId: evaluationScores.evaluatorId, key: evaluationScores.criterionKey, n: count() })
      .from(evaluationScores)
      .innerJoin(evaluationScorecards, eq(evaluationScorecards.id, evaluationScores.scorecardId))
      .where(eq(evaluationScorecards.cycleId, cycle.id))
      .groupBy(evaluationScores.evaluatorId, evaluationScores.criterionKey);
    const areaOf = new Map(cycle.criteria.map((c) => [c.key, c.area]));
    const out = new Map<string, number>();
    for (const r of rows) {
      const k = `${r.evaluatorId}|${areaOf.get(r.key)}`;
      out.set(k, (out.get(k) ?? 0) + r.n);
    }
    return out;
  }

  private async setEvaluators(tx: DbOrTx, cycle: CycleRow, area: EvaluationArea, refs: string[]) {
    const ids: Array<{ userId: string; name: string; email: string; area: EvaluationArea }> = [];
    for (const ref of refs) {
      const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
      const [u] = await tx
        .select()
        .from(users)
        .where(isUuid ? eq(users.id, ref) : sql`lower(${users.email}) = ${ref.toLowerCase()}`)
        .limit(1);
      if (u?.userType !== 'internal' || u.status !== 'active') {
        throw new DomainError('VALIDATION', t`평가자로 지정할 수 없는 사용자입니다: ${ref}`);
      }
      const perms = await tx
        .select({ permissions: roles.permissions })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(eq(userRoles.userId, u.id));
      if (!perms.some((p) => p.permissions.includes('evaluation:write'))) {
        throw new DomainError(
          'VALIDATION',
          t`${u.name}(${u.email})에게 평가 점수 입력 권한(evaluation:write)이 없습니다.`,
        );
      }
      ids.push({ userId: u.id, name: u.name, email: u.email, area });
    }
    const before = await tx
      .select({ userId: evaluationEvaluators.userId })
      .from(evaluationEvaluators)
      .where(and(eq(evaluationEvaluators.cycleId, cycle.id), eq(evaluationEvaluators.area, area)));
    await tx
      .delete(evaluationEvaluators)
      .where(and(eq(evaluationEvaluators.cycleId, cycle.id), eq(evaluationEvaluators.area, area)));
    if (ids.length) {
      await tx
        .insert(evaluationEvaluators)
        .values(ids.map((i) => ({ cycleId: cycle.id, area, userId: i.userId })))
        .onConflictDoNothing();
    }
    return ids.filter((i) => !before.some((b) => b.userId === i.userId));
  }

  private async evaluatorRows(db: DbOrTx, cycleId: string) {
    return db
      .select({ area: evaluationEvaluators.area, userId: users.id, name: users.name, email: users.email })
      .from(evaluationEvaluators)
      .innerJoin(users, eq(users.id, evaluationEvaluators.userId))
      .where(eq(evaluationEvaluators.cycleId, cycleId))
      .orderBy(asc(users.name));
  }

  private async resolveSuppliers(
    tx: DbOrTx,
    input: { suppliers?: string[]; allApproved: boolean; categoryCode?: string },
  ): Promise<string[]> {
    if (input.suppliers?.length) {
      const ids: string[] = [];
      for (const ref of input.suppliers) {
        const s = await this.supplierRef(tx, ref);
        if (s.status === 'prospect' || s.status === 'blocked') {
          throw new DomainError('VALIDATION', t`평가할 수 없는 협력사입니다: ${s.name} (${s.status})`);
        }
        if (!ids.includes(s.id)) ids.push(s.id);
      }
      return ids;
    }
    if (!input.allApproved) return [];
    const filters: SQL[] = [eq(suppliers.status, 'approved')];
    if (input.categoryCode) {
      const [cat] = await tx
        .select({ id: itemCategories.id })
        .from(itemCategories)
        .where(eq(itemCategories.code, input.categoryCode.toUpperCase()));
      if (!cat) throw notFound(t`품목군`, input.categoryCode);
      filters.push(
        sql`exists (select 1 from ${supplierCategories} sc join ${itemCategories} ic on ic.id = sc.category_id
          where sc.supplier_id = ${suppliers.id} and (ic.id = ${cat.id} or ic.parent_id = ${cat.id}))`,
      );
    }
    const rows = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(...filters));
    return rows.map((r) => r.id);
  }

  private async supplierRef(db: DbOrTx, ref: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const [s] = await db
      .select()
      .from(suppliers)
      .where(isUuid ? eq(suppliers.id, ref) : eq(suppliers.code, ref.toUpperCase()))
      .limit(1);
    if (!s) throw notFound(t`협력사`, ref);
    return s;
  }

  private async suppliersOf(db: DbOrTx, ids: string[]) {
    const map = new Map<string, { id: string; code: string; name: string }>();
    if (!ids.length) return map;
    const rows = await db
      .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
      .from(suppliers)
      .where(inArray(suppliers.id, ids));
    for (const r of rows) map.set(r.id, r);
    return map;
  }

  private async templateRow(db: DbOrTx, ref: { templateId?: string; code?: string }) {
    if (!ref.templateId && !ref.code)
      throw new DomainError('VALIDATION', t`평가표(templateId 또는 templateCode)를 주세요.`);
    const [tpl] = await db
      .select()
      .from(evaluationTemplates)
      .where(
        ref.templateId
          ? eq(evaluationTemplates.id, ref.templateId)
          : eq(evaluationTemplates.code, ref.code!.toUpperCase()),
      )
      .limit(1);
    if (!tpl) throw notFound(t`평가표`, ref.templateId ?? ref.code!);
    return tpl;
  }

  private async scorecardRows(db: DbOrTx, cycleId: string) {
    return db.select().from(evaluationScorecards).where(eq(evaluationScorecards.cycleId, cycleId));
  }

  private async scorecardRow(db: DbOrTx, id: string, lock = false) {
    const q = db.select().from(evaluationScorecards).where(eq(evaluationScorecards.id, id)).limit(1);
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw notFound(t`평가 결과`, id);
    return r;
  }

  private async cycleRow(db: DbOrTx, id: string) {
    const [r] = await db.select().from(evaluationCycles).where(eq(evaluationCycles.id, id)).limit(1);
    if (!r) throw notFound(t`평가 회차`, id);
    return r;
  }

  private async lockCycle(db: DbOrTx, id: string) {
    const [r] = await db
      .select()
      .from(evaluationCycles)
      .where(eq(evaluationCycles.id, id))
      .for('update')
      .limit(1);
    if (!r) throw notFound(t`평가 회차`, id);
    return r;
  }

  private async portalRow(db: DbOrTx, scorecardId: string, supplierId: string) {
    const [row] = await db
      .select({ sc: evaluationScorecards, cycle: evaluationCycles })
      .from(evaluationScorecards)
      .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
      .where(eq(evaluationScorecards.id, scorecardId))
      .limit(1);
    // Another supplier's result, or one not yet published, looks the same as one that does not exist.
    if (
      !row ||
      row.sc.supplierId !== supplierId ||
      row.cycle.status !== 'published' ||
      !row.cycle.publishedAt
    ) {
      throw notFound(t`평가 결과`, scorecardId);
    }
    return row;
  }

  private link(scorecardId: string) {
    return `${this.opts.portalUrl}/portal/?evaluation=${scorecardId}`;
  }

  private async mailEvaluators(
    tx: DbOrTx,
    cycle: CycleRow,
    evaluators: Array<{ email: string; area: EvaluationArea }>,
  ) {
    const byEmail = new Map<string, Set<EvaluationArea>>();
    for (const e of evaluators) byEmail.set(e.email, (byEmail.get(e.email) ?? new Set()).add(e.area));
    for (const [to, areas] of byEmail) {
      await queueMail(tx, {
        to,
        subject: () => t`[협력사 평가 요청] ${cycle.name}`,
        body: () =>
          t`${cycle.code} ${cycle.name}의 평가자로 지정되었습니다.\n평가 영역: ${[...areas].map((a) => EVALUATION_AREA_LABELS[a]).join(', ')}\n평가 기간: ${cycle.periodStart} ~ ${cycle.periodEnd}\n입력 마감: ${koDate(cycle.dueDate)}\n\nClaude 또는 ChatGPT에서 "내 평가표 보여줘"라고 요청해 점수를 입력하세요.`,
        relatedType: 'evaluation_cycle',
        relatedId: cycle.id,
      });
    }
  }

  private async mailSupplier(
    tx: DbOrTx,
    supplierId: string,
    subject: () => string,
    body: () => string,
    scorecardId: string,
  ) {
    const rows = await tx
      .select({ email: users.email })
      .from(users)
      .where(
        and(eq(users.supplierId, supplierId), eq(users.status, 'active'), ne(users.userType, 'internal')),
      );
    for (const r of rows) {
      await queueMail(tx, {
        to: r.email,
        subject,
        body,
        relatedType: 'evaluation_scorecard',
        relatedId: scorecardId,
      });
    }
  }

  private async mailOwner(tx: DbOrTx, cycle: CycleRow, subject: () => string, body: () => string) {
    if (!cycle.ownerId) return;
    const [owner] = await tx
      .select({ email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, cycle.ownerId));
    if (owner?.status !== 'active') return;
    await queueMail(tx, {
      to: owner.email,
      subject,
      body,
      relatedType: 'evaluation_cycle',
      relatedId: cycle.id,
    });
  }
}

/** Criteria scored below the weak line, lowest first (at least the two lowest if none are). */
export function weakOf(r: ScorecardResult) {
  const scored = r.criteria.filter((c) => c.score !== null).sort((a, b) => a.score! - b.score!);
  const weak = scored.filter((c) => c.score! < WEAK_SCORE);
  return (weak.length ? weak : scored.slice(0, 2)).map((c) => ({
    key: c.key,
    name: c.name,
    score: c.score,
    detail:
      c.method === 'metric'
        ? t`측정값 ${c.value ?? '-'}${c.unit ?? ''}${c.valueDetail ? ` (${c.valueDetail})` : ''}`
        : c.rating !== null
          ? t`평가 ${c.rating}/5`
          : null,
  }));
}

function gradeIndex(grades: EvaluationGradeBand[], grade: string) {
  return [...grades].sort((a, b) => b.min - a.min).findIndex((g) => g.grade === grade);
}

function criterionView(c: EvaluationCriterion): CriterionView {
  return {
    ...c,
    areaLabel: EVALUATION_AREA_LABELS[c.area],
    sourceLabel: c.method === 'metric' && c.source ? EVALUATION_METRIC_LABELS[c.source] : null,
    needsEvaluator: needsEvaluator(c),
  };
}

function templateView(tpl: TemplateRow): EvaluationTemplateView {
  const areas = [...new Set(tpl.criteria.map((c) => c.area))].map((area) => ({
    area,
    label: EVALUATION_AREA_LABELS[area],
    weight: tpl.criteria.filter((c) => c.area === area).reduce((a, c) => a + c.weight, 0),
  }));
  return {
    id: tpl.id,
    code: tpl.code,
    name: tpl.name,
    description: tpl.description,
    criteria: tpl.criteria.map(criterionView),
    areas,
    grades: tpl.grades,
    carGrades: tpl.carGrades,
    active: tpl.active,
    revision: tpl.revision,
    updatedAt: tpl.updatedAt.toISOString(),
  };
}

function normCriterion(
  c: EvaluationTemplateSaveInput['criteria'] extends Array<infer T> | undefined ? T : never,
): EvaluationCriterion {
  return {
    key: c.key.toUpperCase(),
    area: c.area,
    name: c.name,
    description: c.description ?? null,
    weight: c.weight,
    method: c.method,
    source: c.method === 'metric' ? (c.source ?? 'manual') : null,
    unit: c.unit ?? null,
    higherIsBetter: c.higherIsBetter,
    bands: c.method === 'metric' ? c.bands : [],
    elseScore: c.elseScore,
  };
}

function objectionView(o: typeof evaluationObjections.$inferSelect, criteria: EvaluationCriterion[]) {
  return {
    id: o.id,
    criterionKey: o.criterionKey,
    criterionName: o.criterionKey ? (criteria.find((c) => c.key === o.criterionKey)?.name ?? null) : null,
    body: o.body,
    status: o.status,
    statusLabel: OBJECTION_STATUS_LABELS[o.status],
    response: o.response,
    createdAt: o.createdAt.toISOString(),
    respondedAt: o.respondedAt?.toISOString() ?? null,
  };
}

function checkDates(start: string, end: string, due: string) {
  if (end < start) throw new DomainError('VALIDATION', t`평가 기간의 끝이 시작보다 앞설 수 없습니다.`);
  if (due < start) throw new DomainError('VALIDATION', t`입력 마감일이 평가 기간 시작보다 앞설 수 없습니다.`);
}

/** Calendar day (Asia/Seoul) of a timestamp. */
function dayOf(at: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(at);
}

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}
