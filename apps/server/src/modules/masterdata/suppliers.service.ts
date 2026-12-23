import {
  type Db,
  type DbOrTx,
  itemCategories,
  supplierCategories,
  supplierContacts,
  suppliers,
} from '@zaidentia/db';
import {
  normalizeBizRegNo,
  type Page,
  SUPPLIER_STATUS_LABELS,
  type SupplierCreateInput,
  type SupplierSearchInput,
  type SupplierSelfProfileInput,
  type SupplierStatus,
  type SupplierUpdateInput,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, ilike, inArray, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { conflict, forbidden, invalidState, isUniqueViolation, notFound } from '../../platform/errors.js';
import { nextNumber } from '../../platform/numbering.js';
import type { Actor } from '../actor.js';

export type SupplierRow = typeof suppliers.$inferSelect;

export interface SupplierSummary {
  id: string;
  code: string;
  name: string;
  bizRegNo: string;
  status: SupplierStatus;
  statusLabel: string;
  grade: string | null;
  country: string;
  ceoName: string | null;
  updatedAt: string;
}

export interface SupplierDetail extends SupplierSummary {
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  currency: string;
  memo: string | null;
  createdAt: string;
  contacts: Array<{
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    title: string | null;
    isPrimary: boolean;
  }>;
  categories: Array<{ id: string; code: string; name: string }>;
}

/** Allowed status transitions (협력사 생애주기). */
const TRANSITIONS: Record<SupplierStatus, SupplierStatus[]> = {
  prospect: ['pending', 'blocked'],
  pending: ['approved', 'prospect', 'blocked'],
  approved: ['suspended', 'blocked'],
  suspended: ['approved', 'blocked'],
  blocked: ['prospect'],
};

function toSummary(row: SupplierRow): SupplierSummary {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    bizRegNo: row.bizRegNo,
    status: row.status,
    statusLabel: SUPPLIER_STATUS_LABELS[row.status],
    grade: row.grade,
    country: row.country,
    ceoName: row.ceoName,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class SupplierService {
  constructor(private readonly db: Db) {}

  async search(input: SupplierSearchInput): Promise<Page<SupplierSummary>> {
    const filters: SQL[] = [];
    if (input.status?.length) filters.push(inArray(suppliers.status, input.status));
    if (input.categoryId) {
      filters.push(
        sql`exists (select 1 from ${supplierCategories} sc where sc.supplier_id = ${suppliers.id} and sc.category_id = ${input.categoryId})`,
      );
    }
    const q = input.query?.trim();
    let rank: SQL | undefined;
    if (q) {
      const digits = q.replace(/[^0-9]/g, '');
      const conds: SQL[] = [
        ilike(suppliers.name, `%${escapeLike(q)}%`),
        ilike(suppliers.code, `%${escapeLike(q)}%`),
        sql`${suppliers.name} % ${q}`,
      ];
      const compact = q.replace(/\s+/g, '');
      if (compact !== q && compact.length >= 2) {
        // "서울 정밀" should find "서울정밀공업(주)": compare with whitespace removed on both sides.
        conds.push(sql`regexp_replace(${suppliers.name}, '\s', '', 'g') ilike ${`%${escapeLike(compact)}%`}`);
      }
      if (digits.length >= 3) conds.push(sql`replace(${suppliers.bizRegNo}, '-', '') like ${`%${digits}%`}`);
      filters.push(or(...conds)!);
      rank = sql`similarity(${suppliers.name}, ${q})`;
    }
    const where = filters.length ? and(...filters) : undefined;
    const offset = (input.page - 1) * input.pageSize;

    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(suppliers)
        .where(where)
        .orderBy(...(rank ? [desc(rank)] : []), asc(suppliers.name), asc(suppliers.id))
        .limit(input.pageSize)
        .offset(offset),
      this.db.select({ total: count() }).from(suppliers).where(where),
    ]);
    return {
      items: rows.map(toSummary),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  async get(id: string, db: DbOrTx = this.db): Promise<SupplierDetail> {
    const [row] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!row) throw notFound(t`협력사`, id);
    const [contacts, categories] = await Promise.all([
      db
        .select()
        .from(supplierContacts)
        .where(eq(supplierContacts.supplierId, id))
        .orderBy(desc(supplierContacts.isPrimary), asc(supplierContacts.name)),
      db
        .select({ id: itemCategories.id, code: itemCategories.code, name: itemCategories.name })
        .from(supplierCategories)
        .innerJoin(itemCategories, eq(itemCategories.id, supplierCategories.categoryId))
        .where(eq(supplierCategories.supplierId, id))
        .orderBy(asc(itemCategories.code)),
    ]);
    return {
      ...toSummary(row),
      address: row.address,
      phone: row.phone,
      email: row.email,
      website: row.website,
      currency: row.currency,
      memo: row.memo,
      createdAt: row.createdAt.toISOString(),
      contacts: contacts.map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        title: c.title,
        isPrimary: c.isPrimary,
      })),
      categories,
    };
  }

  /**
   * Similar suppliers by name or identical business registration number (duplicate check). Names
   * are compared without their legal form ("(주)", "주식회사", …) and spaces, which say nothing
   * about whether two companies are the same.
   */
  async findDuplicates(name: string, bizRegNo?: string, limit = 5) {
    const similarity = sql<number>`similarity(${bareName(sql`${suppliers.name}`)}, ${bareName(sql`${name}::text`)})`;
    const similar = sql`${similarity} >= 0.5`;
    const normalized = bizRegNo ? normalizeBizRegNo(bizRegNo) : undefined;
    const rows = await this.db
      .select({
        id: suppliers.id,
        code: suppliers.code,
        name: suppliers.name,
        bizRegNo: suppliers.bizRegNo,
        status: suppliers.status,
        similarity,
      })
      .from(suppliers)
      .where(normalized ? or(eq(suppliers.bizRegNo, normalized), similar) : similar)
      .orderBy(...(normalized ? [desc(eq(suppliers.bizRegNo, normalized))] : []), desc(similarity))
      .limit(limit);
    return rows.map((r) => ({ ...r, exactBizRegNo: normalized !== undefined && r.bizRegNo === normalized }));
  }

  /**
   * The check every conversational registration runs before it writes: the same business
   * registration number is always refused, a similar name only until a person confirmed that it
   * is another company (`allowSimilar`).
   */
  async assertNotDuplicate(input: { name: string; bizRegNo?: string; allowSimilar: boolean }) {
    const found = await this.findDuplicates(input.name, input.bizRegNo);
    const exact = found.find((c) => c.exactBizRegNo);
    if (exact) {
      throw conflict(
        t`이미 등록된 사업자등록번호입니다: ${exact.name} (${exact.code}, ${SUPPLIER_STATUS_LABELS[exact.status]})`,
        { supplierId: exact.id },
      );
    }
    if (found.length && !input.allowSimilar) {
      const list = found
        .map((c) => `${c.name} (${c.code}, ${c.bizRegNo}, ${SUPPLIER_STATUS_LABELS[c.status]})`)
        .join(', ');
      throw conflict(
        t`이름이 비슷한 협력사가 있어 진행하지 않았습니다: ${list}. 같은 회사인지 확인하고, 다른 회사이면 '비슷해도 진행'(allowSimilar)을 켜고 다시 실행하세요.`,
        { candidates: found.map((c) => c.id) },
      );
    }
  }

  async create(input: SupplierCreateInput, actor: Actor): Promise<SupplierDetail> {
    const bizRegNo = normalizeBizRegNo(input.bizRegNo);
    try {
      return await this.db.transaction(async (tx) => {
        const code = await nextNumber(tx, 'supplier', { prefix: 'SUP' });
        const [row] = await tx
          .insert(suppliers)
          .values({
            code,
            name: input.name,
            bizRegNo,
            ceoName: input.ceoName,
            country: input.country,
            address: input.address,
            phone: input.phone,
            email: input.email,
            website: input.website,
            currency: input.currency,
            memo: input.memo,
            status: 'prospect',
          })
          .returning();
        const supplier = row!;
        if (input.contacts.length) {
          const hasPrimary = input.contacts.some((c) => c.isPrimary);
          await tx.insert(supplierContacts).values(
            input.contacts.map((c, i) => ({
              supplierId: supplier.id,
              name: c.name,
              email: c.email,
              phone: c.phone,
              title: c.title,
              isPrimary: hasPrimary ? c.isPrimary : i === 0,
            })),
          );
        }
        if (input.categoryIds.length) {
          await tx
            .insert(supplierCategories)
            .values(input.categoryIds.map((categoryId) => ({ supplierId: supplier.id, categoryId })));
        }
        await appendAudit(tx, {
          ...actor.audit,
          action: 'supplier.create',
          entityType: 'supplier',
          entityId: supplier.id,
          summary: t`협력사 등록: ${supplier.name} (${supplier.code})`,
          data: { code, name: supplier.name, bizRegNo },
        });
        return this.get(supplier.id, tx);
      });
    } catch (err) {
      if (isUniqueViolation(err, 'suppliers_biz_reg_no_uq')) {
        throw conflict(t`이미 등록된 사업자등록번호입니다: ${bizRegNo}`, { bizRegNo });
      }
      throw err;
    }
  }

  async update(input: SupplierUpdateInput, actor: Actor): Promise<SupplierDetail> {
    const { id, categoryIds, ...fields } = input;
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).for('update');
      if (!before) throw notFound(t`협력사`, id);
      const changes = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      if (Object.keys(changes).length) {
        await tx.update(suppliers).set(changes).where(eq(suppliers.id, id));
      }
      if (categoryIds) {
        await tx.delete(supplierCategories).where(eq(supplierCategories.supplierId, id));
        if (categoryIds.length) {
          await tx
            .insert(supplierCategories)
            .values(categoryIds.map((categoryId) => ({ supplierId: id, categoryId })));
        }
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'supplier.update',
        entityType: 'supplier',
        entityId: id,
        summary: t`협력사 정보 수정: ${before.name}`,
        data: { changes, categoryIds: categoryIds ?? null },
      });
      return this.get(id, tx);
    });
  }

  /** Portal self-service: a supplier user maintains its own company's contact details. */
  async updateOwnProfile(input: SupplierSelfProfileInput, actor: Actor): Promise<SupplierDetail> {
    const id = actor.supplierId;
    if (!id) throw forbidden(t`협력사 사용자만 사용할 수 있습니다`);
    const { contacts, ...fields } = input;
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).for('update');
      if (!before) throw notFound(t`협력사`, id);
      const changes = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      if (Object.keys(changes).length) await tx.update(suppliers).set(changes).where(eq(suppliers.id, id));
      if (contacts) {
        await tx.delete(supplierContacts).where(eq(supplierContacts.supplierId, id));
        if (contacts.length)
          await tx.insert(supplierContacts).values(contacts.map((c) => ({ ...c, supplierId: id })));
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'supplier.self_update',
        entityType: 'supplier',
        entityId: id,
        summary: t`협력사 자체 정보 수정: ${before.name}`,
        data: { changes, contacts: contacts?.length ?? null },
      });
      return this.get(id, tx);
    });
  }

  async changeStatus(
    id: string,
    status: SupplierStatus,
    reason: string,
    actor: Actor,
  ): Promise<SupplierDetail> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).for('update');
      if (!before) throw notFound(t`협력사`, id);
      if (before.status === status) return this.get(id, tx);
      if (!TRANSITIONS[before.status].includes(status)) {
        throw invalidState(
          t`${SUPPLIER_STATUS_LABELS[before.status]} 상태에서 ${SUPPLIER_STATUS_LABELS[status]}(으)로 변경할 수 없습니다`,
          { from: before.status, to: status, allowed: TRANSITIONS[before.status] },
        );
      }
      await tx.update(suppliers).set({ status }).where(eq(suppliers.id, id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'supplier.status.change',
        entityType: 'supplier',
        entityId: id,
        summary: t`협력사 상태 변경: ${before.name} ${SUPPLIER_STATUS_LABELS[before.status]} → ${SUPPLIER_STATUS_LABELS[status]}`,
        data: { from: before.status, to: status, reason },
      });
      return this.get(id, tx);
    });
  }

  async statusCounts(): Promise<Record<SupplierStatus, number>> {
    const rows = await this.db
      .select({ status: suppliers.status, n: count() })
      .from(suppliers)
      .groupBy(suppliers.status);
    const out = { prospect: 0, pending: 0, approved: 0, suspended: 0, blocked: 0 };
    for (const r of rows) out[r.status] = r.n;
    return out;
  }
}

/** A company name without legal form, spaces and case, for similarity. */
function bareName(name: SQL): SQL {
  return sql`lower(regexp_replace(${name}, '\\(주\\)|㈜|주식회사|\\(유\\)|유한회사|\\s', '', 'g'))`; // i18n-ignore
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}
