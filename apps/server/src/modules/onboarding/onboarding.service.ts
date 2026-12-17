import {
  type Db,
  type DbOrTx,
  itemCategories,
  portalCredentials,
  roles,
  supplierApplications,
  supplierCategories,
  supplierContacts,
  supplierInvitations,
  suppliers,
  userRoles,
  users,
} from '@zaidentia/db';
import {
  APPLICATION_STATUS_LABELS,
  type ApplicationStatus,
  type ApplicationUpdateInput,
  INVITATION_STATUS_LABELS,
  type InvitationStatus,
  normalizeBizRegNo,
  type Page,
  type PortalRegisterInput,
  REQUIRED_ONBOARDING_DOCS,
  SUPPLIER_DOC_TYPE_LABELS,
  SUPPLIER_STATUS_LABELS,
  type SupplierInviteInput,
} from '@zaidentia/shared';
import { currentLocale, type Locale, t } from '@zaidentia/shared/i18n';
import { and, count, desc, eq, ilike, inArray, or, type SQL, sql } from 'drizzle-orm';
import { hashPassword, passwordPolicyViolation } from '../../auth/password.js';
import { appendAudit } from '../../platform/audit.js';
import { decryptField, encryptField, randomToken, sha256Hex } from '../../platform/crypto.js';
import {
  conflict,
  DomainError,
  forbidden,
  invalidState,
  isUniqueViolation,
  notFound,
} from '../../platform/errors.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import { escapeLike } from '../masterdata/suppliers.service.js';
import type { DocumentService, DocumentView } from './documents.service.js';

export interface OnboardingOptions {
  /** Encrypts bank account numbers at rest. */
  fieldKey: Buffer;
  portalUrl: string;
}

type InvitationRow = typeof supplierInvitations.$inferSelect;
type ApplicationRow = typeof supplierApplications.$inferSelect;

export interface InvitationView {
  id: string;
  code: string;
  companyName: string;
  bizRegNo: string | null;
  contactName: string;
  email: string;
  status: InvitationStatus;
  statusLabel: string;
  expiresAt: string;
  registeredAt: string | null;
  supplier: { id: string; code: string; name: string } | null;
  createdAt: string;
}

export interface ApplicationSummary {
  id: string;
  code: string;
  status: ApplicationStatus;
  statusLabel: string;
  supplier: { id: string; code: string; name: string; bizRegNo: string; status: string; statusLabel: string };
  submittedAt: string | null;
  submitCount: number;
  updatedAt: string;
}

export interface ApplicationDetail extends ApplicationSummary {
  company: {
    name: string;
    bizRegNo: string;
    ceoName: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
  };
  contacts: Array<{
    name: string;
    email: string | null;
    phone: string | null;
    title: string | null;
    isPrimary: boolean;
  }>;
  categories: Array<{ id: string; code: string; name: string }>;
  bank: { bankName: string | null; accountHolder: string | null; accountNoMasked: string | null };
  introduction: string | null;
  documents: DocumentView[];
  /** What still blocks submission (portal) or approval (reviewer). */
  checklist: Array<{ key: string; label: string; ok: boolean }>;
  decisionReason: string | null;
  reviewedAt: string | null;
  history: Array<{ at: string; status: string; statusLabel: string; by: string; reason?: string }>;
  invitation: { code: string; invitedBy: string | null } | null;
}

const OPEN_STATUSES: ApplicationStatus[] = ['draft', 'submitted', 'returned'];
const EDITABLE: ApplicationStatus[] = ['draft', 'returned'];

export function maskAccount(accountNo: string): string {
  const digits = accountNo.replace(/[^0-9]/g, '');
  return digits.length <= 4 ? '****' : `${'*'.repeat(Math.max(digits.length - 4, 4))}${digits.slice(-4)}`;
}

function invitationStatus(row: InvitationRow, now = new Date()): InvitationStatus {
  if (row.status === 'sent' && row.expiresAt < now) return 'expired';
  return row.status;
}

export class OnboardingService {
  constructor(
    private readonly db: Db,
    private readonly docs: DocumentService,
    private readonly options: OnboardingOptions,
  ) {}

  inviteLink(token: string) {
    return `${this.options.portalUrl}/portal/register?token=${encodeURIComponent(token)}`;
  }

  // ---------------------------------------------------------------- invitations (buyer)

