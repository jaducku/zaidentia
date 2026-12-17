import {
  type CarFinding,
  type CarResponseContent,
  carAttachments,
  carResponses,
  correctiveActions,
  type Db,
  type DbOrTx,
  evaluationCycles,
  evaluationScorecards,
  files,
  suppliers,
  users,
} from '@zaidentia/db';
import {
  CAR_COMPLETION_REMINDER_DAYS,
  CAR_PLAN_REMINDER_DAYS,
  CAR_PORTAL_STATUS_LABELS,
  CAR_SEVERITY_LABELS,
  CAR_SOURCE_LABELS,
  CAR_STATUS_LABELS,
  type CarCreateInput,
  type CarListInput,
  type CarReviewInput,
  type CarSeverity,
  type CarSource,
  type CarStatus,
  type CarUpdateInput,
  type Page,
  type PortalCarCompletionInput,
  type PortalCarPlanInput,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, inArray, isNull, lt, ne, or, type SQL } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import type { FileStore } from '../../platform/files.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import { koDate } from '../contracts/render.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';

type CarRow = typeof correctiveActions.$inferSelect;
type ResponseRow = typeof carResponses.$inferSelect;

/** Still waiting on someone (counts as open on the supplier's record). */
export const CAR_OPEN: CarStatus[] = ['issued', 'plan_submitted', 'in_progress', 'completion_submitted'];
/** A returned step gets at least this many days to answer again. */
const RETURN_GRACE_DAYS = 7;
const DEFAULT_PLAN_DAYS = 14;

export interface CarSummary {
  id: string;
  code: string;
  title: string;
  supplier: { id: string; code: string; name: string };
  source: CarSource;
  sourceLabel: string;
  severity: CarSeverity;
  severityLabel: string;
  status: CarStatus;
  statusLabel: string;
  /** The date that matters now: plan due while issued, completion due while in progress. */
  dueDate: string | null;
  overdueDays: number | null;
  owner: string | null;
  evaluation: { scorecardId: string; cycleCode: string; cycleName: string; grade: string | null } | null;
  updatedAt: string;
}

export interface CarAttachmentView {
  id: string;
  fileId: string;
  name: string;
  size: number;
  contentType: string;
  party: 'buyer' | 'supplier';
  responseId: string | null;
  createdAt: string;
}

export interface CarResponseView {
  id: string;
  kind: 'plan' | 'completion';
  kindLabel: string;
  round: number;
  content: CarResponseContent;
  submittedBy: string | null;
  submittedAt: string;
  decision: 'accepted' | 'rejected' | null;
  reviewComment: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  attachments: CarAttachmentView[];
}

export interface CarDetail extends CarSummary {
  description: string;
  findings: CarFinding[];
  responseDueDate: string | null;
  completionDueDate: string | null;
  issuedAt: string | null;
  closedAt: string | null;
  closeComment: string | null;
  cancelReason: string | null;
  responses: CarResponseView[];
  /** The response awaiting the buyer's review. */
  pending: CarResponseView | null;
  can: { edit: boolean; issue: boolean; review: boolean; cancel: boolean; extend: boolean };
}

/**
 * Corrective action requests (ADR-0013): issued to a supplier, answered on the portal with an
 * 8D-style plan, then a completion report with evidence; the buyer accepts or returns each step.
 */
export class CarService {
  /** Set by the evaluation service: the weak criteria of a scorecard, to prefill findings. */
  weakCriteria?: (
    db: DbOrTx,
    scorecardId: string,
  ) => Promise<Array<{ key: string; name: string; score: number | null; detail: string | null }>>;

  constructor(
    private readonly db: Db,
    private readonly store: FileStore,
    private readonly opts: { portalUrl: string },
  ) {}

  // ================================================================ buyer

