import { avlEntries, type Db, type DbOrTx, itemCategories, items, suppliers } from '@zaidentia/db';
import {
  AVL_STATUS_LABELS,
  type AvlListInput,
  type AvlStatus,
  type AvlUpsertInput,
  SUPPLIER_STATUS_LABELS,
  type SupplierStatus,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, eq, ilike, inArray, isNotNull, ne, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, invalidState, notFound } from '../../platform/errors.js';
import { type Actor, requirePermission } from '../actor.js';

export interface AvlEntryView {
  id: string;
  /** item: maintained for the item itself; category: inherited from the item's category. */
  scope: 'item' | 'category';
  supplier: { id: string; code: string; name: string; status: SupplierStatus; statusLabel: string };
  item: { id: string; code: string; name: string } | null;
  category: { id: string; code: string; name: string } | null;
  status: AvlStatus;
  statusLabel: string;
  /** Approved/conditional AVL entry of a supplier that is itself approved: may be ordered from. */
  usable: boolean;
  priority: number;
  sharePct: number | null;
  supplierPartNo: string | null;
  leadTimeDays: number | null;
  moq: number | null;
  validFrom: string | null;
  validTo: string | null;
  note: string | null;
  statusReason: string | null;
  approvedAt: string | null;
  updatedAt: string;
}

export type SourcingRisk = 'none' | 'single' | 'multi';

export interface ItemCoverage {
  itemId: string;
  usableCount: number;
  candidateCount: number;
  risk: SourcingRisk;
  suppliers: Array<{
    id: string;
    name: string;
    code: string;
    status: AvlStatus;
    sharePct: number | null;
    usable: boolean;
  }>;
}

const USABLE: AvlStatus[] = ['approved', 'conditional'];

export class AvlService {
  constructor(private readonly db: Db) {}

  private select(db: DbOrTx = this.db) {
    return db
      .select({
        e: avlEntries,
        supplier: {
          id: suppliers.id,
          code: suppliers.code,
          name: suppliers.name,
          status: suppliers.status,
        },
        item: { id: items.id, code: items.code, name: items.name },
        category: { id: itemCategories.id, code: itemCategories.code, name: itemCategories.name },
      })
      .from(avlEntries)
      .innerJoin(suppliers, eq(suppliers.id, avlEntries.supplierId))
      .leftJoin(items, eq(items.id, avlEntries.itemId))
      .leftJoin(itemCategories, eq(itemCategories.id, avlEntries.categoryId));
  }

  private toView(r: Awaited<ReturnType<AvlService['select']>>[number]): AvlEntryView {
    const { e } = r;
    return {
      id: e.id,
      scope: e.itemId ? 'item' : 'category',
      supplier: { ...r.supplier, statusLabel: SUPPLIER_STATUS_LABELS[r.supplier.status] },
      item: r.item?.id ? r.item : null,
      category: r.category?.id ? r.category : null,
      status: e.status,
      statusLabel: AVL_STATUS_LABELS[e.status],
      usable:
        USABLE.includes(e.status) && r.supplier.status === 'approved' && isValidToday(e.validFrom, e.validTo),
      priority: e.priority,
      sharePct: e.sharePct,
      supplierPartNo: e.supplierPartNo,
      leadTimeDays: e.leadTimeDays,
      moq: e.moq,
      validFrom: e.validFrom,
      validTo: e.validTo,
      note: e.note,
      statusReason: e.statusReason,
      approvedAt: e.approvedAt?.toISOString() ?? null,
      updatedAt: e.updatedAt.toISOString(),
    };
  }

  private async resolveItemId(input: { itemId?: string | undefined; itemCode?: string | undefined }) {
    if (input.itemId) return input.itemId;
    if (!input.itemCode) return undefined;
    const [row] = await this.db.select({ id: items.id }).from(items).where(eq(items.code, input.itemCode));
    if (!row) throw notFound(t`품목`, input.itemCode);
    return row.id;
  }

