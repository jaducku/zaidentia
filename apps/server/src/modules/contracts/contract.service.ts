import {
  type ContractClauseContent,
  type ContractVersionContent,
  contractClauses,
  contractComments,
  contractSignatures,
  contracts,
  contractTemplates,
  contractVersions,
  type Db,
  type DbOrTx,
  suppliers,
  users,
} from '@zaidentia/db';
import {
  type ClauseEditOp,
  type ClauseListInput,
  type ClauseSaveInput,
  CONTRACT_CLAUSE_CATEGORY_LABELS,
  CONTRACT_KIND_LABELS,
  CONTRACT_PORTAL_STATUS_LABELS,
  CONTRACT_RELATION_LABELS,
  CONTRACT_REMINDER_DAYS,
  CONTRACT_STATUS_LABELS,
  type ContractClauseCategory,
  type ContractCreateInput,
  type ContractKind,
  type ContractListInput,
  type ContractStatus,
  type ContractUpdateInput,
  type Page,
  type PortalContractChangeInput,
  type PortalContractSignInput,
  type TemplateListInput,
  type TemplateSaveInput,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, lte, ne, or, type SQL } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import type { ApprovalRequestRow, ApprovalService } from '../approvals/approval.service.js';
import { escapeLike } from '../masterdata/suppliers.service.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';
import {
  type ContractDiff,
  contentHash,
  diffContents,
  koDate,
  placeholderValues,
  renderClauses,
  unresolved,
} from './render.js';

export const CONTRACT_APPROVAL = 'contract';

type ContractRow = typeof contracts.$inferSelect;
type ClauseRow = typeof contractClauses.$inferSelect;
type TemplateRow = typeof contractTemplates.$inferSelect;
type WorkingClause = Omit<ContractClauseContent, 'text'>;

/** Statuses in which the buyer may still change the text. */
const EDITABLE: ContractStatus[] = ['draft', 'changes_requested'];
/** A contract under negotiation (blocks a second renewal/amendment of the same contract). */
const OPEN: ContractStatus[] = ['draft', 'approving', 'signing', 'changes_requested'];

export interface ClauseView {
  id: string;
  code: string;
  title: string;
  category: string;
  categoryLabel: string;
  body: string;
  mandatory: boolean;
  active: boolean;
  revision: number;
  usedBy: string[];
  updatedAt: string;
}

export interface TemplateView {
  id: string;
  code: string;
  name: string;
  kind: ContractKind;
  kindLabel: string;
  description: string | null;
  defaultTermMonths: number | null;
  defaultAutoRenew: boolean;
  variables: Record<string, string>;
  active: boolean;
  clauses: Array<{
    no: number;
    id: string;
    code: string;
    title: string;
    category: string;
    mandatory: boolean;
    active: boolean;
    body: string;
  }>;
}

export interface ContractSummary {
  id: string;
  code: string;
  title: string;
  kind: ContractKind;
  kindLabel: string;
  status: ContractStatus;
  statusLabel: string;
  relation: 'new' | 'renewal' | 'amendment';
  relationLabel: string;
  supplier: { id: string; code: string; name: string };
  startDate: string;
  endDate: string | null;
  autoRenew: boolean;
  amount: number | null;
  currency: string;
  currentVersion: number;
  /** Days until the end date (negative once past); null when open-ended. */
  daysToEnd: number | null;
  owner: string | null;
  updatedAt: string;
}

export interface ContractClauseView extends ContractClauseContent {
  no: number;
  /** Differs from the library wording (or is not from the library). */
  deviates: boolean;
}

export interface ContractDetail extends ContractSummary {
  template: { id: string; code: string; name: string } | null;
  renewalMonths: number | null;
  noticeDays: number;
  /** Last day to give notice against an automatic renewal. */
  noticeDeadline: string | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  variables: Record<string, string>;
  renewalCount: number;
  version: {
    no: number;
    note: string | null;
    createdAt: string;
    createdBy: string | null;
    sha256: string;
    clauses: ContractClauseView[];
  };
  /** Placeholders without a value in the current version (must be empty to submit). */
  missing: string[];
  versions: Array<{
    no: number;
    note: string | null;
    createdAt: string;
    createdBy: string | null;
    sha256: string;
    sent: boolean;
    signed: boolean;
  }>;
  approvedVersion: number | null;
  signedVersion: number | null;
  sentAt: string | null;
  signedAt: string | null;
  signatures: Array<{
    party: 'buyer' | 'supplier';
    partyLabel: string;
    method: 'approval' | 'portal';
    signerName: string;
    signerTitle: string | null;
    versionNo: number;
    sha256: string;
    signedAt: string;
  }>;
  comments: Array<{
    id: string;
    party: 'buyer' | 'supplier';
    author: string | null;
    versionNo: number;
    clauseKey: string | null;
    clauseTitle: string | null;
    body: string;
    createdAt: string;
  }>;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  previous: { id: string; code: string; title: string; statusLabel: string } | null;
  successors: Array<{ id: string; code: string; relationLabel: string; statusLabel: string }>;
  terminationDate: string | null;
  terminationReason: string | null;
  cancelReason: string | null;
  can: {
    edit: boolean;
    submit: boolean;
    cancel: boolean;
    terminate: boolean;
    renew: boolean;
    amend: boolean;
    comment: boolean;
  };
}

/**
 * Contracts (ADR-0012): clause library and templates, versioned negotiation, approval through the
 * approval engine, click-to-sign on the supplier portal, and renewal/expiry on the clock.
 */
export class ContractService {
  constructor(
    private readonly db: Db,
    private readonly approvals: ApprovalService,
    private readonly opts: { portalUrl: string; companyName: string },
  ) {
    approvals.register(CONTRACT_APPROVAL, {
      onApproved: (tx, req, actor) => this.onApproved(tx, req, actor),
      onClosed: (tx, req, outcome, actor) => this.onApprovalClosed(tx, req, outcome, actor),
    });
  }

  // ================================================================ clause library