  async invite(input: SupplierInviteInput, actor: Actor) {
    const email = input.email.trim().toLowerCase();
    const bizRegNo = input.bizRegNo ? normalizeBizRegNo(input.bizRegNo) : null;
    return this.db.transaction(async (tx) => {
      let supplierRef: { id: string; code: string; name: string } | null = null;
      if (input.supplierId) {
        const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId));
        if (!s) throw notFound(t`협력사`, input.supplierId);
        if (s.status !== 'prospect') {
          throw invalidState(
            t`잠재 협력사만 등록 초대할 수 있습니다 (현재 ${SUPPLIER_STATUS_LABELS[s.status]})`,
          );
        }
        if (bizRegNo && bizRegNo !== s.bizRegNo) {
          throw new DomainError('VALIDATION', t`사업자등록번호가 지정한 협력사와 다릅니다`);
        }
        supplierRef = { id: s.id, code: s.code, name: s.name };
      } else if (bizRegNo) {
        const [s] = await tx.select().from(suppliers).where(eq(suppliers.bizRegNo, bizRegNo));
        if (s) {
          throw conflict(
            t`이미 등록된 사업자등록번호입니다: ${s.name} (${s.code}, ${SUPPLIER_STATUS_LABELS[s.status]}). 잠재 협력사라면 supplierId를 지정해 초대하세요.`,
            { supplierId: s.id },
          );
        }
      }
      const [existingUser] = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`);
      if (existingUser) throw conflict(t`이미 시스템에 등록된 이메일입니다: ${email}`);

      // A newer invitation replaces an unused one to the same address.
      await tx
        .update(supplierInvitations)
        .set({ status: 'revoked' })
        .where(
          and(sql`lower(${supplierInvitations.email}) = ${email}`, eq(supplierInvitations.status, 'sent')),
        );

      const token = randomToken(32);
      const code = await nextNumber(tx, 'supplier-invitation', { prefix: 'INV' });
      const expiresAt = new Date(Date.now() + input.validDays * 86_400_000);
      const [row] = await tx
        .insert(supplierInvitations)
        .values({
          code,
          tokenHash: sha256Hex(token),
          companyName: input.companyName,
          bizRegNo,
          contactName: input.contactName,
          email,
          message: input.message,
          categoryIds: input.categoryIds,
          supplierId: input.supplierId,
          expiresAt,
          invitedBy: actor.userId,
        })
        .returning();
      const link = this.inviteLink(token);
      await queueMail(tx, {
        to: email,
        subject: () => t`[협력사 등록 초대] ${input.companyName}`,
        body: () =>
          [
            t`${input.contactName}님, 안녕하세요.`,
            '',
            t`${actor.name}님이 ${input.companyName}을(를) 협력사 등록에 초대했습니다.`,
            input.message ? `\n${input.message}\n` : '',
            t`아래 링크에서 회사 정보와 계정을 등록한 뒤, 협력사 포털에서 등록 신청서와 서류를 제출해 주세요.`,
            link,
            '',
            t`링크 유효기간: ${expiresAt.toISOString().slice(0, 10)}까지`,
          ].join('\n'),
        relatedType: 'supplier_invitation',
        relatedId: row!.id,
      });
      await appendAudit(tx, {
        ...actor.audit,
        action: 'onboarding.invite',
        entityType: 'supplier_invitation',
        entityId: row!.id,
        summary: t`협력사 등록 초대: ${input.companyName} <${email}>`,
        data: { code, companyName: input.companyName, email, supplierId: input.supplierId ?? null },
      });
      return { invitation: this.invitationView(row!, supplierRef), link };
    });
  }

  /** Issues a fresh link (the old one stops working) and extends the validity. */
  async resendInvitation(id: string, validDays: number, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(supplierInvitations)
        .where(eq(supplierInvitations.id, id))
        .for('update');
      if (!row) throw notFound(t`초대`, id);
      if (row.status !== 'sent')
        throw invalidState(t`${INVITATION_STATUS_LABELS[row.status]} 상태의 초대는 다시 보낼 수 없습니다`);
      const token = randomToken(32);
      const expiresAt = new Date(Date.now() + validDays * 86_400_000);
      const [updated] = await tx
        .update(supplierInvitations)
        .set({ tokenHash: sha256Hex(token), expiresAt })
        .where(eq(supplierInvitations.id, id))
        .returning();
      const link = this.inviteLink(token);
      await queueMail(tx, {
        to: row.email,
        subject: () => t`[협력사 등록 초대] ${row.companyName} (재발송)`,
        body: () =>
          t`${row.contactName}님, 협력사 등록 링크를 다시 보내 드립니다.\n\n${link}\n\n링크 유효기간: ${expiresAt.toISOString().slice(0, 10)}까지\n이전에 받은 링크는 더 이상 사용할 수 없습니다.`,
        relatedType: 'supplier_invitation',
        relatedId: id,
      });
      await appendAudit(tx, {
        ...actor.audit,
        action: 'onboarding.invite.resend',
        entityType: 'supplier_invitation',
        entityId: id,
        summary: t`협력사 등록 초대 재발송: ${row.companyName}`,
      });
      return { invitation: this.invitationView(updated!, await this.supplierRef(tx, row.supplierId)), link };
    });
  }

  async revokeInvitation(id: string, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(supplierInvitations)
        .where(eq(supplierInvitations.id, id))
        .for('update');
      if (!row) throw notFound(t`초대`, id);
      if (row.status !== 'sent')
        throw invalidState(t`${INVITATION_STATUS_LABELS[row.status]} 상태의 초대는 취소할 수 없습니다`);
      const [updated] = await tx
        .update(supplierInvitations)
        .set({ status: 'revoked' })
        .where(eq(supplierInvitations.id, id))
        .returning();
      await appendAudit(tx, {
        ...actor.audit,
        action: 'onboarding.invite.revoke',
        entityType: 'supplier_invitation',
        entityId: id,
        summary: t`협력사 등록 초대 취소: ${row.companyName}`,
      });
      return this.invitationView(updated!, await this.supplierRef(tx, row.supplierId));
    });
  }

  async listInvitations(input: {
    status?: InvitationStatus[];
    query?: string;
    page: number;
    pageSize: number;
  }): Promise<Page<InvitationView>> {
    const filters: SQL[] = [];
    if (input.status?.length) {
      const now = sql`now()`;
      const conds: SQL[] = [];
      for (const s of input.status) {
        if (s === 'expired')
          conds.push(
            sql`(${supplierInvitations.status} = 'sent' and ${supplierInvitations.expiresAt} < ${now})`,
          );
        else if (s === 'sent')
          conds.push(
            sql`(${supplierInvitations.status} = 'sent' and ${supplierInvitations.expiresAt} >= ${now})`,
          );
        else conds.push(eq(supplierInvitations.status, s));
      }
      filters.push(or(...conds)!);
    }
    const q = input.query?.trim();
    if (q) {
      filters.push(
        or(
          ilike(supplierInvitations.companyName, `%${escapeLike(q)}%`),
          ilike(supplierInvitations.email, `%${escapeLike(q)}%`),
        )!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          inv: supplierInvitations,
          s: { id: suppliers.id, code: suppliers.code, name: suppliers.name },
        })
        .from(supplierInvitations)
        .leftJoin(suppliers, eq(suppliers.id, supplierInvitations.supplierId))
        .where(where)
        .orderBy(desc(supplierInvitations.createdAt), desc(supplierInvitations.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ n: count() }).from(supplierInvitations).where(where),
    ]);
    return {
      items: rows.map((r) => this.invitationView(r.inv, r.s?.id ? r.s : null)),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  // ---------------------------------------------------------------- registration (public)

  private async invitationByToken(tx: DbOrTx, token: string, lock = false) {
    const q = tx
      .select()
      .from(supplierInvitations)
      .where(eq(supplierInvitations.tokenHash, sha256Hex(token)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row || invitationStatus(row) !== 'sent') {
      throw new DomainError(
        'NOT_FOUND',
        t`유효하지 않거나 만료된 초대 링크입니다. 구매 담당자에게 재발송을 요청하세요.`,
      );
    }
    return row;
  }

  /** What the registration page shows before the invitee signs up. */
  async inspectInvitation(token: string) {
    const row = await this.invitationByToken(this.db, token);
    const supplier = row.supplierId
      ? (await this.db.select().from(suppliers).where(eq(suppliers.id, row.supplierId)))[0]
      : undefined;
    return {
      companyName: supplier?.name ?? row.companyName,
      bizRegNo: supplier?.bizRegNo ?? row.bizRegNo,
      bizRegNoFixed: Boolean(supplier),
      ceoName: supplier?.ceoName ?? null,
      address: supplier?.address ?? null,
      contactName: row.contactName,
      email: row.email,
      expiresAt: row.expiresAt.toISOString(),
      message: row.message,
    };
  }

  /**
   * The invitee creates (or completes) the supplier record and its own portal account, and
   * gets a draft application. The account then signs in normally (TOTP enrolment included).
   */
  async register(
    input: PortalRegisterInput,
    meta: { ip?: string | null; requestId?: string | null; locale?: Locale },
  ) {
    const loginId = input.user.loginId.trim().toLowerCase();
    const violation = passwordPolicyViolation(input.user.password, loginId);
    if (violation) throw new DomainError('VALIDATION', violation);
    const passwordHash = await hashPassword(input.user.password);
    const bizRegNo = normalizeBizRegNo(input.company.bizRegNo);
    try {
      return await this.db.transaction(async (tx) => {
        const inv = await this.invitationByToken(tx, input.token, true);
        let supplierId: string;
        if (inv.supplierId) {
          const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, inv.supplierId)).for('update');
          if (s?.status !== 'prospect')
            throw invalidState(t`이 초대로는 더 이상 등록할 수 없습니다. 구매 담당자에게 문의하세요.`);
          if (s.bizRegNo !== bizRegNo)
            throw new DomainError('VALIDATION', t`사업자등록번호가 초대 정보와 다릅니다`);
          const [hasUser] = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.supplierId, s.id))
            .limit(1);
          if (hasUser)
            throw conflict(t`이미 포털 계정이 있는 협력사입니다. 기존 계정 관리자에게 문의하세요.`);
          await tx
            .update(suppliers)
            .set({
              name: input.company.name,
              ceoName: input.company.ceoName,
              address: input.company.address ?? s.address,
              phone: input.company.phone ?? s.phone,
              website: input.company.website ?? s.website,
            })
            .where(eq(suppliers.id, s.id));
          supplierId = s.id;
        } else {
          if (inv.bizRegNo && inv.bizRegNo !== bizRegNo) {
            throw new DomainError('VALIDATION', t`사업자등록번호가 초대 정보와 다릅니다`);
          }
          const [dup] = await tx
            .select({ id: suppliers.id })
            .from(suppliers)
            .where(eq(suppliers.bizRegNo, bizRegNo));
          if (dup) throw conflict(t`이미 등록된 사업자등록번호입니다. 구매 담당자에게 문의하세요.`);
          const code = await nextNumber(tx, 'supplier', { prefix: 'SUP' });
          const [s] = await tx
            .insert(suppliers)
            .values({
              code,
              name: input.company.name,
              bizRegNo,
              ceoName: input.company.ceoName,
              address: input.company.address,
              phone: input.company.phone,
              website: input.company.website,
              email: inv.email,
              status: 'prospect',
            })
            .returning({ id: suppliers.id });
          supplierId = s!.id;
        }
        if (inv.categoryIds.length) {
          await tx
            .insert(supplierCategories)
            .values(inv.categoryIds.map((categoryId) => ({ supplierId, categoryId })))
            .onConflictDoNothing();
        }
        const [hasContact] = await tx
          .select({ id: supplierContacts.id })
          .from(supplierContacts)
          .where(eq(supplierContacts.supplierId, supplierId))
          .limit(1);
        await tx.insert(supplierContacts).values({
          supplierId,
          name: input.user.name,
          email: inv.email,
          phone: input.user.phone,
          title: input.user.title,
          isPrimary: !hasContact,
        });
        const [user] = await tx
          .insert(users)
          .values({
            email: inv.email,
            name: input.user.name,
            userType: 'supplier',
            supplierId,
            // The language the applicant registered in (the registration page's), else the default.
            locale: meta.locale ?? currentLocale(),
          })
          .returning({ id: users.id });
        const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, 'supplier_user'));
        if (role) await tx.insert(userRoles).values({ userId: user!.id, roleId: role.id });
        await tx
          .insert(portalCredentials)
          .values({ userId: user!.id, loginId, passwordHash, mustChangePassword: false });
        const appCode = await nextNumber(tx, 'supplier-application', { prefix: 'APP' });
        const [app] = await tx
          .insert(supplierApplications)
          .values({
            code: appCode,
            supplierId,
            invitationId: inv.id,
            history: [{ at: new Date().toISOString(), status: 'draft', by: input.user.name }],
          })
          .returning({ id: supplierApplications.id });
        await tx
          .update(supplierInvitations)
          .set({ status: 'registered', registeredAt: new Date(), registeredUserId: user!.id, supplierId })
          .where(eq(supplierInvitations.id, inv.id));
        if (inv.invitedBy) {
          const [inviter] = await tx
            .select({ email: users.email })
            .from(users)
            .where(eq(users.id, inv.invitedBy));
          if (inviter) {
            await queueMail(tx, {
              to: inviter.email,
              subject: () => t`[협력사 가입] ${input.company.name}`,
              body: () =>
                t`${input.company.name}(${input.user.name})이(가) 협력사 포털에 가입했습니다. 등록 신청서가 제출되면 심사할 수 있습니다.`,
              relatedType: 'supplier_application',
              relatedId: app!.id,
            });
          }
        }
        await appendAudit(tx, {
          channel: 'portal',
          actorType: 'supplier',
          actorUserId: user!.id,
          ip: meta.ip,
          requestId: meta.requestId,
          action: 'onboarding.register',
          entityType: 'supplier',
          entityId: supplierId,
          summary: t`협력사 자가 등록: ${input.company.name} (${input.user.name})`,
          data: { invitation: inv.code, application: appCode, loginId },
        });
        return { supplierId, userId: user!.id, loginId, applicationId: app!.id };
      });
    } catch (err) {
      if (isUniqueViolation(err, 'portal_credentials_login_id_uq'))
        throw conflict(t`이미 사용 중인 로그인 ID입니다: ${loginId}`);
      if (isUniqueViolation(err, 'users_email_uq')) throw conflict(t`이미 가입된 이메일입니다`);
      if (isUniqueViolation(err, 'suppliers_biz_reg_no_uq'))
        throw conflict(t`이미 등록된 사업자등록번호입니다`);
      throw err;
    }
  }

  // ---------------------------------------------------------------- application (supplier)

  private async latestApplication(db: DbOrTx, supplierId: string, lock = false) {
    const q = db
      .select()
      .from(supplierApplications)
      .where(eq(supplierApplications.supplierId, supplierId))
      .orderBy(desc(supplierApplications.createdAt))
      .limit(1);
    const [row] = lock ? await q.for('update') : await q;
    return row;
  }

  private ownSupplier(actor: Actor) {
    if (!actor.supplierId) throw forbidden(t`협력사 사용자만 사용할 수 있습니다`);
    return actor.supplierId;
  }

  async myApplication(actor: Actor): Promise<ApplicationDetail | null> {
    const row = await this.latestApplication(this.db, this.ownSupplier(actor));
    return row ? this.detail(this.db, row) : null;
  }

  async updateMyApplication(input: ApplicationUpdateInput, actor: Actor): Promise<ApplicationDetail> {
    const supplierId = this.ownSupplier(actor);
    return this.db.transaction(async (tx) => {
      const app = await this.latestApplication(tx, supplierId, true);
      if (!app) throw notFound(t`등록 신청서`, supplierId);
      if (!EDITABLE.includes(app.status)) {
        throw invalidState(
          t`${APPLICATION_STATUS_LABELS[app.status]} 상태에서는 신청서를 수정할 수 없습니다`,
        );
      }
      if (input.company && Object.keys(input.company).length) {
        await tx.update(suppliers).set(input.company).where(eq(suppliers.id, supplierId));
      }
      if (input.categoryIds) {
        const valid = input.categoryIds.length
          ? await tx
              .select({ id: itemCategories.id })
              .from(itemCategories)
              .where(inArray(itemCategories.id, input.categoryIds))
          : [];
        await tx.delete(supplierCategories).where(eq(supplierCategories.supplierId, supplierId));
        if (valid.length)
          await tx.insert(supplierCategories).values(valid.map((c) => ({ supplierId, categoryId: c.id })));
      }
      const set: Partial<ApplicationRow> = {};
      if (input.bank) {
        set.bankName = input.bank.bankName;
        set.bankAccountHolder = input.bank.accountHolder;
        set.bankAccountEnc = encryptField(this.options.fieldKey, input.bank.accountNo);
        set.bankAccountMasked = maskAccount(input.bank.accountNo);
      }
      if (input.introduction !== undefined) set.introduction = input.introduction;
      if (Object.keys(set).length)
        await tx.update(supplierApplications).set(set).where(eq(supplierApplications.id, app.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'onboarding.application.update',
        entityType: 'supplier_application',
        entityId: app.id,
        summary: t`등록 신청서 수정 (${app.code})`,
        data: {
          company: input.company ? Object.keys(input.company) : null,
          bank: input.bank
            ? { bankName: input.bank.bankName, accountNo: maskAccount(input.bank.accountNo) }
            : null,
          categoryIds: input.categoryIds ?? null,
        },
      });
      const [fresh] = await tx.select().from(supplierApplications).where(eq(supplierApplications.id, app.id));
      return this.detail(tx, fresh!);
    });
  }

  async submitMyApplication(actor: Actor): Promise<ApplicationDetail> {
    const supplierId = this.ownSupplier(actor);
    return this.db.transaction(async (tx) => {
      const app = await this.latestApplication(tx, supplierId, true);
      if (!app) throw notFound(t`등록 신청서`, supplierId);
      if (!EDITABLE.includes(app.status)) {
        throw invalidState(t`${APPLICATION_STATUS_LABELS[app.status]} 상태에서는 제출할 수 없습니다`);
      }
      const current = await this.detail(tx, app);
      const missing = current.checklist.filter((c) => !c.ok && c.key !== 'docs_verified');
      if (missing.length) {
        throw new DomainError(
          'VALIDATION',
          t`제출 전에 완료해야 합니다: ${missing.map((m) => m.label).join(', ')}`,
          {
            missing: missing.map((m) => m.key),
          },
        );
      }
      const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId)).for('update');
      if (s?.status === 'prospect')
        await tx.update(suppliers).set({ status: 'pending' }).where(eq(suppliers.id, supplierId));
      await tx
        .update(supplierApplications)
        .set({
          status: 'submitted',
          submittedAt: new Date(),
          submitCount: app.submitCount + 1,
          history: [...app.history, { at: new Date().toISOString(), status: 'submitted', by: actor.name }],
        })
        .where(eq(supplierApplications.id, app.id));
      const inviter = await this.inviterEmail(tx, app.invitationId);
      if (inviter) {
        await queueMail(tx, {
          to: inviter,
          subject: () =>
            app.submitCount ? t`[등록 신청 재제출] ${s?.name ?? ''}` : t`[등록 신청 제출] ${s?.name ?? ''}`,
          body: () =>
            t`${s?.name ?? ''}이(가) 협력사 등록 신청서(${app.code})를 제출했습니다. Claude/ChatGPT에서 "협력사 등록 심사 목록 보여줘"로 확인하세요.`,
          relatedType: 'supplier_application',
          relatedId: app.id,
        });
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'onboarding.application.submit',
        entityType: 'supplier_application',
        entityId: app.id,
        summary: t`등록 신청서 제출 (${app.code})`,
      });
      const [fresh] = await tx.select().from(supplierApplications).where(eq(supplierApplications.id, app.id));
      return this.detail(tx, fresh!);
    });
  }

  // ---------------------------------------------------------------- review (buyer)

  async listApplications(input: {
    status?: ApplicationStatus[];
    query?: string;
    page: number;
    pageSize: number;
  }): Promise<Page<ApplicationSummary>> {
    const filters: SQL[] = [
      inArray(supplierApplications.status, input.status?.length ? input.status : ['submitted']),
    ];
    const q = input.query?.trim();
    if (q) {
      const digits = q.replace(/[^0-9]/g, '');
      filters.push(
        or(
          ilike(suppliers.name, `%${escapeLike(q)}%`),
          ilike(supplierApplications.code, `%${escapeLike(q)}%`),
          ...(digits.length >= 3 ? [sql`replace(${suppliers.bizRegNo}, '-', '') like ${`%${digits}%`}`] : []),
        )!,
      );
    }
    const where = and(...filters);
    const [rows, [total]] = await Promise.all([
      this.db
        .select({ app: supplierApplications, s: suppliers })
        .from(supplierApplications)
        .innerJoin(suppliers, eq(suppliers.id, supplierApplications.supplierId))
        .where(where)
        .orderBy(
          sql`${supplierApplications.submittedAt} asc nulls last`,
          desc(supplierApplications.updatedAt),
          desc(supplierApplications.id),
        )
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db
        .select({ n: count() })
        .from(supplierApplications)
        .innerJoin(suppliers, eq(suppliers.id, supplierApplications.supplierId))
        .where(where),
    ]);
    return {
      items: rows.map((r) => this.summary(r.app, r.s)),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async getApplication(ref: { applicationId?: string; supplierId?: string }) {
    let row: ApplicationRow | undefined;
    if (ref.applicationId) {
      [row] = await this.db
        .select()
        .from(supplierApplications)
        .where(eq(supplierApplications.id, ref.applicationId));
    } else if (ref.supplierId) {
      row = await this.latestApplication(this.db, ref.supplierId);
    }
    if (!row) throw notFound(t`등록 신청서`, ref.applicationId ?? ref.supplierId ?? '');
    return this.detail(this.db, row);
  }

  /**
   * approve: all required documents verified → supplier approved.
   * return: back to the supplier for corrections. reject: application closed, supplier back to prospect.
   */
  async decide(
    input: { applicationId: string; decision: 'approve' | 'return' | 'reject'; reason: string },
    actor: Actor,
  ) {
    if (input.decision !== 'return') requirePermission(actor, 'supplier:approve');
    return this.db.transaction(async (tx) => {
      const [app] = await tx
        .select()
        .from(supplierApplications)
        .where(eq(supplierApplications.id, input.applicationId))
        .for('update');
      if (!app) throw notFound(t`등록 신청서`, input.applicationId);
      if (app.status !== 'submitted') {
        throw invalidState(t`${APPLICATION_STATUS_LABELS[app.status]} 상태의 신청서는 심사할 수 없습니다`);
      }
      const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, app.supplierId)).for('update');
      if (!s) throw notFound(t`협력사`, app.supplierId);
      const status: ApplicationStatus =
        input.decision === 'approve' ? 'approved' : input.decision === 'return' ? 'returned' : 'rejected';
      if (input.decision === 'approve') {
        const detail = await this.detail(tx, app);
        const open = detail.checklist.filter((c) => !c.ok);
        if (open.length) {
          throw invalidState(t`승인 전에 완료해야 합니다: ${open.map((c) => c.label).join(', ')}`, {
            missing: open.map((c) => c.key),
          });
        }
        if (s.status !== 'pending') {
          throw invalidState(t`협력사가 심사중 상태가 아닙니다 (현재 ${SUPPLIER_STATUS_LABELS[s.status]})`);
        }
        await tx.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s.id));
      } else if (input.decision === 'reject' && s.status === 'pending') {
        await tx.update(suppliers).set({ status: 'prospect' }).where(eq(suppliers.id, s.id));
      }
      await tx
        .update(supplierApplications)
        .set({
          status,
          decisionReason: input.reason,
          reviewedBy: actor.userId,
          reviewedAt: new Date(),
          history: [
            ...app.history,
            { at: new Date().toISOString(), status, by: actor.name, reason: input.reason },
          ],
        })
        .where(eq(supplierApplications.id, app.id));
      const recipients = await tx
        .select({ email: users.email })
        .from(users)
        .where(and(eq(users.supplierId, s.id), eq(users.status, 'active')));
      const outcome = () =>
        input.decision === 'approve'
          ? t`승인되었습니다. 이제 견적 요청 등 거래에 참여할 수 있습니다.`
          : input.decision === 'return'
            ? t`보완 요청되었습니다. 포털에서 내용을 보완한 뒤 다시 제출해 주세요.`
            : t`반려되었습니다.`;
      for (const r of recipients) {
        await queueMail(tx, {
          to: r.email,
          subject: () => t`[협력사 등록 ${APPLICATION_STATUS_LABELS[status]}] ${s.name}`,
          body: () => t`${s.name}의 협력사 등록 신청(${app.code})이 ${outcome()}\n\n사유: ${input.reason}`,
          relatedType: 'supplier_application',
          relatedId: app.id,
        });
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: `onboarding.application.${input.decision}`,
        entityType: 'supplier_application',
        entityId: app.id,
        summary: t`등록 신청 ${APPLICATION_STATUS_LABELS[status]}: ${s.name} (${app.code})`,
        data: { reason: input.reason, supplierId: s.id },
      });
      if (input.decision === 'approve') {
        await appendAudit(tx, {
          ...actor.audit,
          action: 'supplier.status.change',
          entityType: 'supplier',
          entityId: s.id,
          summary: t`협력사 상태 변경: ${s.name} ${SUPPLIER_STATUS_LABELS[s.status]} → ${SUPPLIER_STATUS_LABELS.approved}`,
          data: { from: s.status, to: 'approved', reason: input.reason, application: app.code },
        });
      }
      const [fresh] = await tx.select().from(supplierApplications).where(eq(supplierApplications.id, app.id));
      return this.detail(tx, fresh!);
    });
  }

  /** Decrypted account number for a reviewer checking it against the bank statement. Audited. */
  async revealAccount(applicationId: string, actor: Actor): Promise<string | null> {
    requirePermission(actor, 'supplier:approve');
    return this.db.transaction(async (tx) => {
      const [app] = await tx
        .select()
        .from(supplierApplications)
        .where(eq(supplierApplications.id, applicationId));
      if (!app) throw notFound(t`등록 신청서`, applicationId);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'onboarding.bank_account.reveal',
        entityType: 'supplier_application',
        entityId: app.id,
        summary: t`계좌번호 조회 (${app.code})`,
      });
      return app.bankAccountEnc ? decryptField(this.options.fieldKey, app.bankAccountEnc) : null;
    });
  }

  // ---------------------------------------------------------------- views

  private async inviterEmail(tx: DbOrTx, invitationId: string | null) {
    if (!invitationId) return null;
    const [row] = await tx
      .select({ email: users.email })
      .from(supplierInvitations)
      .innerJoin(users, eq(users.id, supplierInvitations.invitedBy))
      .where(eq(supplierInvitations.id, invitationId));
    return row?.email ?? null;
  }

  private async supplierRef(tx: DbOrTx, id: string | null) {
    if (!id) return null;
    const [s] = await tx
      .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
      .from(suppliers)
      .where(eq(suppliers.id, id));
    return s ?? null;
  }

  private invitationView(
    row: InvitationRow,
    supplier: { id: string; code: string; name: string } | null,
  ): InvitationView {
    const status = invitationStatus(row);
    return {
      id: row.id,
      code: row.code,
      companyName: row.companyName,
      bizRegNo: row.bizRegNo,
      contactName: row.contactName,
      email: row.email,
      status,
      statusLabel: INVITATION_STATUS_LABELS[status],
      expiresAt: row.expiresAt.toISOString(),
      registeredAt: row.registeredAt?.toISOString() ?? null,
      supplier,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private summary(app: ApplicationRow, s: typeof suppliers.$inferSelect): ApplicationSummary {
    return {
      id: app.id,
      code: app.code,
      status: app.status,
      statusLabel: APPLICATION_STATUS_LABELS[app.status],
      supplier: {
        id: s.id,
        code: s.code,
        name: s.name,
        bizRegNo: s.bizRegNo,
        status: s.status,
        statusLabel: SUPPLIER_STATUS_LABELS[s.status],
      },
      submittedAt: app.submittedAt?.toISOString() ?? null,
      submitCount: app.submitCount,
      updatedAt: app.updatedAt.toISOString(),
    };
  }

  private async detail(db: DbOrTx, app: ApplicationRow): Promise<ApplicationDetail> {
    const [s] = await db.select().from(suppliers).where(eq(suppliers.id, app.supplierId));
    if (!s) throw notFound(t`협력사`, app.supplierId);
    const [contacts, categories, documents, invitation] = await Promise.all([
      db.select().from(supplierContacts).where(eq(supplierContacts.supplierId, s.id)),
      db
        .select({ id: itemCategories.id, code: itemCategories.code, name: itemCategories.name })
        .from(supplierCategories)
        .innerJoin(itemCategories, eq(itemCategories.id, supplierCategories.categoryId))
        .where(eq(supplierCategories.supplierId, s.id)),
      this.docs.currentForSupplier(s.id, db),
      app.invitationId
        ? db
            .select({ code: supplierInvitations.code, invitedBy: users.name })
            .from(supplierInvitations)
            .leftJoin(users, eq(users.id, supplierInvitations.invitedBy))
            .where(eq(supplierInvitations.id, app.invitationId))
            .then((r) => r[0] ?? null)
        : Promise.resolve(null),
    ]);
    const has = (type: string, statuses: string[]) =>
      documents.some((d) => d.docType === type && statuses.includes(d.status));
    const checklist = [
      { key: 'company', label: t`회사 기본정보 (대표자, 주소)`, ok: Boolean(s.ceoName && s.address) },
      { key: 'contact', label: t`담당자 1명 이상`, ok: contacts.length > 0 },
      { key: 'categories', label: t`공급 품목군 선택`, ok: categories.length > 0 },
      {
        key: 'bank',
        label: t`대금 지급 계좌`,
        ok: Boolean(app.bankAccountEnc && app.bankName && app.bankAccountHolder),
      },
      ...REQUIRED_ONBOARDING_DOCS.map((type) => ({
        key: `doc_${type}`,
        label: t`${SUPPLIER_DOC_TYPE_LABELS[type]} 제출`,
        ok: has(type, ['submitted', 'verified']),
      })),
      {
        key: 'docs_verified',
        label: t`필수 서류 확인 완료`,
        ok: REQUIRED_ONBOARDING_DOCS.every((type) => has(type, ['verified'])),
      },
    ];
    return {
      ...this.summary(app, s),
      company: {
        name: s.name,
        bizRegNo: s.bizRegNo,
        ceoName: s.ceoName,
        address: s.address,
        phone: s.phone,
        email: s.email,
        website: s.website,
      },
      contacts: contacts.map((c) => ({
        name: c.name,
        email: c.email,
        phone: c.phone,
        title: c.title,
        isPrimary: c.isPrimary,
      })),
      categories,
      bank: {
        bankName: app.bankName,
        accountHolder: app.bankAccountHolder,
        accountNoMasked: app.bankAccountMasked,
      },
      introduction: app.introduction,
      documents,
      checklist,
      decisionReason: app.decisionReason,
      reviewedAt: app.reviewedAt?.toISOString() ?? null,
      history: app.history.map((h) => ({
        ...h,
        statusLabel: APPLICATION_STATUS_LABELS[h.status as ApplicationStatus] ?? h.status,
      })),
      invitation,
    };
  }

  /** Counts for dashboards and the review queue badge. */
  async queueCounts() {
    const rows = await this.db
      .select({ status: supplierApplications.status, n: count() })
      .from(supplierApplications)
      .where(inArray(supplierApplications.status, OPEN_STATUSES))
      .groupBy(supplierApplications.status);
    return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<Record<ApplicationStatus, number>>;
  }
}