  async list(input: CarListInput, actor: Actor): Promise<Page<CarSummary>> {
    requirePermission(actor, 'car:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(correctiveActions.status, input.statuses));
    if (input.supplier) {
      const s = await this.supplierRow(this.db, input.supplier);
      filters.push(eq(correctiveActions.supplierId, s.id));
    }
    if (input.overdue) {
      const day = today();
      filters.push(
        or(
          and(eq(correctiveActions.status, 'issued'), lt(correctiveActions.responseDueDate, day)),
          and(eq(correctiveActions.status, 'in_progress'), lt(correctiveActions.completionDueDate, day)),
        )!,
      );
    }
    const where = and(...filters);
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(correctiveActions)
        .where(where)
        .orderBy(desc(correctiveActions.updatedAt), desc(correctiveActions.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(correctiveActions).where(where),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.summary(this.db, r))),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  async get(carId: string, actor: Actor, db: DbOrTx = this.db): Promise<CarDetail> {
    requirePermission(actor, 'car:read');
    return this.detail(db, await this.row(db, carId));
  }

  /** CARs of a scorecard (for the evaluation views). */
  async forScorecard(db: DbOrTx, scorecardId: string) {
    const rows = await db
      .select()
      .from(correctiveActions)
      .where(eq(correctiveActions.scorecardId, scorecardId))
      .orderBy(asc(correctiveActions.createdAt));
    return Promise.all(rows.map((r) => this.summary(db, r)));
  }

  async create(input: CarCreateInput, actor: Actor): Promise<CarDetail> {
    requirePermission(actor, 'car:write');
    return this.db.transaction(async (tx) => {
      let supplierId: string;
      let prefill: { title: string; description: string; findings: CarFinding[] } | null = null;
      if (input.scorecardId) {
        const [sc] = await tx
          .select({ sc: evaluationScorecards, cycle: evaluationCycles })
          .from(evaluationScorecards)
          .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
          .where(eq(evaluationScorecards.id, input.scorecardId))
          .limit(1);
        if (!sc) throw notFound(t`평가 결과`, input.scorecardId);
        supplierId = sc.sc.supplierId;
        if (!['published', 'review', 'approving'].includes(sc.cycle.status)) {
          throw invalidState(t`점수가 확정된(검토 이후) 평가 결과에서만 만들 수 있습니다.`);
        }
        const weak = input.findings ? [] : ((await this.weakCriteria?.(tx, sc.sc.id)) ?? []);
        prefill = evaluationPrefill(
          sc.cycle,
          sc.sc,
          input.findings ? input.findings.map(normFinding) : null,
          weak,
        );
      } else {
        if (!input.supplier)
          throw new DomainError('VALIDATION', t`협력사(supplier)나 scorecardId가 필요합니다.`);
        supplierId = (await this.supplierRow(tx, input.supplier)).id;
      }
      const title = input.title ?? prefill?.title;
      const description = input.description ?? prefill?.description;
      if (!title || !description) {
        throw new DomainError('VALIDATION', t`제목(title)과 문제·요구 내용(description)을 주세요.`);
      }
      return this.detail(
        tx,
        await this.insert(
          tx,
          {
            supplierId,
            title,
            description,
            source: input.source ?? (input.scorecardId ? 'evaluation' : 'other'),
            severity: input.severity,
            findings: (input.findings ?? prefill?.findings ?? []).map(normFinding),
            scorecardId: input.scorecardId ?? null,
            responseDueDate: input.responseDueDate ?? null,
          },
          actor,
        ),
      );
    });
  }

  /** Drafts a CAR for a published scorecard (called by the evaluation service). */
  async draftForEvaluation(
    tx: DbOrTx,
    input: {
      supplierId: string;
      scorecardId: string;
      title: string;
      description: string;
      findings: CarFinding[];
      severity: CarSeverity;
      ownerId: string | null;
    },
    actor: Actor,
  ): Promise<CarRow> {
    return this.insert(tx, { ...input, source: 'evaluation', responseDueDate: null }, actor, input.ownerId);
  }

  private async insert(
    tx: DbOrTx,
    v: {
      supplierId: string;
      title: string;
      description: string;
      source: CarSource;
      severity: CarSeverity;
      findings: CarFinding[];
      scorecardId: string | null;
      responseDueDate: string | null;
    },
    actor: Actor,
    ownerId = actor.userId,
  ) {
    const code = await nextNumber(tx, 'car', {
      prefix: 'CAR',
      period: String(new Date().getFullYear()),
      pad: 5,
    });
    const [row] = await tx
      .insert(correctiveActions)
      .values({ code, ...v, ownerId })
      .returning();
    await appendAudit(tx, {
      ...actor.audit,
      action: 'car.create',
      entityType: 'car',
      entityId: row!.id,
      summary: t`시정조치 요구 작성 ${code}: ${v.title}`,
      data: { source: v.source, scorecardId: v.scorecardId },
    });
    return row!;
  }

  async update(input: CarUpdateInput, actor: Actor): Promise<CarDetail> {
    requirePermission(actor, 'car:write');
    return this.db.transaction(async (tx) => {
      const car = await this.lock(tx, input.carId);
      const set: Partial<typeof correctiveActions.$inferInsert> = {};
      const content = ['title', 'severity', 'description', 'findings'] as const;
      if (car.status === 'draft') {
        if (input.title !== undefined) set.title = input.title;
        if (input.severity !== undefined) set.severity = input.severity;
        if (input.description !== undefined) set.description = input.description;
        if (input.findings !== undefined) set.findings = input.findings.map(normFinding);
        if (input.responseDueDate !== undefined) set.responseDueDate = input.responseDueDate;
        if (input.completionDueDate !== undefined) set.completionDueDate = input.completionDueDate;
      } else {
        if (content.some((k) => input[k] !== undefined)) {
          throw invalidState(t`발행한 시정조치 요구의 내용은 바꿀 수 없습니다. 기한만 조정할 수 있습니다.`);
        }
        if (!CAR_OPEN.includes(car.status))
          throw invalidState(t`${CAR_STATUS_LABELS[car.status]} 상태입니다.`);
        if (input.responseDueDate !== undefined) {
          if (car.status !== 'issued')
            throw invalidState(t`계획 회신 기한은 계획 회신 대기 중에만 바꿀 수 있습니다.`);
          if (!input.responseDueDate)
            throw new DomainError('VALIDATION', t`발행된 요구에는 회신 기한이 필요합니다.`);
          set.responseDueDate = input.responseDueDate;
        }
        if (input.completionDueDate !== undefined) {
          if (!['in_progress', 'completion_submitted'].includes(car.status)) {
            throw invalidState(t`완료 기한은 개선 진행 중에만 바꿀 수 있습니다.`);
          }
          if (!input.completionDueDate) throw new DomainError('VALIDATION', t`완료 기한이 필요합니다.`);
          set.completionDueDate = input.completionDueDate;
        }
      }
      if (!Object.keys(set).length) return this.detail(tx, car);
      if (set.responseDueDate !== undefined || set.completionDueDate !== undefined) set.reminderStage = null;
      const [next] = await tx
        .update(correctiveActions)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(correctiveActions.id, car.id))
        .returning();
      if (car.status !== 'draft') {
        const what = () =>
          set.responseDueDate !== undefined
            ? t`개선 계획 회신 기한: ${koDate(set.responseDueDate!)}`
            : t`개선 완료 기한: ${koDate(set.completionDueDate!)}`;
        await this.mailSupplier(
          tx,
          car,
          () => t`[시정조치 기한 변경] ${car.title}`,
          () => `${car.code} "${car.title}"\n${what()}\n${this.link(car.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'car.update',
        entityType: 'car',
        entityId: car.id,
        summary: t`시정조치 요구 수정 ${car.code}`,
        data: { fields: Object.keys(set) },
      });
      return this.detail(tx, next!);
    });
  }

  async issue(input: { carId: string; responseDueDate?: string; reason?: string }, actor: Actor) {
    requirePermission(actor, 'car:write');
    return this.db.transaction(async (tx) => {
      const car = await this.lock(tx, input.carId);
      return this.detail(tx, await this.issueRow(tx, car, input, actor));
    });
  }

  /**
   * Drafts a CAR for a nonconformance report (8D request), inside the caller's transaction.
   * The NCR service issues it right away with {@link issueRow}.
   */
  async draftForNcr(
    tx: DbOrTx,
    input: {
      supplierId: string;
      title: string;
      description: string;
      findings: CarFinding[];
      severity: CarSeverity;
      ownerId: string | null;
    },
    actor: Actor,
  ): Promise<CarRow> {
    return this.insert(
      tx,
      { ...input, source: 'quality', scorecardId: null, responseDueDate: null },
      actor,
      input.ownerId,
    );
  }

  /** Sends a draft CAR to the supplier (caller holds the row lock). */
  async issueRow(
    tx: DbOrTx,
    car: CarRow,
    input: { responseDueDate?: string; reason?: string },
    actor: Actor,
  ): Promise<CarRow> {
    {
      if (car.status !== 'draft')
        throw invalidState(t`${CAR_STATUS_LABELS[car.status]} 상태에서는 발행할 수 없습니다.`);
      const due = input.responseDueDate ?? car.responseDueDate ?? addDays(today(), DEFAULT_PLAN_DAYS);
      if (due < today()) throw new DomainError('VALIDATION', t`회신 기한이 이미 지났습니다.`);
      const supplier = await this.supplierById(tx, car.supplierId);
      if (!(await this.supplierRecipients(tx, car.supplierId)).length) {
        throw new DomainError(
          'VALIDATION',
          t`${supplier.name}에 활성 포털 계정이 없어 회신을 받을 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.`,
        );
      }
      const now = new Date();
      const [next] = await tx
        .update(correctiveActions)
        .set({ status: 'issued', responseDueDate: due, issuedAt: now, reminderStage: null, updatedAt: now })
        .where(eq(correctiveActions.id, car.id))
        .returning();
      await this.mailSupplier(
        tx,
        car,
        () => t`[시정조치 요구] ${car.title}`,
        () =>
          t`${car.code} "${car.title}" (${CAR_SEVERITY_LABELS[car.severity]})\n\n${car.description}\n${
            car.findings.length
              ? t`\n지적 사항:\n${car.findings.map((f, i) => `${i + 1}. ${f.title}${f.detail ? ` — ${f.detail}` : ''}`).join('\n')}\n`
              : ''
          }\n${koDate(due)}까지 협력사 포털에서 개선 계획(원인 분석, 시정·재발 방지 대책, 완료 목표일)을 제출해 주세요.\n${this.link(car.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'car.issue',
        entityType: 'car',
        entityId: car.id,
        summary: t`시정조치 요구 발행 ${car.code} → ${supplier.name} (회신 기한 ${due})`,
        data: { reason: input.reason ?? null },
      });
      return next!;
    }
  }

  async review(input: CarReviewInput, actor: Actor): Promise<CarDetail> {
    requirePermission(actor, 'car:write');
    return this.db.transaction(async (tx) => {
      const car = await this.lock(tx, input.carId);
      if (car.status !== 'plan_submitted' && car.status !== 'completion_submitted') {
        throw invalidState(t`검토할 회신이 없습니다 (현재: ${CAR_STATUS_LABELS[car.status]}).`);
      }
      const kind = car.status === 'plan_submitted' ? 'plan' : 'completion';
      const [resp] = await tx
        .select()
        .from(carResponses)
        .where(
          and(eq(carResponses.carId, car.id), eq(carResponses.kind, kind), isNull(carResponses.decision)),
        )
        .orderBy(desc(carResponses.round))
        .limit(1);
      if (!resp) throw invalidState(t`검토할 회신이 없습니다.`);
      const now = new Date();
      await tx
        .update(carResponses)
        .set({
          decision: input.decision,
          reviewComment: input.comment,
          reviewedBy: actor.userId,
          reviewedAt: now,
        })
        .where(eq(carResponses.id, resp.id));
      const day = today();
      const grace = addDays(day, RETURN_GRACE_DAYS);
      let set: Partial<typeof correctiveActions.$inferInsert>;
      let mail: () => string;
      if (kind === 'plan' && input.decision === 'accepted') {
        const due = input.completionDueDate ?? resp.content.targetDate ?? grace;
        if (due < day)
          throw new DomainError('VALIDATION', t`완료 기한이 이미 지났습니다. completionDueDate를 주세요.`);
        set = { status: 'in_progress', completionDueDate: due };
        mail = () =>
          t`개선 계획이 승인되었습니다. ${koDate(due)}까지 개선을 마치고 협력사 포털에서 완료 보고(증빙 첨부)를 제출해 주세요.`;
      } else if (kind === 'plan') {
        const due = !car.responseDueDate || car.responseDueDate < grace ? grace : car.responseDueDate;
        set = { status: 'issued', responseDueDate: due };
        mail = () => t`개선 계획이 반려되었습니다. 검토 의견을 반영해 ${koDate(due)}까지 다시 제출해 주세요.`;
      } else if (input.decision === 'accepted') {
        set = { status: 'closed', closedAt: now, closeComment: input.comment };
        mail = () => t`개선 완료가 확인되어 시정조치 요구를 종결합니다. 협조에 감사드립니다.`;
      } else {
        const due = !car.completionDueDate || car.completionDueDate < grace ? grace : car.completionDueDate;
        set = { status: 'in_progress', completionDueDate: due };
        mail = () => t`완료 보고가 반려되었습니다. 검토 의견을 반영해 ${koDate(due)}까지 다시 보고해 주세요.`;
      }
      const [next] = await tx
        .update(correctiveActions)
        .set({ ...set, reminderStage: null, updatedAt: now })
        .where(eq(correctiveActions.id, car.id))
        .returning();
      await this.mailSupplier(
        tx,
        car,
        () =>
          input.decision !== 'accepted'
            ? t`[시정조치 반려] ${car.title}`
            : kind === 'plan'
              ? t`[시정조치 계획 승인] ${car.title}`
              : t`[시정조치 종결] ${car.title}`,
        () => t`${car.code} "${car.title}"\n${mail()}\n\n검토 의견: ${input.comment}\n${this.link(car.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: `car.${kind}.${input.decision === 'accepted' ? 'accept' : 'reject'}`,
        entityType: 'car',
        entityId: car.id,
        summary:
          kind === 'plan'
            ? input.decision === 'accepted'
              ? t`시정조치 계획 승인 ${car.code} (${resp.round}차)`
              : t`시정조치 계획 반려 ${car.code} (${resp.round}차)`
            : input.decision === 'accepted'
              ? t`시정조치 완료 보고 승인 ${car.code} (${resp.round}차)`
              : t`시정조치 완료 보고 반려 ${car.code} (${resp.round}차)`,
        data: { comment: input.comment },
      });
      return this.detail(tx, next!);
    });
  }

  async cancel(input: { carId: string; reason: string }, actor: Actor): Promise<CarDetail> {
    requirePermission(actor, 'car:write');
    return this.db.transaction(async (tx) => {
      const car = await this.lock(tx, input.carId);
      if (car.status === 'closed' || car.status === 'cancelled') {
        throw invalidState(t`${CAR_STATUS_LABELS[car.status]} 상태입니다.`);
      }
      const now = new Date();
      const [next] = await tx
        .update(correctiveActions)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: input.reason, updatedAt: now })
        .where(eq(correctiveActions.id, car.id))
        .returning();
      if (car.status !== 'draft') {
        await this.mailSupplier(
          tx,
          car,
          () => t`[시정조치 요구 취소] ${car.title}`,
          () => t`${car.code} "${car.title}" 요구를 취소합니다.\n사유: ${input.reason}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'car.cancel',
        entityType: 'car',
        entityId: car.id,
        summary: t`시정조치 요구 취소 ${car.code}`,
        data: { reason: input.reason },
      });
      return this.detail(tx, next!);
    });
  }

  /** Reminds suppliers before plan/completion due dates and escalates overdue ones to the owner. */
  async tick(day = today()): Promise<{ reminded: number }> {
    const rows = await this.db
      .select({ id: correctiveActions.id })
      .from(correctiveActions)
      .where(inArray(correctiveActions.status, ['issued', 'in_progress']));
    let reminded = 0;
    for (const { id } of rows) {
      await this.db.transaction(async (tx) => {
        const car = await this.lock(tx, id);
        const plan = car.status === 'issued';
        if (!plan && car.status !== 'in_progress') return;
        const due = plan ? car.responseDueDate : car.completionDueDate;
        if (!due) return;
        const left = daysBetween(day, due);
        const ahead = plan ? CAR_PLAN_REMINDER_DAYS : CAR_COMPLETION_REMINDER_DAYS;
        const prefix = plan ? 'plan' : 'done';
        const stage = left < 0 ? `${prefix}:0` : left <= ahead ? `${prefix}:${ahead}` : null;
        if (!stage || car.reminderStage === stage) return;
        if (car.reminderStage === `${prefix}:0`) return;
        await tx
          .update(correctiveActions)
          .set({ reminderStage: stage })
          .where(eq(correctiveActions.id, car.id));
        if (left < 0) {
          await this.mailSupplier(
            tx,
            car,
            () => t`[시정조치 기한 초과] ${car.title}`,
            () =>
              plan
                ? t`${car.code} "${car.title}"의 개선 계획 제출 기한(${koDate(due)})이 ${-left}일 지났습니다. 즉시 제출해 주세요.\n${this.link(car.id)}`
                : t`${car.code} "${car.title}"의 개선 완료 보고 기한(${koDate(due)})이 ${-left}일 지났습니다. 즉시 제출해 주세요.\n${this.link(car.id)}`,
          );
          await this.mailOwner(
            tx,
            car,
            () => t`[시정조치 기한 초과] ${car.title}`,
            () =>
              plan
                ? t`${car.code} "${car.title}": 협력사의 개선 계획 제출이 기한(${koDate(due)})을 ${-left}일 넘겼습니다.`
                : t`${car.code} "${car.title}": 협력사의 개선 완료 보고이 기한(${koDate(due)})을 ${-left}일 넘겼습니다.`,
          );
        } else {
          await this.mailSupplier(
            tx,
            car,
            () => t`[시정조치 기한 ${left}일 전] ${car.title}`,
            () =>
              plan
                ? t`${car.code} "${car.title}"의 개선 계획 제출 기한은 ${koDate(due)}입니다.\n${this.link(car.id)}`
                : t`${car.code} "${car.title}"의 개선 완료 보고 기한은 ${koDate(due)}입니다.\n${this.link(car.id)}`,
          );
        }
        reminded++;
      });
    }
    return { reminded };
  }

  // ================================================================ supplier (portal)

  async portalList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select()
      .from(correctiveActions)
      .where(and(eq(correctiveActions.supplierId, supplierId), ne(correctiveActions.status, 'draft')))
      .orderBy(desc(correctiveActions.updatedAt));
    return rows.map((r) => {
      const s = dueOf(r);
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        sourceLabel: CAR_SOURCE_LABELS[r.source],
        severity: r.severity,
        severityLabel: CAR_SEVERITY_LABELS[r.severity],
        status: r.status,
        statusLabel: CAR_PORTAL_STATUS_LABELS[r.status],
        actionNeeded: r.status === 'issued' || r.status === 'in_progress',
        dueDate: s.dueDate,
        overdueDays: s.overdueDays,
        issuedAt: r.issuedAt?.toISOString() ?? null,
      };
    });
  }

  async portalGet(carId: string, actor: Actor, db: DbOrTx = this.db) {
    const car = await this.portalRow(db, carId, requireSupplier(actor));
    const d = await this.detail(db, car);
    return {
      id: d.id,
      code: d.code,
      title: d.title,
      sourceLabel: d.sourceLabel,
      severity: d.severity,
      severityLabel: d.severityLabel,
      status: d.status,
      statusLabel: CAR_PORTAL_STATUS_LABELS[d.status],
      description: d.description,
      findings: d.findings,
      responseDueDate: d.responseDueDate,
      completionDueDate: d.completionDueDate,
      dueDate: d.dueDate,
      overdueDays: d.overdueDays,
      issuedAt: d.issuedAt,
      closedAt: d.closedAt,
      closeComment: d.closeComment,
      cancelReason: d.cancelReason,
      evaluation: d.evaluation ? { cycleName: d.evaluation.cycleName, grade: d.evaluation.grade } : null,
      responses: d.responses.map((r) => ({
        ...r,
        submittedBy: r.submittedBy,
        reviewedBy: r.reviewedBy ? t`구매 담당` : null,
      })),
      /** Files uploaded but not yet sent with a response. */
      drafts: (await this.attachments(db, car.id)).filter((a) => a.party === 'supplier' && !a.responseId),
      canPlan: car.status === 'issued',
      canComplete: car.status === 'in_progress',
    };
  }

  async portalUpload(carId: string, file: { data: Buffer; name: string }, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const car = await this.portalRow(tx, carId, supplierId, true);
      if (car.status !== 'issued' && car.status !== 'in_progress') {
        throw invalidState(t`지금은 파일을 올릴 수 없습니다.`);
      }
      const [n] = await tx
        .select({ n: count() })
        .from(carAttachments)
        .where(and(eq(carAttachments.carId, car.id), isNull(carAttachments.responseId)));
      if ((n?.n ?? 0) >= 20) throw new DomainError('VALIDATION', t`제출 전 첨부는 20개까지입니다.`);
      const stored = await this.store.put(tx, { data: file.data, name: file.name, uploadedBy: actor.userId });
      const [a] = await tx
        .insert(carAttachments)
        .values({ carId: car.id, fileId: stored.id, party: 'supplier', uploadedBy: actor.userId })
        .returning();
      await appendAudit(tx, {
        ...actor.audit,
        action: 'car.attachment.upload',
        entityType: 'car',
        entityId: car.id,
        summary: t`시정조치 증빙 업로드 ${car.code}: ${stored.originalName}`,
      });
      return attachmentView(a!, stored);
    });
  }

  async portalRemoveUpload(carId: string, attachmentId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const car = await this.portalRow(tx, carId, supplierId, true);
      const [a] = await tx
        .select()
        .from(carAttachments)
        .where(and(eq(carAttachments.id, attachmentId), eq(carAttachments.carId, car.id)));
      if (!a || a.responseId || a.party !== 'supplier') throw notFound(t`첨부`, attachmentId);
      await tx.delete(carAttachments).where(eq(carAttachments.id, a.id));
      return { ok: true };
    });
  }

  /** File of a CAR attachment: suppliers see their own CARs only. */
  async openFile(carId: string, fileId: string, actor: Actor) {
    await this.attachmentFile(carId, fileId, actor);
    return this.store.read(this.db, fileId);
  }

  /** The stored file row of a CAR attachment (access-checked, without the content). */
  async attachmentFile(carId: string, fileId: string, actor: Actor) {
    if (actor.supplierId) {
      await this.portalRow(this.db, carId, actor.supplierId);
    } else {
      requirePermission(actor, 'car:read');
    }
    const [a] = await this.db
      .select({ id: carAttachments.id })
      .from(carAttachments)
      .where(and(eq(carAttachments.carId, carId), eq(carAttachments.fileId, fileId)));
    if (!a) throw notFound(t`첨부`, fileId);
    const [f] = await this.db.select().from(files).where(eq(files.id, fileId));
    if (!f) throw notFound(t`첨부`, fileId);
    return f;
  }

  async portalSubmitPlan(carId: string, input: PortalCarPlanInput, actor: Actor) {
    if (input.targetDate < today()) throw new DomainError('VALIDATION', t`완료 목표일이 이미 지났습니다.`);
    return this.portalRespond(
      carId,
      'plan',
      'issued',
      'plan_submitted',
      {
        containment: input.containment,
        rootCause: input.rootCause,
        correctiveAction: input.correctiveAction,
        preventiveAction: input.preventiveAction ?? null,
        owner: input.owner,
        targetDate: input.targetDate,
      },
      input.attachmentIds,
      actor,
    );
  }

  async portalSubmitCompletion(carId: string, input: PortalCarCompletionInput, actor: Actor) {
    return this.portalRespond(
      carId,
      'completion',
      'in_progress',
      'completion_submitted',
      { result: input.result },
      input.attachmentIds,
      actor,
    );
  }

  private async portalRespond(
    carId: string,
    kind: 'plan' | 'completion',
    from: CarStatus,
    to: CarStatus,
    content: CarResponseContent,
    attachmentIds: string[],
    actor: Actor,
  ) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const car = await this.portalRow(tx, carId, supplierId, true);
      if (car.status !== from) {
        throw invalidState(
          kind === 'plan'
            ? t`지금은 개선 계획을 제출할 수 없습니다 (${CAR_PORTAL_STATUS_LABELS[car.status]}).`
            : t`지금은 완료 보고을 제출할 수 없습니다 (${CAR_PORTAL_STATUS_LABELS[car.status]}).`,
        );
      }
      const [last] = await tx
        .select({ round: carResponses.round })
        .from(carResponses)
        .where(and(eq(carResponses.carId, car.id), eq(carResponses.kind, kind)))
        .orderBy(desc(carResponses.round))
        .limit(1);
      const round = (last?.round ?? 0) + 1;
      const [resp] = await tx
        .insert(carResponses)
        .values({ carId: car.id, kind, round, content, submittedBy: actor.userId })
        .returning();
      if (attachmentIds.length) {
        const rows = await tx
          .select({ id: carAttachments.id })
          .from(carAttachments)
          .where(
            and(
              eq(carAttachments.carId, car.id),
              inArray(carAttachments.id, attachmentIds),
              isNull(carAttachments.responseId),
              eq(carAttachments.party, 'supplier'),
            ),
          );
        if (rows.length !== new Set(attachmentIds).size)
          throw new DomainError('VALIDATION', t`첨부 파일을 찾을 수 없습니다.`);
        await tx
          .update(carAttachments)
          .set({ responseId: resp!.id })
          .where(inArray(carAttachments.id, attachmentIds));
      }
      const [next] = await tx
        .update(correctiveActions)
        .set({ status: to, updatedAt: new Date() })
        .where(eq(correctiveActions.id, car.id))
        .returning();
      const supplier = await this.supplierById(tx, car.supplierId);
      await this.mailOwner(
        tx,
        car,
        () =>
          kind === 'plan'
            ? t`[시정조치 계획 회신] ${supplier.name} ${car.title}`
            : t`[시정조치 완료 보고] ${supplier.name} ${car.title}`,
        () => {
          const target = content.targetDate ? t`\n완료 목표일: ${koDate(content.targetDate)}` : '';
          return kind === 'plan'
            ? t`${car.code} "${car.title}"에 ${supplier.name}이(가) 개선 계획(${round}차)를 제출했습니다.${target}\nClaude 또는 ChatGPT에서 "${car.code} 보여줘"라고 요청해 검토하세요.`
            : t`${car.code} "${car.title}"에 ${supplier.name}이(가) 완료 보고(${round}차)를 제출했습니다.${target}\nClaude 또는 ChatGPT에서 "${car.code} 보여줘"라고 요청해 검토하세요.`;
        },
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: `car.${kind}.submit`,
        entityType: 'car',
        entityId: car.id,
        summary:
          kind === 'plan'
            ? t`시정조치 계획 제출 ${car.code} (${round}차, 첨부 ${attachmentIds.length})`
            : t`시정조치 완료 보고 제출 ${car.code} (${round}차, 첨부 ${attachmentIds.length})`,
      });
      return this.portalGet(next!.id, actor, tx);
    });
  }

  // ================================================================ helpers

  private async summary(db: DbOrTx, r: CarRow): Promise<CarSummary> {
    const [s] = await db
      .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
      .from(suppliers)
      .where(eq(suppliers.id, r.supplierId));
    const owner = r.ownerId
      ? ((await db.select({ name: users.name }).from(users).where(eq(users.id, r.ownerId)))[0]?.name ?? null)
      : null;
    let evaluation: CarSummary['evaluation'] = null;
    if (r.scorecardId) {
      const [e] = await db
        .select({
          code: evaluationCycles.code,
          name: evaluationCycles.name,
          grade: evaluationScorecards.grade,
        })
        .from(evaluationScorecards)
        .innerJoin(evaluationCycles, eq(evaluationCycles.id, evaluationScorecards.cycleId))
        .where(eq(evaluationScorecards.id, r.scorecardId));
      if (e)
        evaluation = { scorecardId: r.scorecardId, cycleCode: e.code, cycleName: e.name, grade: e.grade };
    }
    return {
      id: r.id,
      code: r.code,
      title: r.title,
      supplier: s!,
      source: r.source,
      sourceLabel: CAR_SOURCE_LABELS[r.source],
      severity: r.severity,
      severityLabel: CAR_SEVERITY_LABELS[r.severity],
      status: r.status,
      statusLabel: CAR_STATUS_LABELS[r.status],
      ...dueOf(r),
      owner,
      evaluation,
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private async detail(db: DbOrTx, r: CarRow): Promise<CarDetail> {
    const summary = await this.summary(db, r);
    const rows = await db
      .select({ r: carResponses, by: users.name })
      .from(carResponses)
      .leftJoin(users, eq(users.id, carResponses.submittedBy))
      .where(eq(carResponses.carId, r.id))
      .orderBy(asc(carResponses.submittedAt));
    const reviewers = new Map<string, string>();
    const ids = rows.map((x) => x.r.reviewedBy).filter((x): x is string => !!x);
    if (ids.length) {
      for (const u of await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, ids))) {
        reviewers.set(u.id, u.name);
      }
    }
    const atts = await this.attachments(db, r.id);
    const responses = rows.map(({ r: x, by }) =>
      responseView(x, by, x.reviewedBy ? (reviewers.get(x.reviewedBy) ?? null) : null, atts),
    );
    const pending = responses.findLast((x) => x.decision === null) ?? null;
    const open = CAR_OPEN.includes(r.status);
    return {
      ...summary,
      description: r.description,
      findings: r.findings,
      responseDueDate: r.responseDueDate,
      completionDueDate: r.completionDueDate,
      issuedAt: r.issuedAt?.toISOString() ?? null,
      closedAt: r.closedAt?.toISOString() ?? null,
      closeComment: r.closeComment,
      cancelReason: r.cancelReason,
      responses,
      pending: r.status === 'plan_submitted' || r.status === 'completion_submitted' ? pending : null,
      can: {
        edit: r.status === 'draft',
        issue: r.status === 'draft',
        review: r.status === 'plan_submitted' || r.status === 'completion_submitted',
        cancel: r.status === 'draft' || open,
        extend: r.status === 'issued' || r.status === 'in_progress',
      },
    };
  }

  private async attachments(db: DbOrTx, carId: string): Promise<CarAttachmentView[]> {
    const rows = await db
      .select({ a: carAttachments, f: files })
      .from(carAttachments)
      .innerJoin(files, eq(files.id, carAttachments.fileId))
      .where(eq(carAttachments.carId, carId))
      .orderBy(asc(carAttachments.createdAt));
    return rows.map(({ a, f }) => attachmentView(a, f));
  }

  private async supplierRow(db: DbOrTx, ref: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const [s] = await db
      .select()
      .from(suppliers)
      .where(isUuid ? eq(suppliers.id, ref) : eq(suppliers.code, ref.toUpperCase()))
      .limit(1);
    if (!s) throw notFound(t`협력사`, ref);
    return s;
  }

  private async supplierById(db: DbOrTx, id: string) {
    const [s] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!s) throw notFound(t`협력사`, id);
    return s;
  }

  private async row(db: DbOrTx, id: string) {
    const [r] = await db.select().from(correctiveActions).where(eq(correctiveActions.id, id)).limit(1);
    if (!r) throw notFound(t`시정조치 요구`, id);
    return r;
  }

  private async lock(db: DbOrTx, id: string) {
    const [r] = await db
      .select()
      .from(correctiveActions)
      .where(eq(correctiveActions.id, id))
      .for('update')
      .limit(1);
    if (!r) throw notFound(t`시정조치 요구`, id);
    return r;
  }

  private async portalRow(db: DbOrTx, id: string, supplierId: string, lock = false) {
    const r = lock ? await this.lock(db, id) : await this.row(db, id);
    // Another supplier's CAR, or a draft, looks the same as one that does not exist.
    if (r.supplierId !== supplierId || r.status === 'draft') throw notFound(t`시정조치 요구`, id);
    return r;
  }

  private link(id: string) {
    return `${this.opts.portalUrl}/portal/?car=${id}`;
  }

  private async supplierRecipients(db: DbOrTx, supplierId: string) {
    const rows = await db
      .select({ email: users.email })
      .from(users)
      .where(
        and(eq(users.supplierId, supplierId), eq(users.status, 'active'), ne(users.userType, 'internal')),
      );
    return rows.map((r) => r.email);
  }

  private async mailSupplier(tx: DbOrTx, car: CarRow, subject: () => string, body: () => string) {
    for (const to of await this.supplierRecipients(tx, car.supplierId)) {
      await queueMail(tx, { to, subject, body, relatedType: 'car', relatedId: car.id });
    }
  }

  private async mailOwner(tx: DbOrTx, car: CarRow, subject: () => string, body: () => string) {
    if (!car.ownerId) return;
    const [owner] = await tx
      .select({ email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, car.ownerId));
    if (owner?.status !== 'active') return;
    await queueMail(tx, { to: owner.email, subject, body, relatedType: 'car', relatedId: car.id });
  }
}

