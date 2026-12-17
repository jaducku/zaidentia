import { type Db, type DbOrTx, files, supplierDocuments, suppliers, users } from '@zaidentia/db';
import {
  DOC_REMINDER_DAYS,
  DOC_STATUS_LABELS,
  type DocStatus,
  type DocumentMetaInput,
  EXPIRING_DOC_TYPES,
  type Page,
  SUPPLIER_DOC_TYPE_LABELS,
  type SupplierDocType,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, eq, inArray, isNotNull, lte, ne, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import type { FileStore } from '../../platform/files.js';
import { queueMail } from '../../platform/mail.js';
import { type Actor, requirePermission } from '../actor.js';

type DocRow = typeof supplierDocuments.$inferSelect;
type FileRow = typeof files.$inferSelect;

/** Types where only one current document exists; a new upload supersedes the previous one. */
const MULTI_TYPES: readonly SupplierDocType[] = ['other_cert', 'other'];
const ACTIVE: DocStatus[] = ['submitted', 'verified'];

export interface DocumentView {
  id: string;
  supplier: { id: string; code: string; name: string };
  docType: SupplierDocType;
  docTypeLabel: string;
  title: string | null;
  certNo: string | null;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  daysToExpiry: number | null;
  expiry: 'none' | 'ok' | 'expiring' | 'expired';
  status: DocStatus;
  statusLabel: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  file: { id: string; name: string; size: number; contentType: string };
  uploadedAt: string;
}

export function todayIso(now = new Date()): string {
  // Business dates follow the install's local calendar (KST for Korean customers).
  const d = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** Reminder threshold reached for a document expiring in `daysLeft` days (0 = expired). */
export function reminderStageFor(daysLeft: number): number | null {
  if (daysLeft < 0) return 0;
  const hits = DOC_REMINDER_DAYS.filter((d) => daysLeft <= d);
  return hits.length ? Math.min(...hits) : null;
}

export class DocumentService {
  constructor(
    private readonly db: Db,
    private readonly store: FileStore,
  ) {}

  private view(
    row: DocRow,
    file: FileRow,
    s: { id: string; code: string; name: string },
    today = todayIso(),
  ): DocumentView {
    const days = row.expiresOn ? daysBetween(today, row.expiresOn) : null;
    return {
      id: row.id,
      supplier: { id: s.id, code: s.code, name: s.name },
      docType: row.docType as SupplierDocType,
      docTypeLabel: SUPPLIER_DOC_TYPE_LABELS[row.docType as SupplierDocType] ?? row.docType,
      title: row.title,
      certNo: row.certNo,
      issuer: row.issuer,
      issuedOn: row.issuedOn,
      expiresOn: row.expiresOn,
      daysToExpiry: days,
      expiry: days === null ? 'none' : days < 0 ? 'expired' : days <= 60 ? 'expiring' : 'ok',
      status: row.status,
      statusLabel: DOC_STATUS_LABELS[row.status],
      reviewNote: row.reviewNote,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      file: { id: file.id, name: file.originalName, size: file.size, contentType: file.contentType },
      uploadedAt: row.createdAt.toISOString(),
    };
  }

  private baseQuery(db: DbOrTx) {
    return db
      .select({
        d: supplierDocuments,
        f: files,
        s: { id: suppliers.id, code: suppliers.code, name: suppliers.name },
      })
      .from(supplierDocuments)
      .innerJoin(files, eq(files.id, supplierDocuments.fileId))
      .innerJoin(suppliers, eq(suppliers.id, supplierDocuments.supplierId));
  }

  async get(id: string, db: DbOrTx = this.db): Promise<DocumentView> {
    const [r] = await this.baseQuery(db).where(eq(supplierDocuments.id, id));
    if (!r) throw notFound(t`서류`, id);
    return this.view(r.d, r.f, r.s);
  }

  /** Current (non-superseded) documents of one supplier. */
  async currentForSupplier(supplierId: string, db: DbOrTx = this.db): Promise<DocumentView[]> {
    const rows = await this.baseQuery(db)
      .where(and(eq(supplierDocuments.supplierId, supplierId), ne(supplierDocuments.status, 'superseded')))
      .orderBy(asc(supplierDocuments.docType), asc(supplierDocuments.createdAt));
    return rows.map((r) => this.view(r.d, r.f, r.s));
  }

  async list(input: {
    supplierId?: string;
    docType?: SupplierDocType[];
    status?: DocStatus[];
    expiringWithinDays?: number;
    page: number;
    pageSize: number;
  }): Promise<Page<DocumentView>> {
    const filters: SQL[] = [];
    if (input.supplierId) filters.push(eq(supplierDocuments.supplierId, input.supplierId));
    if (input.docType?.length) filters.push(inArray(supplierDocuments.docType, input.docType));
    filters.push(
      input.status?.length
        ? inArray(supplierDocuments.status, input.status)
        : ne(supplierDocuments.status, 'superseded'),
    );
    if (input.expiringWithinDays !== undefined) {
      filters.push(isNotNull(supplierDocuments.expiresOn));
      filters.push(lte(supplierDocuments.expiresOn, sql`(current_date + ${input.expiringWithinDays}::int)`));
      if (!input.status?.length) filters.push(inArray(supplierDocuments.status, ACTIVE));
    }
    const where = and(...filters);
    const order =
      input.expiringWithinDays !== undefined
        ? [asc(supplierDocuments.expiresOn)]
        : [asc(suppliers.name), asc(supplierDocuments.docType)];
    const [rows, [total]] = await Promise.all([
      this.baseQuery(this.db)
        .where(where)
        .orderBy(...order, asc(supplierDocuments.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db
        .select({ n: count() })
        .from(supplierDocuments)
        .innerJoin(suppliers, eq(suppliers.id, supplierDocuments.supplierId))
        .where(where),
    ]);
    const today = todayIso();
    return {
      items: rows.map((r) => this.view(r.d, r.f, r.s, today)),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  /**
   * Stores an uploaded document. Suppliers upload for their own company; internal users
   * need supplier:write. A new document of a single-instance type supersedes the current one.
   */
  async upload(
    supplierId: string,
    meta: DocumentMetaInput,
    file: { data: Buffer; name: string },
    actor: Actor,
  ): Promise<DocumentView> {
    if (actor.supplierId) {
      if (actor.supplierId !== supplierId) throw forbidden(t`자기 회사의 서류만 올릴 수 있습니다`);
    } else {
      requirePermission(actor, 'supplier:write');
    }
    if (EXPIRING_DOC_TYPES.includes(meta.docType) && !meta.expiresOn) {
      throw new DomainError(
        'VALIDATION',
        t`${SUPPLIER_DOC_TYPE_LABELS[meta.docType]}는 유효기간 만료일이 필요합니다`,
      );
    }
    if (meta.expiresOn && meta.expiresOn < todayIso()) {
      throw new DomainError('VALIDATION', t`이미 만료된 서류입니다. 갱신된 서류를 올려 주세요`);
    }
    return this.db.transaction(async (tx) => {
      const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId));
      if (!s) throw notFound(t`협력사`, supplierId);
      if (s.status === 'blocked') throw invalidState(t`거래불가 협력사는 서류를 올릴 수 없습니다`);

      let replaced: DocRow[] = [];
      if (meta.replacesId) {
        const [prev] = await tx
          .select()
          .from(supplierDocuments)
          .where(and(eq(supplierDocuments.id, meta.replacesId), eq(supplierDocuments.supplierId, supplierId)))
          .for('update');
        if (!prev) throw notFound(t`갱신할 서류`, meta.replacesId);
        if (prev.docType !== meta.docType)
          throw new DomainError('VALIDATION', t`같은 종류의 서류만 갱신할 수 있습니다`);
        replaced = [prev];
      } else if (!MULTI_TYPES.includes(meta.docType)) {
        replaced = await tx
          .select()
          .from(supplierDocuments)
          .where(
            and(
              eq(supplierDocuments.supplierId, supplierId),
              eq(supplierDocuments.docType, meta.docType),
              ne(supplierDocuments.status, 'superseded'),
            ),
          )
          .for('update');
      }
      const stored = await this.store.put(tx, { data: file.data, name: file.name, uploadedBy: actor.userId });
      const [row] = await tx
        .insert(supplierDocuments)
        .values({
          supplierId,
          docType: meta.docType,
          title: meta.title,
          certNo: meta.certNo,
          issuer: meta.issuer,
          issuedOn: meta.issuedOn,
          expiresOn: meta.expiresOn,
          fileId: stored.id,
          uploadedBy: actor.userId,
          supersedesId: replaced[0]?.id,
        })
        .returning();
      if (replaced.length) {
        await tx
          .update(supplierDocuments)
          .set({ status: 'superseded' })
          .where(
            inArray(
              supplierDocuments.id,
              replaced.map((r) => r.id),
            ),
          );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'supplier.document.upload',
        entityType: 'supplier_document',
        entityId: row!.id,
        summary: t`서류 등록: ${s.name} ${SUPPLIER_DOC_TYPE_LABELS[meta.docType]}${replaced.length ? t` (갱신)` : ''}`,
        data: {
          supplierId,
          docType: meta.docType,
          expiresOn: meta.expiresOn ?? null,
          file: { name: stored.originalName, size: stored.size, sha256: stored.sha256 },
          supersedes: replaced.map((r) => r.id),
        },
      });
      return this.view(row!, stored, s);
    });
  }

  async review(input: { documentId: string; decision: 'verify' | 'reject'; note?: string }, actor: Actor) {
    requirePermission(actor, 'supplier:write');
    if (input.decision === 'reject' && !input.note?.trim()) {
      throw new DomainError('VALIDATION', t`반려 사유를 입력하세요`);
    }
    return this.db.transaction(async (tx) => {
      const [doc] = await tx
        .select()
        .from(supplierDocuments)
        .where(eq(supplierDocuments.id, input.documentId))
        .for('update');
      if (!doc) throw notFound(t`서류`, input.documentId);
      if (doc.status === 'superseded') throw invalidState(t`이전 버전 서류는 심사할 수 없습니다`);
      const status: DocStatus = input.decision === 'verify' ? 'verified' : 'rejected';
      await tx
        .update(supplierDocuments)
        .set({ status, reviewNote: input.note ?? null, reviewedBy: actor.userId, reviewedAt: new Date() })
        .where(eq(supplierDocuments.id, doc.id));
      const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, doc.supplierId));
      const docLabel = () => SUPPLIER_DOC_TYPE_LABELS[doc.docType as SupplierDocType] ?? doc.docType;
      const label = docLabel();
      if (status === 'rejected') {
        for (const r of await this.supplierRecipients(tx, doc.supplierId)) {
          await queueMail(tx, {
            to: r,
            subject: () => t`[서류 반려] ${docLabel()}`,
            body: () =>
              t`${s?.name ?? ''}에서 제출한 ${docLabel()}이(가) 반려되었습니다.\n\n사유: ${input.note}\n\n협력사 포털에서 서류를 다시 올려 주세요.`,
            relatedType: 'supplier_document',
            relatedId: doc.id,
          });
        }
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: `supplier.document.${input.decision}`,
        entityType: 'supplier_document',
        entityId: doc.id,
        summary: t`서류 ${DOC_STATUS_LABELS[status]}: ${s?.name ?? ''} ${label}`,
        data: { note: input.note ?? null, supplierId: doc.supplierId },
      });
      return this.get(doc.id, tx);
    });
  }

  /** File of a document, for a supplier user (own company only) or an internal reader. */
  async openFile(documentId: string, actor: Actor) {
    const [doc] = await this.db.select().from(supplierDocuments).where(eq(supplierDocuments.id, documentId));
    if (!doc) throw notFound(t`서류`, documentId);
    if (actor.supplierId) {
      if (actor.supplierId !== doc.supplierId) throw notFound(t`서류`, documentId);
    } else {
      requirePermission(actor, 'supplier:read');
    }
    return this.store.read(this.db, doc.fileId);
  }

  readFile(fileId: string) {
    return this.store.read(this.db, fileId);
  }

  private async supplierRecipients(tx: DbOrTx, supplierId: string) {
    const rows = await tx
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.supplierId, supplierId), eq(users.status, 'active')));
    return rows.map((r) => r.email);
  }

  /**
   * Daily: remind suppliers of certificates expiring within 60/30/7 days and of expired ones.
   * Each threshold is sent once per document (tracked in reminderStage).
   */
  async sendExpiryReminders(today = todayIso()): Promise<{ reminded: number }> {
    const rows = await this.db
      .select({
        d: supplierDocuments,
        s: { id: suppliers.id, name: suppliers.name, status: suppliers.status },
      })
      .from(supplierDocuments)
      .innerJoin(suppliers, eq(suppliers.id, supplierDocuments.supplierId))
      .where(
        and(
          inArray(supplierDocuments.status, ACTIVE),
          isNotNull(supplierDocuments.expiresOn),
          lte(supplierDocuments.expiresOn, sql`(${today}::date + ${Math.max(...DOC_REMINDER_DAYS)}::int)`),
          inArray(suppliers.status, ['pending', 'approved', 'suspended']),
        ),
      );
    let reminded = 0;
    for (const { d, s } of rows) {
      const days = daysBetween(today, d.expiresOn!);
      const stage = reminderStageFor(days);
      if (stage === null || (d.reminderStage !== null && d.reminderStage <= stage)) continue;
      await this.db.transaction(async (tx) => {
        // Rendered in each recipient's language (this runs in a background job).
        const label = () => SUPPLIER_DOC_TYPE_LABELS[d.docType as SupplierDocType] ?? d.docType;
        const what = () =>
          stage === 0 ? t`${d.expiresOn}에 만료되었습니다` : t`${d.expiresOn}에 만료됩니다 (${days}일 남음)`;
        for (const to of await this.supplierRecipients(tx, s.id)) {
          await queueMail(tx, {
            to,
            subject: () => (stage === 0 ? t`[서류 만료] ${label()}` : t`[서류 만료 예정] ${label()}`),
            body: () =>
              t`${s.name}의 ${label()}${d.certNo ? ` (${d.certNo})` : ''}이(가) ${what()}.\n협력사 포털의 '서류' 메뉴에서 갱신된 서류를 올려 주세요.`,
            relatedType: 'supplier_document',
            relatedId: d.id,
          });
        }
        await tx
          .update(supplierDocuments)
          .set({ reminderStage: stage })
          .where(eq(supplierDocuments.id, d.id));
      });
      reminded++;
    }
    return { reminded };
  }
}
