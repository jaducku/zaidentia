import {
  type Db,
  type DbOrTx,
  type EsgAnswer,
  type EsgQuestion,
  esgCampaigns,
  esgQuestionnaires,
  esgResponseFiles,
  esgResponses,
  files,
  type MineralDeclaration,
  suppliers,
  users,
} from '@zaidentia/db';
import {
  ESG_CAMPAIGN_STATUS_LABELS,
  ESG_DEFAULT_DAYS,
  ESG_PORTAL_STATUS_LABELS,
  ESG_RATINGS,
  ESG_REMINDER_DAYS,
  ESG_RESPONSE_STATUS_LABELS,
  ESG_SECTION_LABELS,
  type EsgCampaignCreateInput,
  type EsgCampaignListInput,
  type EsgCampaignStatus,
  type EsgCampaignUpdateInput,
  type EsgQuestionnaireSaveInput,
  type EsgResponseReviewInput,
  type EsgResponseStatus,
  MINERAL_LABELS,
  type Mineral,
  type Page,
  type PortalEsgSaveInput,
  SMELTER_STATUS_LABELS,
} from '@zaidentia/shared';
import { t, tr, tx } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, inArray, ne, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { DOCUMENT_TYPES, type FileStore } from '../../platform/files.js';
import { type MailText, queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import { koDate } from '../contracts/render.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';
import type { RiskService } from './risk.service.js';
import { answerPoints, checkAnswer, esgMissing, scoreEsg } from './scoring.js';

type QRow = typeof esgQuestionnaires.$inferSelect;
type CampaignRow = typeof esgCampaigns.$inferSelect;
type ResponseRow = typeof esgResponses.$inferSelect;
type Ref = { id: string; code: string; name: string };

const ATTACHMENT_TYPES = [
  ...DOCUMENT_TYPES,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;
const ANSWERING: EsgResponseStatus[] = ['requested', 'draft', 'returned'];
const T3G: Mineral[] = ['tin', 'tantalum', 'tungsten', 'gold'];

export interface CampaignSummary {
  id: string;
  code: string;
  name: string;
  status: EsgCampaignStatus;
  statusLabel: string;
  questionnaire: { id: string; code: string; version: number; name: string; includeMinerals: boolean };
  dueDate: string | null;
  owner: string | null;
  launchedAt: string | null;
  progress: {
    total: number;
    submitted: number;
    accepted: number;
    returned: number;
    open: number;
    expired: number;
  };
  averageScore: number | null;
  createdAt: string;
}

export class EsgService {
  constructor(
    private readonly db: Db,
    private readonly store: FileStore,
    private readonly risk: RiskService,
    private readonly opts: { portalUrl: string; companyName: string },
  ) {}

  // ================================================================ questionnaires

  async listQuestionnaires(actor: Actor) {
    requirePermission(actor, 'risk:read');
    const rows = await this.db
      .select()
      .from(esgQuestionnaires)
      .orderBy(asc(esgQuestionnaires.code), desc(esgQuestionnaires.version));
    const used = await this.db
      .select({ id: esgCampaigns.questionnaireId, n: count() })
      .from(esgCampaigns)
      .groupBy(esgCampaigns.questionnaireId);
    const latest = new Map<string, QRow>();
    for (const r of rows) if (!latest.has(r.code)) latest.set(r.code, r);
    return [...latest.values()].map((q) => ({
      ...questionnaireSummary(q),
      versions: rows.filter((r) => r.code === q.code).length,
      campaigns: used
        .filter((u) => rows.some((r) => r.id === u.id && r.code === q.code))
        .reduce((s, u) => s + u.n, 0),
    }));
  }

  async getQuestionnaire(input: { code: string; version?: number }, actor: Actor) {
    requirePermission(actor, 'risk:read');
    const q = await this.questionnaireRow(this.db, input.code, input.version);
    return {
      ...questionnaireSummary(q),
      questions: q.questions,
      can: { manage: actor.permissions.has('risk:manage') },
    };
  }

  /** Updates the latest version in place while unused; otherwise saves a new version. */
  async saveQuestionnaire(input: EsgQuestionnaireSaveInput, actor: Actor) {
    requirePermission(actor, 'risk:manage');
    return this.db.transaction(async (tx) => {
      const [latest] = await tx
        .select()
        .from(esgQuestionnaires)
        .where(eq(esgQuestionnaires.code, input.code))
        .orderBy(desc(esgQuestionnaires.version))
        .limit(1)
        .for('update');
      const questions: EsgQuestion[] = input.questions.map((q) => ({
        key: q.key,
        section: q.section,
        text: q.text,
        help: q.help ?? null,
        type: q.type,
        ...(q.type === 'choice' ? { options: q.options } : {}),
        points: q.points,
        yesIsGood: q.yesIsGood,
        required: q.required,
        evidence: q.evidence,
      }));
      const values = {
        name: input.name,
        description: input.description ?? null,
        questions,
        includeMinerals: input.includeMinerals,
        active: input.active,
      };
      let row: QRow;
      let action: string;
      if (latest) {
        const [use] = await tx
          .select({ n: count() })
          .from(esgCampaigns)
          .where(and(eq(esgCampaigns.questionnaireId, latest.id), ne(esgCampaigns.status, 'cancelled')));
        if ((use?.n ?? 0) === 0) {
          [row] = (await tx
            .update(esgQuestionnaires)
            .set(values)
            .where(eq(esgQuestionnaires.id, latest.id))
            .returning()) as [QRow];
          action = t`수정 (v${row.version})`;
        } else {
          [row] = (await tx
            .insert(esgQuestionnaires)
            .values({ ...values, code: input.code, version: latest.version + 1, createdBy: actor.userId })
            .returning()) as [QRow];
          action = t`새 버전 v${row.version} (v${latest.version}은 발송에 쓰여 보존)`;
        }
      } else {
        [row] = (await tx
          .insert(esgQuestionnaires)
          .values({ ...values, code: input.code, version: 1, createdBy: actor.userId })
          .returning()) as [QRow];
        action = registered();
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.questionnaire.save',
        entityType: 'esg_questionnaire',
        entityId: row.id,
        summary: t`ESG 설문지 ${row.code} ${action}: ${row.name}`,
      });
      return { ...questionnaireSummary(row), questions: row.questions, saved: action, can: { manage: true } };
    });
  }

  // ================================================================ campaigns

  async listCampaigns(input: EsgCampaignListInput, actor: Actor): Promise<Page<CampaignSummary>> {
    requirePermission(actor, 'risk:read');
    const cond = input.statuses?.length ? inArray(esgCampaigns.status, input.statuses) : undefined;
    const [total] = await this.db.select({ n: count() }).from(esgCampaigns).where(cond);
    const rows = await this.db
      .select()
      .from(esgCampaigns)
      .where(cond)
      .orderBy(
        sql`case ${esgCampaigns.status} when 'open' then 0 when 'draft' then 1 else 2 end`,
        desc(esgCampaigns.createdAt),
        desc(esgCampaigns.id),
      )
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: await this.campaignSummaries(this.db, rows),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async getCampaign(
    input: { campaignId: string; responseStatuses?: EsgResponseStatus[] },
    actor: Actor,
    db: DbOrTx = this.db,
  ) {
    requirePermission(actor, 'risk:read');
    const c = await this.campaignRow(db, input.campaignId);
    const [summary] = await this.campaignSummaries(db, [c]);
    const where: SQL[] = [eq(esgResponses.campaignId, c.id)];
    if (input.responseStatuses?.length) where.push(inArray(esgResponses.status, input.responseStatuses));
    const rows = await db
      .select({ r: esgResponses, s: { id: suppliers.id, code: suppliers.code, name: suppliers.name } })
      .from(esgResponses)
      .innerJoin(suppliers, eq(suppliers.id, esgResponses.supplierId))
      .where(and(...where))
      .orderBy(
        sql`case ${esgResponses.status} when 'submitted' then 0 when 'returned' then 1 when 'draft' then 2 when 'requested' then 3 else 4 end`,
        asc(suppliers.name),
      );
    const noPortal = await this.suppliersWithoutPortal(
      db,
      rows.map((r) => r.s.id),
    );
    const q = await this.questionnaireById(db, c.questionnaireId);
    return {
      ...summary!,
      message: c.message,
      cancelReason: c.cancelReason,
      questionCount: q.questions.length,
      responses: rows.map(({ r, s }) => ({
        id: r.id,
        supplier: s,
        status: r.status,
        statusLabel: ESG_RESPONSE_STATUS_LABELS[r.status],
        round: r.round,
        score: r.score,
        rating: r.rating,
        sectionScores: r.sectionScores,
        submittedAt: r.submittedAt?.toISOString() ?? null,
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
        noPortalAccount: noPortal.has(s.id),
        minerals: r.minerals ? mineralBrief(r.minerals) : null,
      })),
      can: {
        edit: actor.permissions.has('risk:write') && (c.status === 'draft' || c.status === 'open'),
        launch: actor.permissions.has('risk:write') && c.status === 'draft',
        close: actor.permissions.has('risk:write') && c.status === 'open',
        cancel: actor.permissions.has('risk:write') && (c.status === 'draft' || c.status === 'open'),
        review: actor.permissions.has('risk:manage'),
      },
    };
  }

  async createCampaign(input: EsgCampaignCreateInput, actor: Actor) {
    requirePermission(actor, 'risk:write');
    return this.db.transaction(async (tx) => {
      const q = await this.questionnaireRow(tx, input.questionnaire);
      if (!q.active) throw invalidState(t`설문지 ${q.code}가 비활성 상태입니다.`);
      if (input.dueDate && input.dueDate < today())
        throw new DomainError('VALIDATION', t`응답 기한이 지났습니다.`);
      const targets = await this.resolveSuppliers(tx, input.suppliers ?? [], input.allApproved ?? false);
      if (!targets.length) throw new DomainError('VALIDATION', t`대상 협력사가 없습니다.`);
      const code = await nextNumber(tx, 'esg_campaign', {
        prefix: 'ESG',
        period: today().slice(0, 4),
        pad: 3,
      });
      const [c] = (await tx
        .insert(esgCampaigns)
        .values({
          code,
          name: input.name,
          questionnaireId: q.id,
          dueDate: input.dueDate ?? null,
          message: input.message ?? null,
          ownerId: actor.userId,
        })
        .returning()) as [CampaignRow];
      await tx.insert(esgResponses).values(targets.map((s) => ({ campaignId: c.id, supplierId: s.id })));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.campaign.create',
        entityType: 'esg_campaign',
        entityId: c.id,
        summary: t`ESG 자가진단 ${code} 작성: ${c.name} (${q.code} v${q.version}, 협력사 ${targets.length}곳)`,
      });
      return this.getCampaign({ campaignId: c.id }, actor, tx);
    });
  }

  async updateCampaign(input: EsgCampaignUpdateInput, actor: Actor) {
    requirePermission(actor, 'risk:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lockCampaign(tx, input.campaignId);
      if (c.status !== 'draft' && c.status !== 'open')
        throw invalidState(t`${ESG_CAMPAIGN_STATUS_LABELS[c.status]} 상태에서는 고칠 수 없습니다.`);
      const changes: string[] = [];
      const set: Partial<typeof esgCampaigns.$inferInsert> = {};
      if (input.name) set.name = input.name;
      if (input.message !== undefined) set.message = input.message;
      if (input.dueDate && input.dueDate !== c.dueDate) {
        if (input.dueDate < today()) throw new DomainError('VALIDATION', t`응답 기한이 지났습니다.`);
        set.dueDate = input.dueDate;
        changes.push(t`기한 ${c.dueDate ?? '-'} → ${input.dueDate}`);
        if (c.status === 'open')
          await tx
            .update(esgResponses)
            .set({ reminderStage: null })
            .where(and(eq(esgResponses.campaignId, c.id), inArray(esgResponses.status, ANSWERING)));
      }
      if (Object.keys(set).length) await tx.update(esgCampaigns).set(set).where(eq(esgCampaigns.id, c.id));
      const next = { ...c, ...set } as CampaignRow;
      if (input.removeSuppliers?.length) {
        const ids = (await this.resolveSuppliers(tx, input.removeSuppliers, false)).map((s) => s.id);
        const rows = await tx
          .select()
          .from(esgResponses)
          .where(and(eq(esgResponses.campaignId, c.id), inArray(esgResponses.supplierId, ids)));
        const blocked = rows.filter((r) => r.status !== 'requested');
        if (blocked.length)
          throw invalidState(t`응답을 시작한 협력사는 뺄 수 없습니다. 캠페인을 마감하세요.`);
        if (rows.length) {
          await tx.delete(esgResponses).where(
            inArray(
              esgResponses.id,
              rows.map((r) => r.id),
            ),
          );
          changes.push(t`협력사 ${rows.length}곳 제외`);
        }
      }
      if (input.addSuppliers?.length) {
        const targets = await this.resolveSuppliers(tx, input.addSuppliers, false);
        const existing = new Set(
          (
            await tx
              .select({ s: esgResponses.supplierId })
              .from(esgResponses)
              .where(eq(esgResponses.campaignId, c.id))
          ).map((r) => r.s),
        );
        const fresh = targets.filter((target) => !existing.has(target.id));
        if (fresh.length) {
          const added = (await tx
            .insert(esgResponses)
            .values(fresh.map((s) => ({ campaignId: c.id, supplierId: s.id })))
            .returning()) as ResponseRow[];
          if (c.status === 'open') for (const r of added) await this.mailInvite(tx, next, r);
          changes.push(t`협력사 ${fresh.length}곳 추가`);
        }
      }
      const [left] = await tx
        .select({ n: count() })
        .from(esgResponses)
        .where(eq(esgResponses.campaignId, c.id));
      if (!left?.n) throw new DomainError('VALIDATION', t`대상 협력사가 한 곳 이상 있어야 합니다.`);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.campaign.update',
        entityType: 'esg_campaign',
        entityId: c.id,
        summary: t`ESG 자가진단 ${c.code} 수정${changes.length ? `: ${changes.join(', ')}` : ''}`,
      });
      return this.getCampaign({ campaignId: c.id }, actor, tx);
    });
  }

  async launchCampaign(input: { campaignId: string; dueDate?: string }, actor: Actor) {
    requirePermission(actor, 'risk:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lockCampaign(tx, input.campaignId);
      if (c.status !== 'draft') throw invalidState(t`${ESG_CAMPAIGN_STATUS_LABELS[c.status]} 상태입니다.`);
      const due = input.dueDate ?? c.dueDate ?? addDays(today(), ESG_DEFAULT_DAYS);
      if (due < today()) throw new DomainError('VALIDATION', t`응답 기한이 지났습니다.`);
      const rows = await tx.select().from(esgResponses).where(eq(esgResponses.campaignId, c.id));
      const noPortal = await this.suppliersWithoutPortal(
        tx,
        rows.map((r) => r.supplierId),
      );
      if (rows.length && noPortal.size === rows.length)
        throw new DomainError(
          'VALIDATION',
          t`대상 협력사 모두 활성 포털 계정이 없어 응답할 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.`,
        );
      const [next] = (await tx
        .update(esgCampaigns)
        .set({ status: 'open', dueDate: due, launchedAt: new Date() })
        .where(eq(esgCampaigns.id, c.id))
        .returning()) as [CampaignRow];
      for (const r of rows) await this.mailInvite(tx, next, r);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.campaign.launch',
        entityType: 'esg_campaign',
        entityId: c.id,
        summary: t`ESG 자가진단 ${c.code} 발송: 협력사 ${rows.length}곳, 기한 ${due}`,
      });
      return this.getCampaign({ campaignId: c.id }, actor, tx);
    });
  }

  /** Ends the campaign: unanswered responses expire (and count against compliance risk). */
  async closeCampaign(input: { campaignId: string }, actor: Actor) {
    requirePermission(actor, 'risk:write');
    const result = await this.db.transaction(async (tx) => {
      const c = await this.lockCampaign(tx, input.campaignId);
      if (c.status !== 'open') throw invalidState(t`${ESG_CAMPAIGN_STATUS_LABELS[c.status]} 상태입니다.`);
      const expired = (await tx
        .update(esgResponses)
        .set({ status: 'expired' })
        .where(and(eq(esgResponses.campaignId, c.id), inArray(esgResponses.status, ANSWERING)))
        .returning()) as ResponseRow[];
      await tx
        .update(esgCampaigns)
        .set({ status: 'closed', closedAt: new Date() })
        .where(eq(esgCampaigns.id, c.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.campaign.close',
        entityType: 'esg_campaign',
        entityId: c.id,
        summary: t`ESG 자가진단 ${c.code} 마감 (미응답 ${expired.length}곳)`,
      });
      await this.risk.refresh(
        expired.map((r) => r.supplierId),
        tx,
      );
      return this.getCampaign({ campaignId: c.id }, actor, tx);
    });
    return result;
  }

  async cancelCampaign(input: { campaignId: string; reason: string }, actor: Actor) {
    requirePermission(actor, 'risk:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lockCampaign(tx, input.campaignId);
      if (c.status !== 'draft' && c.status !== 'open')
        throw invalidState(t`${ESG_CAMPAIGN_STATUS_LABELS[c.status]} 상태입니다.`);
      const [accepted] = await tx
        .select({ n: count() })
        .from(esgResponses)
        .where(and(eq(esgResponses.campaignId, c.id), eq(esgResponses.status, 'accepted')));
      if (accepted?.n) throw invalidState(t`확정된 응답이 있어 취소할 수 없습니다. 마감하세요.`);
      await tx
        .update(esgCampaigns)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: input.reason })
        .where(eq(esgCampaigns.id, c.id));
      if (c.status === 'open') {
        const rows = await tx.select().from(esgResponses).where(eq(esgResponses.campaignId, c.id));
        for (const r of rows) {
          await this.mailSupplier(
            tx,
            r,
            () => t`[ESG 자가진단 취소] ${c.name}`,
            () =>
              t`${this.opts.companyName}의 ${c.code} ${c.name} 요청이 취소되었습니다. 응답하지 않으셔도 됩니다.\n사유: ${input.reason}`,
          );
        }
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.campaign.cancel',
        entityType: 'esg_campaign',
        entityId: c.id,
        summary: t`ESG 자가진단 ${c.code} 취소: ${input.reason}`,
      });
      return this.getCampaign({ campaignId: c.id }, actor, tx);
    });
  }

  // ================================================================ responses

  async getResponse(responseId: string, actor: Actor, db: DbOrTx = this.db) {
    requirePermission(actor, 'risk:read');
    const r = await this.responseRow(db, responseId);
    const d = await this.responseDetail(db, r);
    return {
      ...d,
      can: {
        review: actor.permissions.has('risk:manage') && r.status === 'submitted',
      },
    };
  }

  async reviewResponse(input: EsgResponseReviewInput, actor: Actor) {
    requirePermission(actor, 'risk:manage');
    return this.db.transaction(async (tx) => {
      const r = await this.lockResponse(tx, input.responseId);
      if (r.status !== 'submitted')
        throw invalidState(t`${ESG_RESPONSE_STATUS_LABELS[r.status]} 상태에서는 검토할 수 없습니다.`);
      const c = await this.campaignRow(tx, r.campaignId);
      if (c.status === 'cancelled') throw invalidState(t`취소된 캠페인입니다.`);
      const now = new Date();
      const supplier = await this.supplierById(tx, r.supplierId);
      if (input.decision === 'accepted') {
        await tx
          .update(esgResponses)
          .set({
            status: 'accepted',
            reviewedAt: now,
            reviewedBy: actor.userId,
            reviewComment: input.comment ?? null,
          })
          .where(eq(esgResponses.id, r.id));
        await this.mailSupplier(
          tx,
          r,
          () => t`[ESG 자가진단 확정] ${c.name}`,
          () =>
            t`${c.code} ${c.name} 응답이 확정되었습니다. 점수 ${r.score}점 (${r.rating}등급).${
              input.comment ? t`\n\n의견: ${input.comment}` : ''
            }\n${this.link(r.id)}`,
        );
      } else {
        if (c.status !== 'open') throw invalidState(t`마감된 캠페인은 보완 요청할 수 없습니다. 확정하세요.`);
        await tx
          .update(esgResponses)
          .set({
            status: 'returned',
            round: r.round + 1,
            reviewedAt: now,
            reviewedBy: actor.userId,
            reviewComment: input.comment ?? null,
            reminderStage: null,
          })
          .where(eq(esgResponses.id, r.id));
        await this.mailSupplier(
          tx,
          r,
          () => t`[ESG 자가진단 보완 요청] ${c.name}`,
          () =>
            t`${c.code} ${c.name} 응답에 보완이 필요합니다.\n\n${input.comment}\n\n포털에서 고쳐 다시 제출해 주세요${
              c.dueDate ? t` (기한 ${koDate(c.dueDate)})` : ''
            }.\n${this.link(r.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: `esg.response.${input.decision === 'accepted' ? 'accept' : 'return'}`,
        entityType: 'esg_response',
        entityId: r.id,
        summary:
          input.decision === 'accepted'
            ? t`ESG 응답 ${c.code} ${supplier.name} 확정 (${r.score}점 ${r.rating})`
            : t`ESG 응답 ${c.code} ${supplier.name} 보완 요청`,
      });
      await this.risk.refresh([r.supplierId], tx);
      return {
        ...(await this.getResponse(r.id, actor, tx)),
        risk: await this.risk.scoreOf(tx, r.supplierId),
      };
    });
  }

  async responseFile(responseId: string, fileId: string, actor: Actor) {
    requirePermission(actor, 'risk:read');
    return this.fileRow(this.db, responseId, fileId);
  }

  /** Conflict-minerals roll-up from the latest accepted (else submitted) declaration of each supplier. */
  async mineralsReport(input: { metal?: Mineral | Mineral[]; issuesOnly?: boolean }, actor: Actor) {
    requirePermission(actor, 'risk:read');
    const wanted: Mineral[] = [input.metal ?? []].flat();
    const pick = (x: Mineral) => !wanted.length || wanted.includes(x);
    const rows = await this.db
      .select({
        responseId: esgResponses.id,
        status: esgResponses.status,
        minerals: esgResponses.minerals,
        at: sql<Date>`coalesce(${esgResponses.reviewedAt}, ${esgResponses.submittedAt})`,
        supplier: { id: suppliers.id, code: suppliers.code, name: suppliers.name },
        campaign: esgCampaigns.code,
      })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .innerJoin(esgQuestionnaires, eq(esgQuestionnaires.id, esgCampaigns.questionnaireId))
      .innerJoin(suppliers, eq(suppliers.id, esgResponses.supplierId))
      .where(
        and(
          eq(esgQuestionnaires.includeMinerals, true),
          ne(esgCampaigns.status, 'cancelled'),
          inArray(esgResponses.status, [
            'submitted',
            'accepted',
            'requested',
            'draft',
            'returned',
            'expired',
          ]),
        ),
      );
    const bySupplier = new Map<string, (typeof rows)[number]>();
    const rank = (s: EsgResponseStatus) => (s === 'accepted' ? 2 : s === 'submitted' ? 1 : 0);
    for (const r of rows) {
      const cur = bySupplier.get(r.supplier.id);
      if (
        !cur ||
        rank(r.status) > rank(cur.status) ||
        (rank(r.status) === rank(cur.status) && r.at && cur.at && new Date(r.at) > new Date(cur.at))
      )
        bySupplier.set(r.supplier.id, r);
    }
    const smelters = new Map<
      string,
      {
        metal: Mineral;
        name: string;
        smelterId: string | null;
        country: string | null;
        status: string;
        suppliers: Set<string>;
      }
    >();
    const supplierRows = [...bySupplier.values()].map((r) => {
      const m = r.status === 'accepted' || r.status === 'submitted' ? r.minerals : null;
      const list = (m?.smelters ?? []).filter((s) => pick(s.metal));
      for (const s of list) {
        const key = `${s.metal}|${(s.smelterId || s.name).toUpperCase()}`;
        const cur = smelters.get(key) ?? {
          metal: s.metal,
          name: s.name,
          smelterId: s.smelterId ?? null,
          country: s.country ?? null,
          status: s.status,
          suppliers: new Set<string>(),
        };
        cur.suppliers.add(r.supplier.name);
        // The least favourable status reported for a smelter wins.
        const order = ['non_conformant', 'unknown', 'active', 'conformant'];
        if (order.indexOf(s.status) < order.indexOf(cur.status)) cur.status = s.status;
        smelters.set(key, cur);
      }
      const metals = (m?.metals ?? []).filter(pick);
      const issues: string[] = [];
      if (!m) issues.push(t`신고 없음`);
      else {
        const bad = list.filter((s) => s.status === 'non_conformant').length;
        const unknown = list.filter((s) => s.status === 'unknown').length;
        if (bad) issues.push(t`미참여·부적합 ${bad}곳`);
        if (unknown) issues.push(t`확인 불가 ${unknown}곳`);
        const missing = metals.filter((x) => T3G.includes(x) && !list.some((s) => s.metal === x));
        if (missing.length)
          issues.push(t`제련소 미신고: ${missing.map((x) => MINERAL_LABELS[x]).join(', ')}`);
        if (m.policy === false) issues.push(t`광물 조달 정책 없음`);
      }
      return {
        supplier: r.supplier,
        campaign: r.campaign,
        responseId: r.responseId,
        status: r.status,
        statusLabel: ESG_RESPONSE_STATUS_LABELS[r.status],
        metals,
        metalLabels: metals.map((x) => MINERAL_LABELS[x]),
        policy: m?.policy ?? null,
        smelters: list.length,
        issues,
      };
    });
    const filtered = wanted.length
      ? supplierRows.filter((s) => s.metals.length || s.issues.includes('신고 없음'))
      : supplierRows;
    const out = (input.issuesOnly ? filtered.filter((s) => s.issues.length) : filtered).sort(
      (a, b) => b.issues.length - a.issues.length || a.supplier.name.localeCompare(b.supplier.name),
    );
    const smelterList = [...smelters.values()]
      .map((s) => ({
        ...s,
        metalLabel: MINERAL_LABELS[s.metal],
        statusLabel: SMELTER_STATUS_LABELS[s.status as keyof typeof SMELTER_STATUS_LABELS],
        suppliers: [...s.suppliers],
      }))
      .filter((s) => !input.issuesOnly || s.status === 'non_conformant' || s.status === 'unknown')
      .sort((a, b) => a.metal.localeCompare(b.metal) || a.name.localeCompare(b.name));
    const statusCount: Record<string, number> = {};
    for (const s of smelters.values()) statusCount[s.status] = (statusCount[s.status] ?? 0) + 1;
    return {
      metal: wanted.length ? wanted : null,
      suppliers: out,
      smelters: smelterList,
      totals: {
        suppliers: supplierRows.length,
        declared: supplierRows.filter((s) => !s.issues.includes('신고 없음')).length,
        withIssues: supplierRows.filter((s) => s.issues.length).length,
        smelters: smelters.size,
        byStatus: statusCount,
      },
    };
  }

  // ================================================================ clock

  /** Hourly: due-date reminders to suppliers and an overdue note to the campaign owner. */
  async tick(day = today()) {
    let reminded = 0;
    const rows = await this.db
      .select({ id: esgResponses.id })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(and(eq(esgCampaigns.status, 'open'), inArray(esgResponses.status, ANSWERING)));
    for (const { id } of rows) {
      await this.db.transaction(async (tx) => {
        const r = await this.lockResponse(tx, id);
        const c = await this.campaignRow(tx, r.campaignId);
        if (!c.dueDate || c.status !== 'open' || !ANSWERING.includes(r.status)) return;
        const left = daysBetween(day, c.dueDate);
        const stage = left < 0 ? 'due:0' : left <= ESG_REMINDER_DAYS ? `due:${ESG_REMINDER_DAYS}` : null;
        if (!stage || r.reminderStage === stage || r.reminderStage === 'due:0') return;
        await tx.update(esgResponses).set({ reminderStage: stage }).where(eq(esgResponses.id, r.id));
        const due = c.dueDate;
        const link = this.link(r.id);
        await this.mailSupplier(
          tx,
          r,
          () =>
            left < 0 ? t`[ESG 자가진단 기한 초과] ${c.name}` : t`[ESG 자가진단 기한 ${left}일 전] ${c.name}`,
          () =>
            left < 0
              ? t`${c.code} ${c.name} 응답 기한(${koDate(due)})이 ${-left}일 지났습니다. 즉시 제출해 주세요.\n${link}`
              : t`${c.code} ${c.name} 응답 기한은 ${koDate(due)}입니다.\n${link}`,
        );
        reminded++;
      });
    }
    return { reminded };
  }

  // ================================================================ supplier (portal)

  async portalList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select({ r: esgResponses, c: esgCampaigns })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(and(eq(esgResponses.supplierId, supplierId), inArray(esgCampaigns.status, ['open', 'closed'])))
      .orderBy(desc(esgCampaigns.launchedAt))
      .limit(100);
    return rows.map(({ r, c }) => ({
      id: r.id,
      campaign: { code: c.code, name: c.name, dueDate: c.dueDate, open: c.status === 'open' },
      status: r.status,
      statusLabel: ESG_PORTAL_STATUS_LABELS[r.status],
      score: r.status === 'accepted' ? r.score : null,
      rating: r.status === 'accepted' ? r.rating : null,
      submittedAt: r.submittedAt?.toISOString() ?? null,
      actionNeeded: c.status === 'open' && ANSWERING.includes(r.status),
    }));
  }

  async portalGet(responseId: string, actor: Actor, db: DbOrTx = this.db) {
    const supplierId = requireSupplier(actor);
    const r = await this.responseRow(db, responseId);
    const c = await this.campaignRow(db, r.campaignId);
    if (r.supplierId !== supplierId || (c.status !== 'open' && c.status !== 'closed'))
      throw notFound(t`ESG 자가진단`, responseId);
    const d = await this.responseDetail(db, r);
    const editable = c.status === 'open' && ANSWERING.includes(r.status);
    return {
      ...d,
      buyerName: this.opts.companyName,
      statusLabel: ESG_PORTAL_STATUS_LABELS[r.status],
      reviewedBy: null,
      // Scores are shown once the buyer has accepted the response.
      score: r.status === 'accepted' ? d.score : null,
      rating: r.status === 'accepted' ? d.rating : null,
      sectionScores: r.status === 'accepted' ? d.sectionScores : null,
      questions: d.questions.map((q) => ({ ...q, earned: r.status === 'accepted' ? q.earned : null })),
      reviewComment: r.status === 'returned' || r.status === 'accepted' ? d.reviewComment : null,
      canEdit: editable,
      missing: editable ? d.missing : [],
    };
  }

  async portalSave(responseId: string, input: PortalEsgSaveInput, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const { r, c } = await this.editable(tx, responseId, supplierId);
      const q = await this.questionnaireById(tx, c.questionnaireId);
      const answers: Record<string, EsgAnswer> = { ...r.answers };
      for (const [key, a] of Object.entries(input.answers)) {
        const question = q.questions.find((x) => x.key === key);
        if (!question) throw new DomainError('VALIDATION', t`설문에 없는 문항입니다: ${key}`);
        try {
          answers[key] = checkAnswer(question, a);
        } catch (e) {
          throw new DomainError('VALIDATION', (e as Error).message);
        }
      }
      let minerals = r.minerals;
      if (input.minerals) {
        if (!q.includeMinerals)
          throw new DomainError('VALIDATION', t`이 설문은 분쟁광물 신고를 받지 않습니다.`);
        const metals = [...new Set(input.minerals.metals)];
        const stray = input.minerals.smelters.filter((s) => !metals.includes(s.metal));
        if (stray.length)
          throw new DomainError(
            'VALIDATION',
            t`사용 광물에 없는 제련소가 있습니다: ${stray.map((s) => `${s.name} (${MINERAL_LABELS[s.metal]})`).join(', ')}`,
          );
        minerals = {
          metals,
          policy: input.minerals.policy ?? null,
          smelters: input.minerals.smelters.map((s) => ({
            metal: s.metal,
            name: s.name,
            smelterId: s.smelterId ? s.smelterId.toUpperCase() : null,
            country: s.country ?? null,
            status: s.status,
          })),
          note: input.minerals.note ?? null,
        };
      }
      await tx
        .update(esgResponses)
        .set({ answers, minerals, status: r.status === 'requested' ? 'draft' : r.status })
        .where(eq(esgResponses.id, r.id));
      return this.portalGet(r.id, actor, tx);
    });
  }

  async portalUpload(
    responseId: string,
    questionKey: string,
    file: { data: Buffer; name: string },
    actor: Actor,
  ) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const { r, c } = await this.editable(tx, responseId, supplierId);
      const q = await this.questionnaireById(tx, c.questionnaireId);
      const question = q.questions.find((x) => x.key === questionKey);
      if (!question) throw new DomainError('VALIDATION', t`설문에 없는 문항입니다: ${questionKey}`);
      if (question.evidence === 'none')
        throw new DomainError('VALIDATION', t`${questionKey} 문항은 증빙을 받지 않습니다.`);
      const stored = await this.store.put(tx, {
        data: file.data,
        name: file.name,
        uploadedBy: actor.userId,
        allowed: ATTACHMENT_TYPES,
      });
      await tx
        .insert(esgResponseFiles)
        .values({ responseId: r.id, questionKey, fileId: stored.id, uploadedBy: actor.userId });
      if (r.status === 'requested')
        await tx.update(esgResponses).set({ status: 'draft' }).where(eq(esgResponses.id, r.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.response.upload',
        entityType: 'esg_response',
        entityId: r.id,
        summary: t`ESG 증빙 업로드 ${c.code} ${questionKey}: ${stored.originalName}`,
      });
      return this.portalGet(r.id, actor, tx);
    });
  }

  async portalRemoveFile(responseId: string, fileId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const { r } = await this.editable(tx, responseId, supplierId);
      const [f] = await tx
        .select()
        .from(esgResponseFiles)
        .where(and(eq(esgResponseFiles.responseId, r.id), eq(esgResponseFiles.fileId, fileId)));
      if (!f) throw notFound(t`ESG 증빙 파일`, fileId);
      await tx.delete(esgResponseFiles).where(eq(esgResponseFiles.id, f.id));
      return this.portalGet(r.id, actor, tx);
    });
  }

  async portalOpen(responseId: string, fileId: string, actor: Actor) {
    await this.portalGet(responseId, actor);
    const f = await this.fileRow(this.db, responseId, fileId);
    return this.store.read(this.db, f.id);
  }

  async portalSubmit(responseId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const { r, c } = await this.editable(tx, responseId, supplierId);
      const q = await this.questionnaireById(tx, c.questionnaireId);
      const fileCounts = await this.fileCounts(tx, r.id);
      const missing = esgMissing(q.questions, r.answers, fileCounts);
      if (q.includeMinerals && !r.minerals)
        missing.push(t`분쟁광물 신고 (사용하지 않으면 "사용 광물 없음"으로 저장)`);
      if (q.includeMinerals && r.minerals) {
        const lacking = r.minerals.metals.filter(
          (m) => T3G.includes(m) && !r.minerals!.smelters.some((s) => s.metal === m),
        );
        if (lacking.length)
          missing.push(
            t`제련소 목록: ${lacking.map((m) => MINERAL_LABELS[m]).join(', ')} (모르면 "확인 불가"로 등록)`,
          );
      }
      if (missing.length)
        throw new DomainError('VALIDATION', t`제출 전에 채워 주세요: ${missing.join(', ')}`);
      const s = scoreEsg(q.questions, r.answers);
      const now = new Date();
      await tx
        .update(esgResponses)
        .set({
          status: 'submitted',
          score: s.score,
          sectionScores: s.sections,
          rating: s.rating,
          submittedAt: now,
          submittedBy: actor.userId,
          reminderStage: null,
        })
        .where(eq(esgResponses.id, r.id));
      const supplier = await this.supplierById(tx, supplierId);
      if (c.ownerId) {
        await this.mailUser(
          tx,
          c.ownerId,
          () => t`[ESG 자가진단 제출] ${supplier.name}`,
          () =>
            t`${supplier.name}이(가) ${c.code} ${c.name}에 응답했습니다 (${r.round}차, 자가 점수 ${s.score}점 ${s.rating}등급). 리스크 화면에서 검토해 확정하세요.`,
          r.id,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'esg.response.submit',
        entityType: 'esg_response',
        entityId: r.id,
        summary: t`ESG 응답 제출 ${c.code} ${supplier.name} ${r.round}차: ${s.score}점 ${s.rating}`,
      });
      return this.portalGet(r.id, actor, tx);
    });
  }

  // ================================================================ internals

  private async responseDetail(db: DbOrTx, r: ResponseRow) {
    const c = await this.campaignRow(db, r.campaignId);
    const q = await this.questionnaireById(db, c.questionnaireId);
    const supplier = await this.supplierById(db, r.supplierId);
    const fileRows = await db
      .select({
        id: files.id,
        name: files.originalName,
        size: files.size,
        questionKey: esgResponseFiles.questionKey,
        createdAt: esgResponseFiles.createdAt,
      })
      .from(esgResponseFiles)
      .innerJoin(files, eq(files.id, esgResponseFiles.fileId))
      .where(eq(esgResponseFiles.responseId, r.id))
      .orderBy(asc(esgResponseFiles.createdAt));
    const counts = new Map<string, number>();
    for (const f of fileRows) counts.set(f.questionKey, (counts.get(f.questionKey) ?? 0) + 1);
    const reviewer = r.reviewedBy ? await this.userName(db, r.reviewedBy) : null;
    const live = ANSWERING.includes(r.status) ? scoreEsg(q.questions, r.answers) : null;
    return {
      id: r.id,
      campaign: {
        id: c.id,
        code: c.code,
        name: c.name,
        status: c.status,
        statusLabel: ESG_CAMPAIGN_STATUS_LABELS[c.status],
        dueDate: c.dueDate,
        message: c.message,
      },
      questionnaire: { code: q.code, version: q.version, name: q.name, includeMinerals: q.includeMinerals },
      supplier: { id: supplier.id, code: supplier.code, name: supplier.name } as Ref,
      status: r.status,
      statusLabel: ESG_RESPONSE_STATUS_LABELS[r.status],
      round: r.round,
      score: r.score,
      rating: r.rating,
      sectionScores: r.sectionScores,
      /** Running score while the supplier is still answering. */
      draftScore: live?.score ?? null,
      sections: Object.entries(ESG_SECTION_LABELS).map(([key, label]) => ({ key, label })),
      ratings: ESG_RATINGS.map((r) => ({ ...r, label: tr(r.label) })),
      questions: q.questions.map((question) => {
        const a = r.answers[question.key];
        return {
          ...question,
          answer: a?.value ?? null,
          comment: a?.comment ?? null,
          earned: answerPoints(question, a),
          files: fileRows
            .filter((f) => f.questionKey === question.key)
            .map((f) => ({ id: f.id, name: f.name, size: f.size, createdAt: f.createdAt.toISOString() })),
        };
      }),
      minerals: r.minerals
        ? {
            ...r.minerals,
            metalLabels: r.minerals.metals.map((m) => MINERAL_LABELS[m]),
            smelters: r.minerals.smelters.map((s) => ({
              ...s,
              metalLabel: MINERAL_LABELS[s.metal],
              statusLabel: SMELTER_STATUS_LABELS[s.status],
            })),
          }
        : null,
      missing: esgMissing(q.questions, r.answers, counts),
      submittedAt: r.submittedAt?.toISOString() ?? null,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      reviewedBy: reviewer,
      reviewComment: r.reviewComment,
    };
  }

  private async campaignSummaries(db: DbOrTx, rows: CampaignRow[]): Promise<CampaignSummary[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const qs = await db
      .select()
      .from(esgQuestionnaires)
      .where(
        inArray(
          esgQuestionnaires.id,
          rows.map((r) => r.questionnaireId),
        ),
      );
    const stats = await db
      .select({
        campaignId: esgResponses.campaignId,
        status: esgResponses.status,
        n: count(),
        avg: sql<
          string | null
        >`avg(${esgResponses.score}) filter (where ${esgResponses.status} = 'accepted')`,
      })
      .from(esgResponses)
      .where(inArray(esgResponses.campaignId, ids))
      .groupBy(esgResponses.campaignId, esgResponses.status);
    const owners = await this.userNames(
      db,
      rows.map((r) => r.ownerId),
    );
    return rows.map((c) => {
      const q = qs.find((x) => x.id === c.questionnaireId)!;
      const mine = stats.filter((s) => s.campaignId === c.id);
      const n = (st: EsgResponseStatus[]) =>
        mine.filter((s) => st.includes(s.status)).reduce((a, s) => a + s.n, 0);
      const avg = mine.find((s) => s.status === 'accepted')?.avg;
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        status: c.status,
        statusLabel: ESG_CAMPAIGN_STATUS_LABELS[c.status],
        questionnaire: {
          id: q.id,
          code: q.code,
          version: q.version,
          name: q.name,
          includeMinerals: q.includeMinerals,
        },
        dueDate: c.dueDate,
        owner: c.ownerId ? (owners.get(c.ownerId) ?? null) : null,
        launchedAt: c.launchedAt?.toISOString() ?? null,
        progress: {
          total: n(['requested', 'draft', 'submitted', 'returned', 'accepted', 'expired']),
          submitted: n(['submitted']),
          accepted: n(['accepted']),
          returned: n(['returned']),
          open: n(['requested', 'draft']),
          expired: n(['expired']),
        },
        averageScore: avg ? Math.round(Number(avg) * 10) / 10 : null,
        createdAt: c.createdAt.toISOString(),
      };
    });
  }

  private async editable(tx: DbOrTx, responseId: string, supplierId: string) {
    const r = await this.lockResponse(tx, responseId);
    if (r.supplierId !== supplierId) throw notFound(t`ESG 자가진단`, responseId);
    const c = await this.campaignRow(tx, r.campaignId);
    if (c.status === 'draft' || c.status === 'cancelled') throw notFound(t`ESG 자가진단`, responseId);
    if (c.status !== 'open') throw invalidState(t`마감된 자가진단입니다.`);
    if (!ANSWERING.includes(r.status))
      throw invalidState(t`${ESG_PORTAL_STATUS_LABELS[r.status]} 상태에서는 고칠 수 없습니다.`);
    return { r, c };
  }

  private async fileCounts(db: DbOrTx, responseId: string) {
    const rows = await db
      .select({ key: esgResponseFiles.questionKey, n: count() })
      .from(esgResponseFiles)
      .where(eq(esgResponseFiles.responseId, responseId))
      .groupBy(esgResponseFiles.questionKey);
    return new Map(rows.map((r) => [r.key, r.n]));
  }

  private async fileRow(db: DbOrTx, responseId: string, fileId: string) {
    const [row] = await db
      .select({ f: files })
      .from(esgResponseFiles)
      .innerJoin(files, eq(files.id, esgResponseFiles.fileId))
      .where(and(eq(esgResponseFiles.responseId, responseId), eq(esgResponseFiles.fileId, fileId)));
    if (!row) throw notFound(t`ESG 증빙 파일`, fileId);
    return row.f;
  }

  private async resolveSuppliers(db: DbOrTx, refs: string[], allApproved: boolean) {
    const out = new Map<string, Ref>();
    if (allApproved) {
      const rows = await db
        .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
        .from(suppliers)
        .where(eq(suppliers.status, 'approved'));
      for (const r of rows) out.set(r.id, r);
    }
    for (const ref of refs) {
      const s = await this.risk.supplierRow(db, ref);
      if (s.status === 'blocked' || s.status === 'prospect')
        throw new DomainError('VALIDATION', t`${s.name}은(는) 거래 가능한 협력사가 아닙니다.`);
      out.set(s.id, { id: s.id, code: s.code, name: s.name });
    }
    return [...out.values()];
  }

  private async questionnaireRow(db: DbOrTx, code: string, version?: number) {
    const [q] = await db
      .select()
      .from(esgQuestionnaires)
      .where(
        and(
          eq(esgQuestionnaires.code, code.toUpperCase()),
          version ? eq(esgQuestionnaires.version, version) : undefined,
        ),
      )
      .orderBy(desc(esgQuestionnaires.version))
      .limit(1);
    if (!q) throw notFound(t`ESG 설문지`, version ? `${code} v${version}` : code);
    return q;
  }

  private async questionnaireById(db: DbOrTx, id: string) {
    const [q] = await db.select().from(esgQuestionnaires).where(eq(esgQuestionnaires.id, id));
    if (!q) throw notFound(t`ESG 설문지`, id);
    return q;
  }

  private async campaignRow(db: DbOrTx, id: string) {
    const [c] = await db.select().from(esgCampaigns).where(eq(esgCampaigns.id, id));
    if (!c) throw notFound(t`ESG 캠페인`, id);
    return c;
  }

  private async lockCampaign(db: DbOrTx, id: string) {
    const [c] = await db.select().from(esgCampaigns).where(eq(esgCampaigns.id, id)).for('update');
    if (!c) throw notFound(t`ESG 캠페인`, id);
    return c;
  }

  private async responseRow(db: DbOrTx, id: string) {
    const [r] = await db.select().from(esgResponses).where(eq(esgResponses.id, id));
    if (!r) throw notFound(t`ESG 응답`, id);
    return r;
  }

  private async lockResponse(db: DbOrTx, id: string) {
    const [r] = await db.select().from(esgResponses).where(eq(esgResponses.id, id)).for('update');
    if (!r) throw notFound(t`ESG 응답`, id);
    return r;
  }

  private async supplierById(db: DbOrTx, id: string) {
    const [s] = await db.select().from(suppliers).where(eq(suppliers.id, id));
    if (!s) throw notFound(t`협력사`, id);
    return s;
  }

  private async userName(db: DbOrTx, id: string) {
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, id));
    return u?.name ?? null;
  }

  private async userNames(db: DbOrTx, ids: Array<string | null>) {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    if (!uniq.length) return new Map<string, string>();
    const rows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, uniq));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async suppliersWithoutPortal(db: DbOrTx, supplierIds: string[]) {
    const uniq = [...new Set(supplierIds)];
    if (!uniq.length) return new Set<string>();
    const rows = await db
      .selectDistinct({ s: users.supplierId })
      .from(users)
      .where(
        and(inArray(users.supplierId, uniq), eq(users.status, 'active'), ne(users.userType, 'internal')),
      );
    const has = new Set(rows.map((r) => r.s));
    return new Set(uniq.filter((id) => !has.has(id)));
  }

  private link(responseId: string) {
    return `${this.opts.portalUrl}/portal/?esg=${responseId}`;
  }

  private async mailInvite(tx: DbOrTx, c: CampaignRow, r: ResponseRow) {
    const q = await this.questionnaireById(tx, c.questionnaireId);
    await this.mailSupplier(
      tx,
      r,
      () => t`[ESG 자가진단 요청] ${c.name}`,
      () =>
        t`${this.opts.companyName}에서 협력사 ESG 자가진단(${c.code})을 요청합니다.\n\n설문: ${q.name} (${q.questions.length}문항${
          q.includeMinerals ? t`, 분쟁광물 제련소 신고 포함` : ''
        })\n응답 기한: ${c.dueDate ? koDate(c.dueDate) : '-'}${c.message ? `\n\n${c.message}` : ''}\n\n포털에서 응답하고 증빙을 올린 뒤 제출해 주세요.\n${this.link(r.id)}`,
    );
  }

  private async mailSupplier(tx: DbOrTx, r: ResponseRow, subject: MailText, body: MailText) {
    const rows = await tx
      .select({ email: users.email })
      .from(users)
      .where(
        and(eq(users.supplierId, r.supplierId), eq(users.status, 'active'), ne(users.userType, 'internal')),
      );
    for (const { email } of rows) {
      await queueMail(tx, { to: email, subject, body, relatedType: 'esg_response', relatedId: r.id });
    }
  }

  private async mailUser(tx: DbOrTx, userId: string, subject: MailText, body: MailText, relatedId: string) {
    const [u] = await tx
      .select({ email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    if (u?.status !== 'active') return;
    await queueMail(tx, { to: u.email, subject, body, relatedType: 'esg_response', relatedId });
  }
}

/** "등록" as a past action ("registered"), not the button. */
const registered = () => tx('done')`등록`;

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}

function questionnaireSummary(q: QRow) {
  const points = q.questions.reduce((s, x) => s + x.points, 0);
  return {
    id: q.id,
    code: q.code,
    version: q.version,
    name: q.name,
    description: q.description,
    includeMinerals: q.includeMinerals,
    active: q.active,
    questionCount: q.questions.length,
    totalPoints: points,
    bySection: Object.fromEntries(
      Object.keys(ESG_SECTION_LABELS).map((s) => [s, q.questions.filter((x) => x.section === s).length]),
    ),
    updatedAt: q.updatedAt.toISOString(),
  };
}

function mineralBrief(m: MineralDeclaration) {
  return {
    metals: m.metals.length,
    smelters: m.smelters.length,
    issues: m.smelters.filter((s) => s.status === 'non_conformant' || s.status === 'unknown').length,
  };
}