function dueOf(r: CarRow): { dueDate: string | null; overdueDays: number | null } {
  const due =
    r.status === 'issued'
      ? r.responseDueDate
      : r.status === 'in_progress' || r.status === 'completion_submitted'
        ? r.completionDueDate
        : r.status === 'draft'
          ? r.responseDueDate
          : null;
  if (!due) return { dueDate: null, overdueDays: null };
  const late = r.status === 'issued' || r.status === 'in_progress' ? daysBetween(due, today()) : 0;
  return { dueDate: due, overdueDays: late > 0 ? late : null };
}

function normFinding(f: { title: string; detail?: string | null; criterionKey?: string | null }): CarFinding {
  return { title: f.title, detail: f.detail ?? null, criterionKey: f.criterionKey ?? null };
}

function attachmentView(
  a: typeof carAttachments.$inferSelect,
  f: typeof files.$inferSelect,
): CarAttachmentView {
  return {
    id: a.id,
    fileId: f.id,
    name: f.originalName,
    size: f.size,
    contentType: f.contentType,
    party: a.party,
    responseId: a.responseId,
    createdAt: a.createdAt.toISOString(),
  };
}

function responseView(
  r: ResponseRow,
  by: string | null,
  reviewer: string | null,
  atts: CarAttachmentView[],
): CarResponseView {
  return {
    id: r.id,
    kind: r.kind,
    kindLabel: r.kind === 'plan' ? t`개선 계획` : t`완료 보고`,
    round: r.round,
    content: r.content,
    submittedBy: by,
    submittedAt: r.submittedAt.toISOString(),
    decision: r.decision,
    reviewComment: r.reviewComment,
    reviewedBy: reviewer,
    reviewedAt: r.reviewedAt?.toISOString() ?? null,
    attachments: atts.filter((a) => a.responseId === r.id),
  };
}

/** Title/description/findings for a CAR made from an evaluation result. */
export function evaluationPrefill(
  cycle: typeof evaluationCycles.$inferSelect,
  sc: typeof evaluationScorecards.$inferSelect,
  findings: CarFinding[] | null,
  weak: Array<{ key: string; name: string; score: number | null; detail: string | null }> = [],
) {
  const band = cycle.grades.find((g) => g.grade === sc.grade);
  return {
    title: t`[평가 개선] ${cycle.name}${sc.grade ? t` ${sc.grade}등급` : ''}`,
    description:
      t`${cycle.name}(${cycle.periodStart} ~ ${cycle.periodEnd}) 결과 ${sc.totalScore ?? '-'}점${
        sc.grade ? t`, ${sc.grade}등급(${band?.label ?? ''})` : ''
      }입니다.\n` +
      t`아래 약점 항목의 원인을 분석하고 시정·재발 방지 대책과 완료 목표일을 담은 개선 계획을 제출해 주세요.`,
    findings:
      findings ??
      weak.map((w) => ({
        title: t`${w.name}: ${w.score ?? '-'}점`,
        detail: w.detail,
        criterionKey: w.key,
      })),
  };
}

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}