  /** Category of the item and its ancestors (nearest first). */
  private async categoryChain(itemIds: string[]): Promise<Map<string, string[]>> {
    if (!itemIds.length) return new Map();
    const rows = await this.db.execute<{ item_id: string; category_id: string; depth: number }>(sql`
      with recursive chain as (
        select i.id as item_id, c.id as category_id, c.parent_id, 0 as depth
        from ${items} i join ${itemCategories} c on c.id = i.category_id
        where i.id in (${sql.join(
          itemIds.map((id) => sql`${id}`),
          sql`, `,
        )})
        union all
        select ch.item_id, c.id, c.parent_id, ch.depth + 1
        from chain ch join ${itemCategories} c on c.id = ch.parent_id
        where ch.depth < 10
      )
      select item_id, category_id, depth from chain order by item_id, depth`);
    const map = new Map<string, string[]>();
    for (const r of rows) map.set(r.item_id, [...(map.get(r.item_id) ?? []), r.category_id]);
    return map;
  }

  /**
   * AVL of an item including entries inherited from its categories (an item-level entry of
   * the same supplier wins), or the entries of a category or a supplier.
   */
  /**
   * The AVL of one item, category or supplier, or every entry. Always one page of it: a caller
   * that reads on by `page` must get other rows, whichever of the four it asked for.
   */
  async list(input: AvlListInput): Promise<{
    target: Record<string, unknown>;
    entries: AvlEntryView[];
    page: number;
    pageSize: number;
    total: number;
    /** Over the whole AVL of an item, category or supplier, not only the page shown. */
    summary?: { usable: number; sharePct: number };
  }> {
    const statusFilter: SQL[] = input.status?.length ? [inArray(avlEntries.status, input.status)] : [];
    const itemId = await this.resolveItemId(input);
    if (!itemId && !input.categoryId && !input.supplierId) return this.listAll(input, statusFilter);
    let entries: AvlEntryView[];
    let target: Record<string, unknown>;
    if (itemId) {
      const [item] = await this.db
        .select({ id: items.id, code: items.code, name: items.name, categoryId: items.categoryId })
        .from(items)
        .where(eq(items.id, itemId));
      if (!item) throw notFound(t`품목`, itemId);
      const chain = (await this.categoryChain([itemId])).get(itemId) ?? [];
      const own = (await this.select().where(and(eq(avlEntries.itemId, itemId), ...statusFilter))).map((r) =>
        this.toView(r),
      );
      const inherited = chain.length
        ? (await this.select().where(and(inArray(avlEntries.categoryId, chain), ...statusFilter)))
            .map((r) => this.toView(r))
            .filter((e) => !own.some((o) => o.supplier.id === e.supplier.id))
        : [];
      entries = [...own, ...dedupeBySupplier(inherited, chain)];
      target = { kind: 'item', item };
    } else if (input.categoryId) {
      const [category] = await this.db
        .select({ id: itemCategories.id, code: itemCategories.code, name: itemCategories.name })
        .from(itemCategories)
        .where(eq(itemCategories.id, input.categoryId));
      if (!category) throw notFound(t`품목군`, input.categoryId);
      entries = (
        await this.select().where(and(eq(avlEntries.categoryId, input.categoryId), ...statusFilter))
      ).map((r) => this.toView(r));
      target = { kind: 'category', category };
    } else {
      const [supplier] = await this.db
        .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
        .from(suppliers)
        .where(eq(suppliers.id, input.supplierId!));
      if (!supplier) throw notFound(t`협력사`, input.supplierId!);
      entries = (await this.select().where(and(eq(avlEntries.supplierId, supplier.id), ...statusFilter))).map(
        (r) => this.toView(r),
      );
      target = { kind: 'supplier', supplier };
    }
    // The id last: without it, entries that tie could change places between two pages.
    const targetCode = (e: AvlEntryView) => e.item?.code ?? e.category?.code ?? '';
    entries.sort(
      (a, b) =>
        Number(b.usable) - Number(a.usable) ||
        a.priority - b.priority ||
        a.supplier.name.localeCompare(b.supplier.name, 'ko') ||
        targetCode(a).localeCompare(targetCode(b)) ||
        a.id.localeCompare(b.id),
    );
    const usable = entries.filter((e) => e.usable);
    const start = (input.page - 1) * input.pageSize;
    return {
      target,
      entries: entries.slice(start, start + input.pageSize),
      page: input.page,
      pageSize: input.pageSize,
      total: entries.length,
      summary: {
        usable: usable.length,
        // Shares are kept per item; an entry inherited from the category has none of its own.
        sharePct: usable.reduce((sum, e) => sum + (e.scope === 'item' ? (e.sharePct ?? 0) : 0), 0),
      },
    };
  }