  async listClauses(input: ClauseListInput, actor: Actor): Promise<Page<ClauseView>> {
    requirePermission(actor, 'contract:read');
    const filters: SQL[] = [];
    if (!input.includeInactive) filters.push(eq(contractClauses.active, true));
    const categories = [input.category ?? []].flat();
    if (categories.length) filters.push(inArray(contractClauses.category, categories));
    const q = input.query?.trim();
    if (q) {
      const like = `%${escapeLike(q)}%`;
      filters.push(
        or(
          ilike(contractClauses.code, like),
          ilike(contractClauses.title, like),
          ilike(contractClauses.body, like),
        )!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, [total], templates] = await Promise.all([
      this.db
        .select()
        .from(contractClauses)
        .where(where)
        .orderBy(asc(contractClauses.code), asc(contractClauses.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ n: count() }).from(contractClauses).where(where),
      this.db
        .select({ code: contractTemplates.code, clauseIds: contractTemplates.clauseIds })
        .from(contractTemplates),
    ]);
    return {
      items: rows.map((r) => clauseView(r, templates)),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async saveClause(input: ClauseSaveInput, actor: Actor): Promise<ClauseView> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      let row: ClauseRow;
      if (input.clauseId) {
        const [cur] = await tx
          .select()
          .from(contractClauses)
          .where(eq(contractClauses.id, input.clauseId))
          .for('update');
        if (!cur) throw notFound(t`조항`, input.clauseId);
        if (input.code && input.code !== cur.code) {
          throw new DomainError('VALIDATION', t`조항 코드는 바꿀 수 없습니다.`);
        }
        const textChanged =
          (input.title !== undefined && input.title !== cur.title) ||
          (input.body !== undefined && input.body !== cur.body);
        [row] = (await tx
          .update(contractClauses)
          .set({
            title: input.title,
            category: input.category,
            body: input.body,
            mandatory: input.mandatory,
            active: input.active,
            revision: textChanged ? cur.revision + 1 : cur.revision,
            updatedBy: actor.userId,
            updatedAt: new Date(),
          })
          .where(eq(contractClauses.id, cur.id))
          .returning()) as [ClauseRow];
      } else {
        if (!input.code || !input.title || !input.body) {
          throw new DomainError('VALIDATION', t`새 조항에는 code, title, body가 필요합니다.`);
        }
        const [dup] = await tx
          .select({ id: contractClauses.id })
          .from(contractClauses)
          .where(eq(contractClauses.code, input.code));
        if (dup) throw new DomainError('CONFLICT', t`이미 있는 조항 코드입니다: ${input.code}`);
        [row] = (await tx
          .insert(contractClauses)
          .values({
            code: input.code,
            title: input.title,
            category: input.category ?? 'other',
            body: input.body,
            mandatory: input.mandatory ?? false,
            active: input.active ?? true,
            updatedBy: actor.userId,
          })
          .returning()) as [ClauseRow];
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: input.clauseId ? 'contract.clause_update' : 'contract.clause_create',
        entityType: 'contract_clause',
        entityId: row.id,
        summary: input.clauseId
          ? t`계약 조항 수정 ${row.code} ${row.title} (rev ${row.revision})`
          : t`계약 조항 등록 ${row.code} ${row.title} (rev ${row.revision})`,
      });
      const templates = await tx
        .select({ code: contractTemplates.code, clauseIds: contractTemplates.clauseIds })
        .from(contractTemplates);
      return clauseView(row, templates);
    });
  }

  async listTemplates(input: TemplateListInput, actor: Actor) {
    requirePermission(actor, 'contract:read');
    const filters: SQL[] = [];
    if (!input.includeInactive) filters.push(eq(contractTemplates.active, true));
    const q = input.query?.trim();
    if (q) {
      const like = `%${escapeLike(q)}%`;
      filters.push(or(ilike(contractTemplates.code, like), ilike(contractTemplates.name, like))!);
    }
    const rows = await this.db
      .select()
      .from(contractTemplates)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(asc(contractTemplates.code));
    return Promise.all(rows.map((tpl) => this.templateView(this.db, tpl)));
  }

  async getTemplate(ref: { templateId?: string; code?: string }, actor: Actor, db: DbOrTx = this.db) {
    requirePermission(actor, 'contract:read');
    return this.templateView(db, await this.templateRow(db, ref));
  }

  async saveTemplate(input: TemplateSaveInput, actor: Actor): Promise<TemplateView> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      let clauseIds: string[] | undefined;
      if (input.clauseCodes) {
        const rows = await tx
          .select()
          .from(contractClauses)
          .where(inArray(contractClauses.code, input.clauseCodes));
        const missing = input.clauseCodes.filter((c) => !rows.some((r) => r.code === c));
        if (missing.length) throw notFound(t`조항`, missing.join(', '));
        const inactive = rows.filter((r) => !r.active);
        if (inactive.length) {
          throw new DomainError(
            'VALIDATION',
            t`사용 중지된 조항입니다: ${inactive.map((r) => r.code).join(', ')}`,
          );
        }
        if (new Set(input.clauseCodes).size !== input.clauseCodes.length) {
          throw new DomainError('VALIDATION', t`같은 조항이 두 번 들어 있습니다.`);
        }
        clauseIds = input.clauseCodes.map((c) => rows.find((r) => r.code === c)!.id);
      }
      let row: TemplateRow;
      if (input.templateId) {
        const cur = await this.templateRow(tx, { templateId: input.templateId });
        if (input.code && input.code !== cur.code) {
          throw new DomainError('VALIDATION', t`템플릿 코드는 바꿀 수 없습니다.`);
        }
        [row] = (await tx
          .update(contractTemplates)
          .set({
            name: input.name,
            kind: input.kind,
            description: input.description,
            clauseIds,
            defaultTermMonths: input.defaultTermMonths,
            defaultAutoRenew: input.defaultAutoRenew,
            active: input.active,
            updatedBy: actor.userId,
            updatedAt: new Date(),
          })
          .where(eq(contractTemplates.id, cur.id))
          .returning()) as [TemplateRow];
      } else {
        if (!input.code || !input.name || !input.kind || !clauseIds) {
          throw new DomainError('VALIDATION', t`새 템플릿에는 code, name, kind, clauseCodes가 필요합니다.`);
        }
        const [dup] = await tx
          .select({ id: contractTemplates.id })
          .from(contractTemplates)
          .where(eq(contractTemplates.code, input.code));
        if (dup) throw new DomainError('CONFLICT', t`이미 있는 템플릿 코드입니다: ${input.code}`);
        [row] = (await tx
          .insert(contractTemplates)
          .values({
            code: input.code,
            name: input.name,
            kind: input.kind,
            description: input.description,
            clauseIds,
            defaultTermMonths: input.defaultTermMonths ?? null,
            defaultAutoRenew: input.defaultAutoRenew ?? false,
            active: input.active ?? true,
            updatedBy: actor.userId,
          })
          .returning()) as [TemplateRow];
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: input.templateId ? 'contract.template_update' : 'contract.template_create',
        entityType: 'contract_template',
        entityId: row.id,
        summary: input.templateId
          ? t`계약 템플릿 수정 ${row.code} ${row.name} (조항 ${row.clauseIds.length}개)`
          : t`계약 템플릿 등록 ${row.code} ${row.name} (조항 ${row.clauseIds.length}개)`,
      });
      return this.templateView(tx, row);
    });
  }

  // ================================================================ contracts (buyer)

  async create(input: ContractCreateInput, actor: Actor): Promise<ContractDetail> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      const supplier = await this.supplierRow(tx, input.supplierId, input.supplierCode);
      if (!['approved', 'pending'].includes(supplier.status)) {
        throw new DomainError(
          'VALIDATION',
          t`등록 심사중이거나 승인된 협력사와만 계약할 수 있습니다 (현재: ${supplier.status}).`,
        );
      }
      let template: TemplateRow | null = null;
      let working: WorkingClause[];
      if (input.templateId || input.templateCode) {
        template = await this.templateRow(tx, { templateId: input.templateId, code: input.templateCode });
        if (!template.active) throw invalidState(t`사용 중지된 템플릿입니다: ${template.code}`);
        const rows = await this.clausesByIds(tx, template.clauseIds);
        working = template.clauseIds.map((id, i) => fromLibrary(rows.get(id)!, `c${i + 1}`));
      } else {
        const rows = await this.clausesByCodes(tx, input.clauseCodes ?? []);
        working = rows.map((r, i) => fromLibrary(r, `c${i + 1}`, false));
      }
      const kind = input.kind ?? template!.kind;
      const termMonths = template?.defaultTermMonths ?? null;
      const endDate =
        input.endDate !== undefined
          ? input.endDate
          : termMonths
            ? addDays(addMonths(input.startDate, termMonths), -1)
            : null;
      const autoRenew = input.autoRenew ?? template?.defaultAutoRenew ?? false;
      const renewalMonths = input.renewalMonths ?? (autoRenew ? (termMonths ?? 12) : null);
      checkPeriod(input.startDate, endDate, autoRenew, renewalMonths);
      const code = await nextNumber(tx, 'contract', {
        prefix: 'CTR',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const [c] = await tx
        .insert(contracts)
        .values({
          code,
          title: input.title ?? `${template?.name ?? CONTRACT_KIND_LABELS[kind]} - ${supplier.name}`,
          kind,
          supplierId: supplier.id,
          templateId: template?.id ?? null,
          ownerId: actor.userId,
          startDate: input.startDate,
          endDate,
          autoRenew,
          renewalMonths,
          noticeDays: input.noticeDays,
          amount: input.amount ?? null,
          currency: input.currency.toUpperCase(),
          paymentTerms: input.paymentTerms ?? null,
          deliveryTerms: input.deliveryTerms ?? null,
          variables: { ...(template?.variables ?? {}), ...input.variables },
          currentVersion: 0,
        })
        .returning();
      await this.writeVersion(tx, c!, working, t`최초 작성`, actor);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.create',
        entityType: 'contract',
        entityId: c!.id,
        summary: t`계약 작성 ${code}: ${c!.title} (${supplier.name}, 조항 ${working.length}개)`,
        data: { templateId: template?.id ?? null },
      });
      return this.detail(c!.id, actor, tx);
    });
  }

  async update(input: ContractUpdateInput, actor: Actor): Promise<ContractDetail> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lock(tx, input.contractId);
      if (!EDITABLE.includes(c.status)) {
        throw invalidState(
          c.status === 'approving'
            ? t`결재 중인 계약은 고칠 수 없습니다. 결재를 회수한 뒤 고치세요.`
            : t`${CONTRACT_STATUS_LABELS[c.status]} 상태의 계약은 고칠 수 없습니다.`,
        );
      }
      const set: Partial<typeof contracts.$inferInsert> = {};
      for (const k of [
        'title',
        'startDate',
        'endDate',
        'autoRenew',
        'renewalMonths',
        'noticeDays',
        'amount',
        'paymentTerms',
        'deliveryTerms',
      ] as const) {
        if (input[k] !== undefined) (set as Record<string, unknown>)[k] = input[k];
      }
      if (input.currency) set.currency = input.currency.toUpperCase();
      if (input.variables) {
        const vars = { ...c.variables };
        for (const [k, v] of Object.entries(input.variables)) {
          if (v.trim() === '') delete vars[k];
          else vars[k] = v;
        }
        set.variables = vars;
      }
      const next = { ...c, ...set } as ContractRow;
      if (set.autoRenew === true && next.renewalMonths === null) next.renewalMonths = set.renewalMonths = 12;
      checkPeriod(next.startDate, next.endDate, next.autoRenew, next.renewalMonths);
      if (Object.keys(set).length) {
        await tx
          .update(contracts)
          .set({ ...set, updatedAt: new Date() })
          .where(eq(contracts.id, c.id));
      }
      const current = await this.versionRow(tx, c.id, c.currentVersion);
      let working: WorkingClause[] = current.content.clauses.map(({ text: _t, ...rest }) => rest);
      if (input.clauseEdits?.length) {
        working = await this.applyEdits(tx, c, working, input.clauseEdits);
      }
      const version = await this.writeVersion(tx, next, working, input.note ?? null, actor, current.sha256);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.update',
        entityType: 'contract',
        entityId: c.id,
        summary: version
          ? t`계약 수정 ${c.code}: v${version.versionNo}${input.note ? ` (${input.note})` : ''}`
          : t`계약 정보 수정 ${c.code} (본문 변화 없음)`,
        data: {
          fields: Object.keys(set),
          clauseEdits: input.clauseEdits?.map((e) => `${e.op}${'key' in e ? `:${e.key}` : ''}`) ?? [],
        },
      });
      return this.detail(c.id, actor, tx);
    });
  }

  async comment(
    input: { contractId: string; clauseKey?: string | null; body: string },
    actor: Actor,
  ): Promise<ContractDetail> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lock(tx, input.contractId);
      if (c.status === 'cancelled') throw invalidState(t`취소된 계약입니다.`);
      const v = await this.versionRow(tx, c.id, c.currentVersion);
      const clause = input.clauseKey ? v.content.clauses.find((x) => x.key === input.clauseKey) : null;
      if (input.clauseKey && !clause) throw notFound(t`조항`, input.clauseKey);
      await tx.insert(contractComments).values({
        contractId: c.id,
        versionNo: c.currentVersion,
        clauseKey: input.clauseKey ?? null,
        party: 'buyer',
        userId: actor.userId,
        body: input.body,
      });
      // Only once the supplier has seen the contract do comments go out to it.
      if (c.sentAt) {
        await this.mailSupplier(
          tx,
          c,
          () => t`[계약 의견] ${c.title}`,
          () =>
            t`${c.code} "${c.title}"에 구매 담당자 의견이 등록되었습니다.\n${clause ? t`조항: ${clause.title}\n` : ''}\n${input.body}\n\n${this.portalLink(c.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.comment',
        entityType: 'contract',
        entityId: c.id,
        summary: t`계약 의견 ${c.code}${clause ? ` (${clause.title})` : ''}`,
      });
      return this.detail(c.id, actor, tx);
    });
  }

  async submit(input: { contractId: string; reason: string }, actor: Actor): Promise<ContractDetail> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lock(tx, input.contractId);
      if (!EDITABLE.includes(c.status)) {
        throw invalidState(t`${CONTRACT_STATUS_LABELS[c.status]} 상태에서는 결재를 올릴 수 없습니다.`);
      }
      const v = await this.versionRow(tx, c.id, c.currentVersion);
      const missing = unresolved(v.content);
      if (missing.length) {
        throw new DomainError(
          'VALIDATION',
          t`값이 없는 자리표시자가 있습니다: ${missing.map((m) => `{{${m}}}`).join(', ')}. 계약 정보나 변수(variables)를 채우거나 조항을 고치세요.`,
        );
      }
      if (!v.content.clauses.length) throw new DomainError('VALIDATION', t`조항이 없습니다.`);
      const supplier = await this.supplierRow(tx, c.supplierId);
      if (!['approved', 'pending'].includes(supplier.status)) {
        throw new DomainError('VALIDATION', t`거래할 수 없는 협력사입니다 (현재: ${supplier.status}).`);
      }
      if (!(await this.supplierRecipients(tx, c.supplierId)).length) {
        throw new DomainError(
          'VALIDATION',
          t`${supplier.name}에 활성 포털 계정이 없어 서명을 받을 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.`,
        );
      }
      const detail = await this.detail(c.id, actor, tx);
      const sent = c.approvedVersion ? await this.versionRow(tx, c.id, c.approvedVersion) : null;
      const changes = sent ? diffContents(sent.content, v.content) : null;
      const previous = c.previousContractId ? await this.row(tx, c.previousContractId) : null;
      const req = await this.approvals.submit(
        tx,
        {
          subjectType: CONTRACT_APPROVAL,
          subjectId: c.id,
          title: `${c.code} ${c.title}`,
          snapshot: {
            contractCode: c.code,
            title: c.title,
            kind: CONTRACT_KIND_LABELS[c.kind],
            relation: CONTRACT_RELATION_LABELS[c.relation],
            previousCode: previous?.code ?? null,
            supplier: supplier.name,
            versionNo: v.versionNo,
            sha256: v.sha256,
            period: `${c.startDate} ~ ${c.endDate ?? t`기간 없음`}`,
            autoRenew: c.autoRenew,
            renewalMonths: c.renewalMonths,
            noticeDays: c.noticeDays,
            amount: c.amount,
            currency: c.currency,
            paymentTerms: c.paymentTerms,
            deliveryTerms: c.deliveryTerms,
            template: detail.template ? `${detail.template.code} ${detail.template.name}` : null,
            clauseCount: v.content.clauses.length,
            clauses: detail.version.clauses.map((x) => ({
              no: x.no,
              title: x.title,
              deviates: x.deviates,
              custom: x.clauseId === null,
            })),
            deviations: detail.version.clauses
              .filter((x) => x.deviates)
              .map((x) => ({ no: x.no, title: x.title, text: x.text, custom: x.clauseId === null })),
            changesSinceSent: changes
              ? {
                  fromVersion: sent!.versionNo,
                  ...changes.summary,
                  header: changes.header.map((h) => h.label),
                }
              : null,
            supplierComments: detail.comments.filter((x) => x.party === 'supplier').length,
          },
          amount: c.amount,
          currency: c.currency,
          reason: input.reason,
        },
        actor,
      );
      await tx
        .update(contracts)
        .set({ status: 'approving', approvalRequestId: req.id, updatedAt: new Date() })
        .where(eq(contracts.id, c.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.submit',
        entityType: 'contract',
        entityId: c.id,
        summary: t`계약 결재 상신 ${c.code} v${v.versionNo} (결재 ${req.code})`,
        data: { sha256: v.sha256, reason: input.reason },
      });
      return this.detail(c.id, actor, tx);
    });
  }

  private async onApproved(tx: DbOrTx, req: ApprovalRequestRow, actor: Actor) {
    const c = await this.lock(tx, req.subjectId);
    if (c.status !== 'approving') throw invalidState(t`계약 결재 대기 상태가 아닙니다.`);
    const v = await this.versionRow(tx, c.id, c.currentVersion);
    if (v.sha256 !== (req.snapshot as { sha256?: string }).sha256) {
      throw invalidState(t`결재 후 계약 본문이 바뀌었습니다. 다시 상신하세요.`);
    }
    const now = new Date();
    await tx
      .update(contracts)
      .set({ status: 'signing', approvedVersion: v.versionNo, sentAt: now, updatedAt: now })
      .where(eq(contracts.id, c.id));
    // The completed approval line is the buyer's signature on this exact text.
    await tx
      .insert(contractSignatures)
      .values({
        contractId: c.id,
        versionNo: v.versionNo,
        party: 'buyer',
        method: 'approval',
        signerName: actor.name,
        signerTitle: t`${this.opts.companyName} (결재 ${req.code})`,
        userId: actor.userId,
        sha256: v.sha256,
        signedAt: now,
      })
      .onConflictDoNothing();
    await this.mailSupplier(
      tx,
      c,
      () => t`[계약 서명 요청] ${c.title}`,
      () =>
        t`${this.opts.companyName}에서 ${c.code} "${c.title}" 계약서(v${v.versionNo})의 서명을 요청했습니다.\n계약 기간: ${koDate(c.startDate)} ~ ${c.endDate ? koDate(c.endDate) : t`기간 없음`}\n\n협력사 포털에서 본문을 검토한 뒤 서명하거나 수정을 요청해 주세요.\n${this.portalLink(c.id)}`,
    );
    await appendAudit(tx, {
      ...actor.audit,
      action: 'contract.approve',
      entityType: 'contract',
      entityId: c.id,
      summary: t`계약 결재 완료 ${c.code} v${v.versionNo}: 협력사 서명 요청 (${req.code})`,
      data: { sha256: v.sha256 },
    });
  }

  private async onApprovalClosed(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    outcome: 'rejected' | 'withdrawn',
    actor: Actor,
  ) {
    const c = await this.lock(tx, req.subjectId);
    if (c.status === 'approving') {
      await tx
        .update(contracts)
        .set({ status: 'draft', updatedAt: new Date() })
        .where(eq(contracts.id, c.id));
    }
    await appendAudit(tx, {
      ...actor.audit,
      action: 'contract.approval_closed',
      entityType: 'contract',
      entityId: c.id,
      summary:
        outcome === 'rejected'
          ? t`계약 결재 반려 ${c.code}: 작성중으로 되돌림`
          : t`계약 결재 회수 ${c.code}: 작성중으로 되돌림`,
    });
  }

  async cancel(input: { contractId: string; reason: string }, actor: Actor): Promise<ContractDetail> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lock(tx, input.contractId);
      if (c.status === 'approving') {
        throw invalidState(t`결재 중입니다. 결재를 회수한 뒤 취소하세요.`);
      }
      if (!['draft', 'changes_requested', 'signing'].includes(c.status)) {
        throw invalidState(
          t`${CONTRACT_STATUS_LABELS[c.status]} 상태의 계약은 취소할 수 없습니다.${c.status === 'active' ? t` 체결된 계약은 해지하세요.` : ''}`,
        );
      }
      const now = new Date();
      await tx
        .update(contracts)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: input.reason, updatedAt: now })
        .where(eq(contracts.id, c.id));
      if (c.sentAt) {
        await this.mailSupplier(
          tx,
          c,
          () => t`[계약 취소] ${c.title}`,
          () => t`${c.code} "${c.title}" 계약 진행이 취소되었습니다.\n사유: ${input.reason}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.cancel',
        entityType: 'contract',
        entityId: c.id,
        summary: t`계약 취소 ${c.code}`,
        data: { reason: input.reason },
      });
      return this.detail(c.id, actor, tx);
    });
  }

  async terminate(
    input: { contractId: string; terminationDate: string; reason: string },
    actor: Actor,
  ): Promise<ContractDetail> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      const c = await this.lock(tx, input.contractId);
      if (c.status !== 'active') {
        throw invalidState(t`체결된 계약만 해지할 수 있습니다 (현재: ${CONTRACT_STATUS_LABELS[c.status]}).`);
      }
      if (input.terminationDate < c.startDate) {
        throw new DomainError('VALIDATION', t`해지일은 계약 시작일 이후여야 합니다.`);
      }
      const now = new Date();
      await tx
        .update(contracts)
        .set({
          status: 'terminated',
          terminatedAt: now,
          terminationDate: input.terminationDate,
          terminationReason: input.reason,
          autoRenew: false,
          updatedAt: now,
        })
        .where(eq(contracts.id, c.id));
      await this.mailSupplier(
        tx,
        c,
        () => t`[계약 해지 통지] ${c.title}`,
        () =>
          t`${this.opts.companyName}은(는) ${c.code} "${c.title}" 계약을 ${koDate(input.terminationDate)}자로 해지합니다.\n사유: ${input.reason}\n\n${this.portalLink(c.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.terminate',
        entityType: 'contract',
        entityId: c.id,
        summary: t`계약 해지 ${c.code}: ${input.terminationDate} 효력`,
        data: { reason: input.reason },
      });
      return this.detail(c.id, actor, tx);
    });
  }

  /** Starts a renewal (next period) or an amendment (replaces the signed contract when signed). */
  async derive(
    input: { contractId: string; startDate?: string; endDate?: string | null; title?: string },
    relation: 'renewal' | 'amendment',
    actor: Actor,
  ): Promise<ContractDetail> {
    requirePermission(actor, 'contract:write');
    return this.db.transaction(async (tx) => {
      const prev = await this.lock(tx, input.contractId);
      const allowed: ContractStatus[] = relation === 'renewal' ? ['active', 'expired'] : ['active'];
      if (!allowed.includes(prev.status)) {
        throw invalidState(
          relation === 'renewal'
            ? t`${CONTRACT_STATUS_LABELS[prev.status]} 상태의 계약은 갱신할 수 없습니다.`
            : t`${CONTRACT_STATUS_LABELS[prev.status]} 상태의 계약은 변경할 수 없습니다.`,
        );
      }
      const [open] = await tx
        .select({ code: contracts.code })
        .from(contracts)
        .where(and(eq(contracts.previousContractId, prev.id), inArray(contracts.status, OPEN)));
      if (open) throw invalidState(t`이 계약에서 이어지는 계약이 이미 진행 중입니다: ${open.code}`);
      const base = await this.versionRow(tx, prev.id, prev.signedVersion ?? prev.currentVersion);
      let startDate: string;
      let endDate: string | null;
      if (relation === 'renewal') {
        if (!input.startDate && !prev.endDate) {
          throw new DomainError('VALIDATION', t`기간이 없는 계약입니다. 갱신 시작일(startDate)을 주세요.`);
        }
        startDate = input.startDate ?? addDays(prev.endDate!, 1);
        endDate =
          input.endDate !== undefined
            ? input.endDate
            : prev.endDate
              ? addDays(startDate, daysBetween(prev.startDate, prev.endDate))
              : null;
      } else {
        startDate = input.startDate ?? today();
        endDate = input.endDate !== undefined ? input.endDate : prev.endDate;
      }
      checkPeriod(startDate, endDate, prev.autoRenew, prev.renewalMonths);
      const code = await nextNumber(tx, 'contract', {
        prefix: 'CTR',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const [c] = await tx
        .insert(contracts)
        .values({
          code,
          title: input.title ?? (relation === 'renewal' ? t`${prev.title} (갱신)` : t`${prev.title} (변경)`),
          kind: prev.kind,
          supplierId: prev.supplierId,
          templateId: prev.templateId,
          ownerId: actor.userId,
          startDate,
          endDate,
          autoRenew: prev.autoRenew,
          renewalMonths: prev.renewalMonths,
          noticeDays: prev.noticeDays,
          amount: prev.amount,
          currency: prev.currency,
          paymentTerms: prev.paymentTerms,
          deliveryTerms: prev.deliveryTerms,
          variables: prev.variables,
          relation,
          previousContractId: prev.id,
          currentVersion: 0,
        })
        .returning();
      const working = base.content.clauses.map(({ text: _t, ...rest }) => rest);
      await this.writeVersion(
        tx,
        c!,
        working,
        relation === 'renewal'
          ? t`${prev.code} v${base.versionNo}에서 갱신 작성`
          : t`${prev.code} v${base.versionNo}에서 변경계약 작성`,
        actor,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: relation === 'renewal' ? 'contract.renew' : 'contract.amend',
        entityType: 'contract',
        entityId: c!.id,
        summary:
          relation === 'renewal'
            ? t`갱신 계약 작성 ${code} ← ${prev.code}`
            : t`변경 계약 작성 ${code} ← ${prev.code}`,
      });
      return this.detail(c!.id, actor, tx);
    });
  }

  async list(input: ContractListInput, actor: Actor): Promise<Page<ContractSummary>> {
    requirePermission(actor, 'contract:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(contracts.status, input.statuses));
    if (input.kinds?.length) filters.push(inArray(contracts.kind, input.kinds));
    if (input.supplierId) filters.push(eq(contracts.supplierId, input.supplierId));
    if (input.expiringWithinDays !== undefined) {
      filters.push(
        eq(contracts.status, 'active'),
        isNotNull(contracts.endDate),
        lte(contracts.endDate, addDays(today(), input.expiringWithinDays)),
      );
    }
    const q = input.query?.trim();
    if (q) {
      const like = `%${escapeLike(q)}%`;
      filters.push(
        or(ilike(contracts.code, like), ilike(contracts.title, like), ilike(suppliers.name, like))!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, [total]] = await Promise.all([
      this.db
        .select({ c: contracts })
        .from(contracts)
        .innerJoin(suppliers, eq(suppliers.id, contracts.supplierId))
        .where(where)
        .orderBy(
          input.expiringWithinDays !== undefined ? asc(contracts.endDate) : desc(contracts.updatedAt),
          desc(contracts.id),
        )
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db
        .select({ n: count() })
        .from(contracts)
        .innerJoin(suppliers, eq(suppliers.id, contracts.supplierId))
        .where(where),
    ]);
    return {
      items: await Promise.all(rows.map(({ c }) => this.summary(this.db, c))),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async detail(
    contractId: string,
    actor: Actor,
    db: DbOrTx = this.db,
    versionNo?: number,
  ): Promise<ContractDetail> {
    requirePermission(actor, 'contract:read');
    const c = await this.row(db, contractId);
    const shownNo = versionNo ?? c.currentVersion;
    const [summary, versions, sigs, comments, template, approval, previous, successors] = await Promise.all([
      this.summary(db, c),
      db
        .select({ v: contractVersions, by: users.name })
        .from(contractVersions)
        .leftJoin(users, eq(users.id, contractVersions.createdBy))
        .where(eq(contractVersions.contractId, c.id))
        .orderBy(asc(contractVersions.versionNo)),
      db
        .select()
        .from(contractSignatures)
        .where(eq(contractSignatures.contractId, c.id))
        .orderBy(asc(contractSignatures.signedAt)),
      db
        .select({ m: contractComments, by: users.name })
        .from(contractComments)
        .leftJoin(users, eq(users.id, contractComments.userId))
        .where(eq(contractComments.contractId, c.id))
        .orderBy(asc(contractComments.createdAt)),
      c.templateId
        ? db
            .select({ id: contractTemplates.id, code: contractTemplates.code, name: contractTemplates.name })
            .from(contractTemplates)
            .where(eq(contractTemplates.id, c.templateId))
        : Promise.resolve([]),
      c.approvalRequestId ? this.approvals.get(c.approvalRequestId, actor, db).catch(() => null) : null,
      c.previousContractId ? this.row(db, c.previousContractId) : null,
      db
        .select({
          id: contracts.id,
          code: contracts.code,
          relation: contracts.relation,
          status: contracts.status,
        })
        .from(contracts)
        .where(eq(contracts.previousContractId, c.id))
        .orderBy(asc(contracts.createdAt)),
    ]);
    const shown = versions.find((x) => x.v.versionNo === shownNo);
    if (!shown) throw notFound(t`계약 버전`, `${c.code} v${shownNo}`);
    const library = await this.clausesByIds(
      db,
      shown.v.content.clauses.map((x) => x.clauseId).filter((x): x is string => !!x),
    );
    const titleOf = new Map<string, string>();
    for (const { v } of versions) for (const cl of v.content.clauses) titleOf.set(cl.key, cl.title);
    const editable = EDITABLE.includes(c.status);
    const write = actor.permissions.has('contract:write');
    return {
      ...summary,
      template: template[0] ?? null,
      renewalMonths: c.renewalMonths,
      noticeDays: c.noticeDays,
      noticeDeadline: c.endDate ? addDays(c.endDate, -c.noticeDays) : null,
      paymentTerms: c.paymentTerms,
      deliveryTerms: c.deliveryTerms,
      variables: c.variables,
      renewalCount: c.renewalCount,
      version: {
        no: shown.v.versionNo,
        note: shown.v.note,
        createdAt: shown.v.createdAt.toISOString(),
        createdBy: shown.by,
        sha256: shown.v.sha256,
        clauses: shown.v.content.clauses.map((cl, i) => {
          const lib = cl.clauseId ? library.get(cl.clauseId) : undefined;
          return {
            ...cl,
            no: i + 1,
            deviates: !lib || lib.body !== cl.raw || lib.title !== cl.title,
          };
        }),
      },
      missing: unresolved(shown.v.content),
      versions: versions.map(({ v, by }) => ({
        no: v.versionNo,
        note: v.note,
        createdAt: v.createdAt.toISOString(),
        createdBy: by,
        sha256: v.sha256,
        sent: sigs.some((s) => s.party === 'buyer' && s.versionNo === v.versionNo),
        signed: c.signedVersion === v.versionNo,
      })),
      approvedVersion: c.approvedVersion,
      signedVersion: c.signedVersion,
      sentAt: c.sentAt?.toISOString() ?? null,
      signedAt: c.signedAt?.toISOString() ?? null,
      signatures: sigs.map((s) => ({
        party: s.party,
        partyLabel: s.party === 'buyer' ? t`발주사` : t`협력사`,
        method: s.method,
        signerName: s.signerName,
        signerTitle: s.signerTitle,
        versionNo: s.versionNo,
        sha256: s.sha256,
        signedAt: s.signedAt.toISOString(),
      })),
      comments: comments.map(({ m, by }) => ({
        id: m.id,
        party: m.party,
        author: by,
        versionNo: m.versionNo,
        clauseKey: m.clauseKey,
        clauseTitle: m.clauseKey ? (titleOf.get(m.clauseKey) ?? null) : null,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
      approval: approval
        ? { id: approval.id, code: approval.code, status: approval.status, statusLabel: approval.statusLabel }
        : null,
      previous: previous
        ? {
            id: previous.id,
            code: previous.code,
            title: previous.title,
            statusLabel: CONTRACT_STATUS_LABELS[previous.status],
          }
        : null,
      successors: successors.map((s) => ({
        id: s.id,
        code: s.code,
        relationLabel: CONTRACT_RELATION_LABELS[s.relation],
        statusLabel: CONTRACT_STATUS_LABELS[s.status],
      })),
      terminationDate: c.terminationDate,
      terminationReason: c.terminationReason,
      cancelReason: c.cancelReason,
      can: {
        edit: write && editable,
        submit: write && editable,
        cancel: write && ['draft', 'changes_requested', 'signing'].includes(c.status),
        terminate: write && c.status === 'active',
        renew: write && ['active', 'expired'].includes(summary.status),
        amend: write && summary.status === 'active',
        comment: write && c.status !== 'cancelled',
      },
    };
  }

  async diff(
    input: { contractId: string; from?: number; to?: number },
    actor: Actor,
  ): Promise<{ contract: ContractSummary; from: number; to: number; diff: ContractDiff }> {
    requirePermission(actor, 'contract:read');
    const c = await this.row(this.db, input.contractId);
    const to = input.to ?? c.currentVersion;
    const from = input.from ?? Math.max(1, to - 1);
    const [a, b] = await Promise.all([
      this.versionRow(this.db, c.id, from),
      this.versionRow(this.db, c.id, to),
    ]);
    return { contract: await this.summary(this.db, c), from, to, diff: diffContents(a.content, b.content) };
  }

  /**
   * Daily clock (worker): reminds owners ahead of the end (or the notice deadline of an
   * auto-renewing contract), renews auto-renewing contracts and expires the rest.
   */
  async tick(day = today()): Promise<{ reminded: number; renewed: number; expired: number }> {
    const rows = await this.db
      .select({ id: contracts.id })
      .from(contracts)
      .where(
        and(
          eq(contracts.status, 'active'),
          isNotNull(contracts.endDate),
          lte(contracts.endDate, addDays(day, Math.max(...CONTRACT_REMINDER_DAYS) + 400)),
        ),
      );
    let reminded = 0;
    let renewed = 0;
    let expired = 0;
    for (const { id } of rows) {
      await this.db.transaction(async (tx) => {
        const c = await this.lock(tx, id);
        if (c.status !== 'active' || !c.endDate) return;
        const endDate = c.endDate;
        if (c.endDate < day) {
          if (c.autoRenew && c.renewalMonths) {
            let end = c.endDate;
            let n = 0;
            while (end < day) {
              end = addDays(addMonths(addDays(end, 1), c.renewalMonths), -1);
              n++;
            }
            await tx
              .update(contracts)
              .set({
                endDate: end,
                renewalCount: c.renewalCount + n,
                reminderStage: null,
                updatedAt: new Date(),
              })
              .where(eq(contracts.id, c.id));
            const text = () =>
              t`${c.code} "${c.title}" 계약이 ${koDate(endDate)} 만료 후 자동 갱신되어 ${koDate(end)}까지 연장되었습니다.`;
            await this.mailOwner(tx, c, () => t`[계약 자동 갱신] ${c.title}`, text);
            await this.mailSupplier(
              tx,
              c,
              () => t`[계약 자동 갱신] ${c.title}`,
              () => `${text()}\n${this.portalLink(c.id)}`,
            );
            await appendAudit(tx, {
              channel: 'system',
              actorType: 'system',
              action: 'contract.auto_renew',
              entityType: 'contract',
              entityId: c.id,
              summary: t`계약 자동 갱신 ${c.code}: ${c.endDate} → ${end}`,
            });
            renewed++;
          } else {
            await tx
              .update(contracts)
              .set({ status: 'expired', updatedAt: new Date() })
              .where(eq(contracts.id, c.id));
            await this.mailOwner(
              tx,
              c,
              () => t`[계약 만료] ${c.title}`,
              () =>
                t`${c.code} "${c.title}" 계약이 ${koDate(endDate)}에 만료되었습니다.\n거래를 이어가려면 SRM에서 갱신 계약을 작성하세요.`,
            );
            await appendAudit(tx, {
              channel: 'system',
              actorType: 'system',
              action: 'contract.expire',
              entityType: 'contract',
              entityId: c.id,
              summary: t`계약 만료 ${c.code} (${c.endDate})`,
            });
            expired++;
          }
          return;
        }
        // Remind against the date that matters: the notice deadline when the contract renews by
        // itself (after it, renewal can no longer be refused), otherwise the end date.
        const renews = c.autoRenew && !!c.renewalMonths;
        const due = renews ? addDays(c.endDate, -c.noticeDays) : c.endDate;
        const days = daysBetween(day, due);
        if (days < 0) return;
        const hits = CONTRACT_REMINDER_DAYS.filter((d) => days <= d);
        if (!hits.length) return;
        const stage = Math.min(...hits);
        if (c.reminderStage !== null && c.reminderStage <= stage) return;
        await tx.update(contracts).set({ reminderStage: stage }).where(eq(contracts.id, c.id));
        await this.mailOwner(
          tx,
          c,
          () =>
            renews
              ? t`[계약 갱신 통지 기한 ${days}일 전] ${c.title}`
              : t`[계약 만료 ${days}일 전] ${c.title}`,
          () =>
            renews
              ? t`${c.code} "${c.title}" 계약은 ${koDate(endDate)}에 끝나며, 통지가 없으면 ${c.renewalMonths}개월 자동 갱신됩니다.\n갱신을 원하지 않거나 조건을 바꾸려면 ${koDate(due)}까지 협력사에 서면으로 통지하세요 (SRM에서 해지 또는 변경 계약).`
              : t`${c.code} "${c.title}" 계약이 ${koDate(endDate)}에 만료됩니다 (${days}일 남음).\n거래를 이어가려면 SRM에서 갱신 계약을 작성해 결재와 서명을 받으세요.`,
        );
        reminded++;
      });
    }
    return { reminded, renewed, expired };
  }

  // ================================================================ supplier side (portal)

  async portalList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select()
      .from(contracts)
      .where(and(eq(contracts.supplierId, supplierId), isNotNull(contracts.sentAt)))
      .orderBy(desc(contracts.sentAt));
    return rows.map((c) => {
      const status = effectiveStatus(c);
      return {
        id: c.id,
        code: c.code,
        title: c.title,
        kindLabel: CONTRACT_KIND_LABELS[c.kind],
        status,
        statusLabel: portalStatusLabel(c, status),
        startDate: c.startDate,
        endDate: c.endDate,
        autoRenew: c.autoRenew,
        actionNeeded: c.status === 'signing',
        sentAt: c.sentAt!.toISOString(),
        signedAt: c.signedAt?.toISOString() ?? null,
      };
    });
  }

  async portalGet(contractId: string, actor: Actor, db: DbOrTx = this.db) {
    const supplierId = requireSupplier(actor);
    const c = await this.portalRow(db, contractId, supplierId);
    const status = effectiveStatus(c);
    // The supplier sees what it was asked to sign (or signed), never unsent drafts.
    const shownNo = c.signedVersion ?? c.approvedVersion!;
    const [v, sigs, comments, sentVersions] = await Promise.all([
      this.versionRow(db, c.id, shownNo),
      db
        .select()
        .from(contractSignatures)
        .where(and(eq(contractSignatures.contractId, c.id), eq(contractSignatures.versionNo, shownNo))),
      db
        .select({ m: contractComments, by: users.name })
        .from(contractComments)
        .leftJoin(users, eq(users.id, contractComments.userId))
        .where(eq(contractComments.contractId, c.id))
        .orderBy(asc(contractComments.createdAt)),
      db
        .select({ versionNo: contractSignatures.versionNo, at: contractSignatures.signedAt })
        .from(contractSignatures)
        .where(and(eq(contractSignatures.contractId, c.id), eq(contractSignatures.party, 'buyer')))
        .orderBy(asc(contractSignatures.versionNo)),
    ]);
    const titleOf = new Map(v.content.clauses.map((x) => [x.key, x.title]));
    return {
      id: c.id,
      code: c.code,
      title: c.title,
      kindLabel: CONTRACT_KIND_LABELS[c.kind],
      status,
      statusLabel: portalStatusLabel(c, status),
      relationLabel: CONTRACT_RELATION_LABELS[c.relation],
      buyerName: this.opts.companyName,
      versionNo: v.versionNo,
      versionNote: v.note,
      sha256: v.sha256,
      header: v.content.header,
      noticeDeadline: c.endDate && c.autoRenew ? addDays(c.endDate, -c.noticeDays) : null,
      clauses: v.content.clauses.map((x, i) => ({ key: x.key, no: i + 1, title: x.title, text: x.text })),
      signatures: sigs.map((s) => ({
        party: s.party,
        partyLabel: s.party === 'buyer' ? t`발주사` : t`협력사`,
        signerName: s.signerName,
        signerTitle: s.signerTitle,
        signedAt: s.signedAt.toISOString(),
      })),
      comments: comments.map(({ m, by }) => ({
        id: m.id,
        party: m.party,
        author: by,
        versionNo: m.versionNo,
        clauseTitle: m.clauseKey ? (titleOf.get(m.clauseKey) ?? null) : null,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
      sentVersions: sentVersions.map((s) => ({ versionNo: s.versionNo, sentAt: s.at.toISOString() })),
      terminationDate: c.terminationDate,
      terminationReason: c.terminationReason,
      canSign: c.status === 'signing',
      canRequestChanges: c.status === 'signing',
    };
  }

  async portalSign(
    contractId: string,
    input: PortalContractSignInput,
    actor: Actor,
    meta: { userAgent?: string } = {},
  ) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const c = await this.portalRow(tx, contractId, supplierId, true);
      if (c.status !== 'signing') throw invalidState(t`서명할 수 있는 상태가 아닙니다.`);
      const v = await this.versionRow(tx, c.id, c.approvedVersion!);
      if (input.versionNo !== v.versionNo || input.sha256 !== v.sha256) {
        throw invalidState(t`계약서 내용이 바뀌었습니다. 화면을 새로 고쳐 최신 본문을 확인한 뒤 서명하세요.`);
      }
      const now = new Date();
      await tx.insert(contractSignatures).values({
        contractId: c.id,
        versionNo: v.versionNo,
        party: 'supplier',
        method: 'portal',
        signerName: input.signerName,
        signerTitle: input.signerTitle ?? null,
        userId: actor.userId,
        sha256: v.sha256,
        ip: actor.audit.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 400) ?? null,
        signedAt: now,
      });
      await tx
        .update(contracts)
        .set({
          status: 'active',
          signedAt: now,
          signedVersion: v.versionNo,
          reminderStage: null,
          updatedAt: now,
        })
        .where(eq(contracts.id, c.id));
      if (c.previousContractId) {
        const prev = await this.lock(tx, c.previousContractId);
        if (c.relation === 'amendment' && prev.status === 'active') {
          // The amendment replaces the old text from now on.
          await tx
            .update(contracts)
            .set({ status: 'superseded', autoRenew: false, updatedAt: now })
            .where(eq(contracts.id, prev.id));
        } else if (c.relation === 'renewal' && prev.autoRenew) {
          // The new period is agreed; the old contract must not also renew itself.
          await tx
            .update(contracts)
            .set({ autoRenew: false, updatedAt: now })
            .where(eq(contracts.id, prev.id));
        }
      }
      await this.mailOwner(
        tx,
        c,
        () => t`[계약 체결] ${c.title}`,
        () =>
          t`${c.code} "${c.title}" 계약서(v${v.versionNo})에 협력사가 서명하여 체결되었습니다.\n서명자: ${input.signerName}${input.signerTitle ? ` (${input.signerTitle})` : ''}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.sign',
        entityType: 'contract',
        entityId: c.id,
        summary: t`계약 서명 ${c.code} v${v.versionNo}: ${input.signerName}`,
        data: { supplierId, sha256: v.sha256, signerTitle: input.signerTitle ?? null },
      });
      return this.portalGet(c.id, actor, tx);
    });
  }

  async portalRequestChanges(contractId: string, input: PortalContractChangeInput, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const c = await this.portalRow(tx, contractId, supplierId, true);
      if (c.status !== 'signing') throw invalidState(t`수정을 요청할 수 있는 상태가 아닙니다.`);
      if (input.versionNo !== c.approvedVersion) {
        throw invalidState(t`계약서 내용이 바뀌었습니다. 화면을 새로 고치세요.`);
      }
      const v = await this.versionRow(tx, c.id, c.approvedVersion);
      const keys = new Set(v.content.clauses.map((x) => x.key));
      for (const m of input.comments) {
        if (m.clauseKey && !keys.has(m.clauseKey)) throw notFound(t`조항`, m.clauseKey);
      }
      await tx.insert(contractComments).values(
        input.comments.map((m) => ({
          contractId: c.id,
          versionNo: v.versionNo,
          clauseKey: m.clauseKey ?? null,
          party: 'supplier' as const,
          userId: actor.userId,
          body: m.body,
        })),
      );
      await tx
        .update(contracts)
        .set({ status: 'changes_requested', updatedAt: new Date() })
        .where(eq(contracts.id, c.id));
      const titleOf = (key: string) => {
        const i = v.content.clauses.findIndex((x) => x.key === key);
        return i < 0 ? undefined : t`제${i + 1}조 ${v.content.clauses[i]!.title}`;
      };
      await this.mailOwner(
        tx,
        c,
        () => t`[계약 수정 요청] ${c.title}`,
        () =>
          t`${c.code} "${c.title}" 계약서(v${v.versionNo})에 협력사가 수정을 요청했습니다.\n\n${input.comments
            .map((m) => `- ${m.clauseKey ? `${titleOf(m.clauseKey)}: ` : ''}${m.body}`)
            .join('\n')}\n\nSRM에서 본문을 고친 뒤 다시 결재를 올리세요.`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'contract.request_changes',
        entityType: 'contract',
        entityId: c.id,
        summary: t`계약 수정 요청 ${c.code} v${v.versionNo}: 의견 ${input.comments.length}건`,
        data: { supplierId },
      });
      return this.portalGet(c.id, actor, tx);
    });
  }

  // ================================================================ helpers

  /** Renders and stores a new version unless the text is unchanged (`sameAs`). */
  private async writeVersion(
    tx: DbOrTx,
    c: ContractRow,
    working: WorkingClause[],
    note: string | null,
    actor: Actor,
    sameAs?: string,
  ) {
    const supplier = await this.supplierRow(tx, c.supplierId);
    const header: ContractVersionContent['header'] = {
      title: c.title,
      kind: c.kind,
      buyerName: this.opts.companyName,
      supplierName: supplier.name,
      supplierBizRegNo: supplier.bizRegNo,
      supplierCeo: supplier.ceoName,
      startDate: c.startDate,
      endDate: c.endDate,
      autoRenew: c.autoRenew,
      renewalMonths: c.renewalMonths,
      noticeDays: c.noticeDays,
      amount: c.amount,
      currency: c.currency,
      paymentTerms: c.paymentTerms,
      deliveryTerms: c.deliveryTerms,
    };
    const { clauses } = renderClauses(working, placeholderValues(header, c.variables, c.code));
    const content: ContractVersionContent = { header, clauses };
    const sha256 = contentHash(content);
    if (sameAs === sha256) return null;
    const versionNo = c.currentVersion + 1;
    const [v] = await tx
      .insert(contractVersions)
      .values({ contractId: c.id, versionNo, content, sha256, note, createdBy: actor.userId })
      .returning();
    await tx
      .update(contracts)
      .set({ currentVersion: versionNo, updatedAt: new Date() })
      .where(eq(contracts.id, c.id));
    return v!;
  }

  private async applyEdits(
    tx: DbOrTx,
    c: ContractRow,
    clauses: WorkingClause[],
    ops: ClauseEditOp[],
  ): Promise<WorkingClause[]> {
    const list = [...clauses];
    // Keys are never reused within a contract, so a diff never mistakes a new clause for an old one.
    const used = await tx
      .select({ content: contractVersions.content })
      .from(contractVersions)
      .where(eq(contractVersions.contractId, c.id));
    let maxKey = 0;
    for (const { content } of used) {
      for (const cl of content.clauses) maxKey = Math.max(maxKey, Number(cl.key.slice(1)) || 0);
    }
    const at = (key: string) => {
      const i = list.findIndex((x) => x.key === key);
      if (i < 0) throw notFound(t`조항`, key);
      return i;
    };
    const insertAfter = (item: WorkingClause, afterKey: string | null | undefined) => {
      if (afterKey === undefined) list.push(item);
      else if (afterKey === null) list.unshift(item);
      else list.splice(at(afterKey) + 1, 0, item);
    };
    for (const op of ops) {
      if (op.op === 'edit') {
        const i = at(op.key);
        list[i] = { ...list[i]!, title: op.title ?? list[i]!.title, raw: op.body ?? list[i]!.raw };
      } else if (op.op === 'remove') {
        const i = at(op.key);
        if (list[i]!.mandatory) {
          throw new DomainError('VALIDATION', t`필수 조항은 뺄 수 없습니다: ${list[i]!.title}`);
        }
        list.splice(i, 1);
      } else if (op.op === 'move') {
        const [item] = list.splice(at(op.key), 1);
        insertAfter(item!, op.afterKey);
      } else {
        const key = `c${++maxKey}`;
        if (op.clauseCode) {
          const [row] = await this.clausesByCodes(tx, [op.clauseCode]);
          if (list.some((x) => x.clauseId === row!.id)) {
            throw new DomainError('VALIDATION', t`이미 들어 있는 조항입니다: ${row!.code}`);
          }
          insertAfter(
            {
              ...fromLibrary(row!, key, false),
              ...(op.body ? { raw: op.body } : {}),
              title: op.title ?? row!.title,
            },
            op.afterKey,
          );
        } else {
          if (!op.title || !op.body) {
            throw new DomainError('VALIDATION', t`조항을 새로 쓰려면 title과 body가 필요합니다.`);
          }
          insertAfter(
            {
              key,
              clauseId: null,
              code: null,
              title: op.title,
              category: op.category ?? 'other',
              mandatory: false,
              raw: op.body,
            },
            op.afterKey,
          );
        }
      }
    }
    if (!list.length) throw new DomainError('VALIDATION', t`조항이 하나 이상 있어야 합니다.`);
    return list;
  }

  private async summary(db: DbOrTx, c: ContractRow): Promise<ContractSummary> {
    const [[s], owner] = await Promise.all([
      db
        .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
        .from(suppliers)
        .where(eq(suppliers.id, c.supplierId)),
      c.ownerId
        ? db.select({ name: users.name }).from(users).where(eq(users.id, c.ownerId))
        : Promise.resolve([]),
    ]);
    const status = effectiveStatus(c);
    return {
      id: c.id,
      code: c.code,
      title: c.title,
      kind: c.kind,
      kindLabel: CONTRACT_KIND_LABELS[c.kind],
      status,
      statusLabel:
        status === 'active' && c.startDate > today() ? t`체결 (발효 예정)` : CONTRACT_STATUS_LABELS[status],
      relation: c.relation,
      relationLabel: CONTRACT_RELATION_LABELS[c.relation],
      supplier: s!,
      startDate: c.startDate,
      endDate: c.endDate,
      autoRenew: c.autoRenew,
      amount: c.amount,
      currency: c.currency,
      currentVersion: c.currentVersion,
      daysToEnd: c.endDate ? daysBetween(today(), c.endDate) : null,
      owner: owner[0]?.name ?? null,
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  private async templateView(db: DbOrTx, tpl: TemplateRow): Promise<TemplateView> {
    const rows = await this.clausesByIds(db, tpl.clauseIds);
    return {
      id: tpl.id,
      code: tpl.code,
      name: tpl.name,
      kind: tpl.kind,
      kindLabel: CONTRACT_KIND_LABELS[tpl.kind],
      description: tpl.description,
      defaultTermMonths: tpl.defaultTermMonths,
      defaultAutoRenew: tpl.defaultAutoRenew,
      variables: tpl.variables,
      active: tpl.active,
      clauses: tpl.clauseIds
        .map((id) => rows.get(id))
        .filter((r): r is ClauseRow => !!r)
        .map((r, i) => ({
          no: i + 1,
          id: r.id,
          code: r.code,
          title: r.title,
          category: r.category,
          mandatory: r.mandatory,
          active: r.active,
          body: r.body,
        })),
    };
  }

  private async templateRow(db: DbOrTx, ref: { templateId?: string; code?: string }) {
    const [tpl] = await db
      .select()
      .from(contractTemplates)
      .where(
        ref.templateId
          ? eq(contractTemplates.id, ref.templateId)
          : eq(contractTemplates.code, ref.code ?? ''),
      )
      .limit(1);
    if (!tpl) throw notFound(t`계약 템플릿`, ref.templateId ?? ref.code ?? '');
    return tpl;
  }

  private async clausesByIds(db: DbOrTx, ids: string[]) {
    if (!ids.length) return new Map<string, ClauseRow>();
    const rows = await db.select().from(contractClauses).where(inArray(contractClauses.id, ids));
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async clausesByCodes(db: DbOrTx, codes: string[]) {
    if (!codes.length) return [];
    const rows = await db.select().from(contractClauses).where(inArray(contractClauses.code, codes));
    const missing = codes.filter((c) => !rows.some((r) => r.code === c));
    if (missing.length) throw notFound(t`조항`, missing.join(', '));
    const inactive = rows.filter((r) => !r.active);
    if (inactive.length) {
      throw new DomainError(
        'VALIDATION',
        t`사용 중지된 조항입니다: ${inactive.map((r) => r.code).join(', ')}`,
      );
    }
    return codes.map((code) => rows.find((r) => r.code === code)!);
  }

  private async supplierRow(db: DbOrTx, id?: string, code?: string) {
    const [s] = await db
      .select()
      .from(suppliers)
      .where(id ? eq(suppliers.id, id) : eq(suppliers.code, code ?? ''))
      .limit(1);
    if (!s) throw notFound(t`협력사`, id ?? code ?? '');
    return s;
  }

  private async versionRow(db: DbOrTx, contractId: string, versionNo: number) {
    const [v] = await db
      .select()
      .from(contractVersions)
      .where(and(eq(contractVersions.contractId, contractId), eq(contractVersions.versionNo, versionNo)))
      .limit(1);
    if (!v) throw notFound(t`계약 버전`, `v${versionNo}`);
    return v;
  }

  private async portalRow(db: DbOrTx, contractId: string, supplierId: string, lock = false) {
    const c = lock ? await this.lock(db, contractId) : await this.row(db, contractId);
    // Another supplier's contract, or one never sent, looks the same as one that does not exist.
    if (c.supplierId !== supplierId || !c.sentAt || !c.approvedVersion) throw notFound(t`계약`, contractId);
    return c;
  }

  private async row(db: DbOrTx, id: string): Promise<ContractRow> {
    const [r] = await db.select().from(contracts).where(eq(contracts.id, id)).limit(1);
    if (!r) throw notFound(t`계약`, id);
    return r;
  }

  private async lock(db: DbOrTx, id: string): Promise<ContractRow> {
    const [r] = await db.select().from(contracts).where(eq(contracts.id, id)).for('update').limit(1);
    if (!r) throw notFound(t`계약`, id);
    return r;
  }

  private portalLink(id: string) {
    return `${this.opts.portalUrl}/portal/?contract=${id}`;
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

  private async mailSupplier(tx: DbOrTx, c: ContractRow, subject: () => string, body: () => string) {
    for (const to of await this.supplierRecipients(tx, c.supplierId)) {
      await queueMail(tx, { to, subject, body, relatedType: 'contract', relatedId: c.id });
    }
  }

  private async mailOwner(tx: DbOrTx, c: ContractRow, subject: () => string, body: () => string) {
    if (!c.ownerId) return;
    const [owner] = await tx
      .select({ email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, c.ownerId));
    if (owner?.status !== 'active') return;
    await queueMail(tx, { to: owner.email, subject, body, relatedType: 'contract', relatedId: c.id });
  }
}

function clauseView(r: ClauseRow, templates: Array<{ code: string; clauseIds: string[] }>): ClauseView {
  return {
    id: r.id,
    code: r.code,
    title: r.title,
    category: r.category,
    categoryLabel: CONTRACT_CLAUSE_CATEGORY_LABELS[r.category as ContractClauseCategory] ?? r.category,
    body: r.body,
    mandatory: r.mandatory,
    active: r.active,
    revision: r.revision,
    usedBy: templates.filter((tpl) => tpl.clauseIds.includes(r.id)).map((tpl) => tpl.code),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function fromLibrary(r: ClauseRow, key: string, keepMandatory = true): WorkingClause {
  return {
    key,
    clauseId: r.id,
    code: r.code,
    title: r.title,
    category: r.category,
    // "Mandatory" binds through a template; a clause added by hand can be taken out again.
    mandatory: keepMandatory && r.mandatory,
    raw: r.body,
  };
}

/** The status the calendar implies (the worker persists expiry once a day). */
export function effectiveStatus(c: ContractRow, day = today()): ContractStatus {
  if (c.status === 'active' && c.endDate && c.endDate < day && !(c.autoRenew && c.renewalMonths)) {
    return 'expired';
  }
  return c.status;
}

function portalStatusLabel(c: ContractRow, status: ContractStatus) {
  if (status === 'active' && c.startDate > today()) return t`체결 (발효 예정)`;
  return CONTRACT_PORTAL_STATUS_LABELS[status];
}

function checkPeriod(start: string, end: string | null, autoRenew: boolean, renewalMonths: number | null) {
  if (end !== null && end < start) {
    throw new DomainError('VALIDATION', t`종료일이 시작일보다 앞설 수 없습니다.`);
  }
  if (autoRenew && end === null) {
    throw new DomainError('VALIDATION', t`기간이 없는 계약은 자동 갱신을 쓸 수 없습니다.`);
  }
  if (autoRenew && !renewalMonths) {
    throw new DomainError('VALIDATION', t`자동 갱신에는 갱신 기간(renewalMonths)이 필요합니다.`);
  }
}

/** Adds calendar months, clamping to the last day of the month (Jan 31 + 1 → Feb 28/29). */
export function addMonths(isoDate: string, months: number) {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}