  /** Every AVL entry (item and category level), searchable and paged: the list a detail opens from. */
  private async listAll(input: AvlListInput, statusFilter: SQL[]) {
    const where: SQL[] = [...statusFilter];
    if (input.q) {
      const q = `%${input.q}%`;
      where.push(
        or(
          ilike(suppliers.name, q),
          ilike(suppliers.code, q),
          ilike(items.name, q),
          ilike(items.code, q),
          ilike(itemCategories.name, q),
          ilike(itemCategories.code, q),
        )!,
      );
    }
    const cond = where.length ? and(...where) : undefined;
    const [total] = await this.db
      .select({ n: count() })
      .from(avlEntries)
      .innerJoin(suppliers, eq(suppliers.id, avlEntries.supplierId))
      .leftJoin(items, eq(items.id, avlEntries.itemId))
      .leftJoin(itemCategories, eq(itemCategories.id, avlEntries.categoryId))
      .where(cond);
    const rows = await this.select()
      .where(cond)
      .orderBy(
        sql`coalesce(${items.code}, ${itemCategories.code})`,
        asc(avlEntries.priority),
        asc(suppliers.name),
        asc(avlEntries.id),
      )
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      target: { kind: 'all' },
      entries: rows.map((r) => this.toView(r)),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async get(id: string, db: DbOrTx = this.db): Promise<AvlEntryView> {
    const [row] = await this.select(db).where(eq(avlEntries.id, id)).limit(1);
    if (!row) throw notFound('AVL', id);
    return this.toView(row);
  }

  /** Adds a supplier to an item's or category's AVL (as a candidate), or updates its terms. */
  async upsert(input: AvlUpsertInput, actor: Actor): Promise<AvlEntryView> {
    const itemId = await this.resolveItemId(input);
    return this.db.transaction(async (tx) => {
      const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId)).limit(1);
      if (!supplier) throw notFound(t`협력사`, input.supplierId);
      if (supplier.status === 'blocked') {
        throw invalidState(t`거래불가 협력사(${supplier.name})는 AVL에 올릴 수 없습니다.`);
      }
      if (itemId) {
        const [it] = await tx.select({ id: items.id }).from(items).where(eq(items.id, itemId));
        if (!it) throw notFound(t`품목`, itemId);
      } else {
        const [c] = await tx
          .select({ id: itemCategories.id })
          .from(itemCategories)
          .where(eq(itemCategories.id, input.categoryId!));
        if (!c) throw notFound(t`품목군`, input.categoryId!);
      }
      await lockTarget(tx, itemId, input.categoryId);
      const targetCond = itemId
        ? eq(avlEntries.itemId, itemId)
        : eq(avlEntries.categoryId, input.categoryId!);
      const [existing] = await tx
        .select()
        .from(avlEntries)
        .where(and(targetCond, eq(avlEntries.supplierId, supplier.id)))
        .limit(1);
      const { supplierId: _s, itemId: _i, itemCode: _c, categoryId: _cat, ...terms } = input;
      const fields = Object.fromEntries(Object.entries(terms).filter(([, v]) => v !== undefined));
      if (fields.validFrom && fields.validTo && String(fields.validFrom) > String(fields.validTo)) {
        throw new DomainError('VALIDATION', t`유효 시작일이 종료일보다 늦습니다.`);
      }
      let id: string;
      if (existing) {
        if (USABLE.includes(existing.status) && fields.sharePct !== undefined) {
          await assertShare(tx, targetCond, existing.id, fields.sharePct as number | null);
        }
        await tx.update(avlEntries).set(fields).where(eq(avlEntries.id, existing.id));
        id = existing.id;
      } else {
        const [row] = await tx
          .insert(avlEntries)
          .values({
            supplierId: supplier.id,
            itemId: itemId ?? null,
            categoryId: itemId ? null : input.categoryId!,
            status: 'candidate',
            ...fields,
          })
          .returning({ id: avlEntries.id });
        id = row!.id;
      }
      const view = await this.get(id, tx);
      await appendAudit(tx, {
        ...actor.audit,
        action: existing ? 'avl.update' : 'avl.add',
        entityType: 'avl',
        entityId: id,
        summary: existing
          ? t`AVL 수정: ${view.supplier.name} → ${view.item?.code ?? view.category?.name}`
          : t`AVL 등록: ${view.supplier.name} → ${view.item?.code ?? view.category?.name}`,
        data: {
          ...fields,
          supplierId: supplier.id,
          itemId: itemId ?? null,
          categoryId: input.categoryId ?? null,
        },
      });
      return view;
    });
  }

  /**
   * Status change with a reason. Approving (approved/conditional) or suspending needs
   * `supplier:approve`, and approval needs the supplier itself to be approved.
   */
  async changeStatus(id: string, status: AvlStatus, reason: string, actor: Actor): Promise<AvlEntryView> {
    if (status !== 'candidate') requirePermission(actor, 'supplier:approve');
    return this.db.transaction(async (tx) => {
      const [e] = await tx.select().from(avlEntries).where(eq(avlEntries.id, id)).for('update').limit(1);
      if (!e) throw notFound('AVL', id);
      if (e.status === status) return this.get(id, tx);
      const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, e.supplierId));
      if (USABLE.includes(status) && supplier?.status !== 'approved') {
        throw invalidState(
          t`협력사(${supplier?.name})가 승인 상태가 아니어서 AVL을 승인할 수 없습니다. 먼저 협력사를 승인하세요.`,
        );
      }
      await lockTarget(tx, e.itemId, e.categoryId);
      const targetCond = e.itemId
        ? eq(avlEntries.itemId, e.itemId)
        : eq(avlEntries.categoryId, e.categoryId!);
      if (USABLE.includes(status)) await assertShare(tx, targetCond, e.id, e.sharePct);
      await tx
        .update(avlEntries)
        .set({
          status,
          statusReason: reason,
          ...(USABLE.includes(status) ? { approvedAt: new Date(), approvedBy: actor.userId } : {}),
        })
        .where(eq(avlEntries.id, id));
      const view = await this.get(id, tx);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'avl.status',
        entityType: 'avl',
        entityId: id,
        summary: `AVL ${AVL_STATUS_LABELS[e.status]} → ${AVL_STATUS_LABELS[status]}: ${view.supplier.name} / ${view.item?.code ?? view.category?.name}`,
        data: { from: e.status, to: status, reason },
      });
      return view;
    });
  }

  /** Usable sources per item (item-level AVL, else inherited from categories). */
  async coverage(itemIds: string[]): Promise<Map<string, ItemCoverage>> {
    const ids = [...new Set(itemIds)];
    const chains = await this.categoryChain(ids);
    const allCats = [...new Set([...chains.values()].flat())];
    const rows = ids.length
      ? await this.select().where(
          allCats.length
            ? sql`(${inArray(avlEntries.itemId, ids)} or ${inArray(avlEntries.categoryId, allCats)})`
            : inArray(avlEntries.itemId, ids),
        )
      : [];
    const views = rows.map((r) => this.toView(r));
    const out = new Map<string, ItemCoverage>();
    for (const itemId of ids) {
      const chain = chains.get(itemId) ?? [];
      const own = views.filter((v) => v.item?.id === itemId);
      const inherited = dedupeBySupplier(
        views.filter((v) => v.category && chain.includes(v.category.id)),
        chain,
      ).filter((v) => !own.some((o) => o.supplier.id === v.supplier.id));
      const all = [...own, ...inherited].filter((v) => v.status !== 'suspended');
      const usable = all.filter((v) => v.usable);
      out.set(itemId, {
        itemId,
        usableCount: usable.length,
        candidateCount: all.filter((v) => !v.usable).length,
        risk: usable.length === 0 ? 'none' : usable.length === 1 ? 'single' : 'multi',
        suppliers: all
          .sort((a, b) => Number(b.usable) - Number(a.usable) || a.priority - b.priority)
          .map((v) => ({
            id: v.supplier.id,
            name: v.supplier.name,
            code: v.supplier.code,
            status: v.status,
            sharePct: v.sharePct,
            usable: v.usable,
          })),
      });
    }
    return out;
  }
}

/** Approved/conditional shares of one AVL target must not exceed 100 %. */
async function assertShare(tx: DbOrTx, targetCond: SQL, entryId: string, share: number | null) {
  if (share == null) return;
  const [row] = await tx
    .select({ total: sql<number>`coalesce(sum(${avlEntries.sharePct}), 0)::float8` })
    .from(avlEntries)
    .where(
      and(
        targetCond,
        ne(avlEntries.id, entryId),
        inArray(avlEntries.status, USABLE),
        isNotNull(avlEntries.sharePct),
      ),
    );
  const total = Number(row?.total ?? 0) + share;
  if (total > 100 + 1e-9) {
    throw new DomainError('VALIDATION', t`승인된 협력사 배분 비율 합계가 100%를 넘습니다 (${total}%).`);
  }
}

async function lockTarget(
  tx: DbOrTx,
  itemId: string | null | undefined,
  categoryId: string | null | undefined,
) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`avl:${itemId ?? categoryId}`}))`);
}

/** For inherited entries keep the nearest category's entry per supplier. */
function dedupeBySupplier(entries: AvlEntryView[], chain: string[]): AvlEntryView[] {
  const best = new Map<string, AvlEntryView>();
  for (const e of entries) {
    const cur = best.get(e.supplier.id);
    const rank = (x: AvlEntryView) => chain.indexOf(x.category?.id ?? '');
    if (!cur || rank(e) < rank(cur)) best.set(e.supplier.id, e);
  }
  return [...best.values()].sort((a, b) => a.priority - b.priority);
}

function isValidToday(from: string | null, to: string | null) {
  const d = new Date().toISOString().slice(0, 10);
  return (!from || from <= d) && (!to || to >= d);
}

/**
 * Records a part qualification (PPAP) on the item's AVL inside the caller's transaction:
 * approval makes the supplier an approved source, an interim approval a conditional one until
 * `validTo`. A suspended entry is left alone. Returns what happened, for the caller's message.
 */
export async function qualifyItemSource(
  tx: DbOrTx,
  v: {
    supplierId: string;
    itemId: string;
    status: 'approved' | 'conditional';
    validTo: string | null;
    reason: string;
    userId: string | null;
  },
): Promise<'added' | 'updated' | 'unchanged' | 'suspended' | 'share'> {
  await lockTarget(tx, v.itemId, null);
  const [e] = await tx
    .select()
    .from(avlEntries)
    .where(and(eq(avlEntries.itemId, v.itemId), eq(avlEntries.supplierId, v.supplierId)))
    .for('update')
    .limit(1);
  const set = {
    status: v.status,
    statusReason: v.reason,
    approvedAt: new Date(),
    approvedBy: v.userId,
    validTo: v.status === 'conditional' ? v.validTo : null,
  };
  if (!e) {
    await tx.insert(avlEntries).values({ supplierId: v.supplierId, itemId: v.itemId, ...set });
    return 'added';
  }
  if (e.status === 'suspended') return 'suspended';
  if (e.status === v.status && (e.validTo ?? null) === set.validTo) return 'unchanged';
  if (!USABLE.includes(e.status)) {
    try {
      await assertShare(tx, eq(avlEntries.itemId, v.itemId), e.id, e.sharePct);
    } catch {
      return 'share';
    }
  }
  // A full approval never downgrades an approved entry to conditional.
  if (e.status === 'approved' && v.status === 'conditional') return 'unchanged';
  await tx.update(avlEntries).set(set).where(eq(avlEntries.id, e.id));
  return 'updated';
}
