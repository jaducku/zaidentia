import { type Db, type DbOrTx, itemCategories, items, uoms } from '@zaidentia/db';
import {
  ITEM_TYPE_LABELS,
  type ItemCreateInput,
  type ItemSearchInput,
  type ItemType,
  type ItemUpdateInput,
  type Page,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { conflict, DomainError, isUniqueViolation, notFound } from '../../platform/errors.js';
import { nextNumber } from '../../platform/numbering.js';
import type { Actor } from '../actor.js';
import { escapeLike } from './suppliers.service.js';

export interface ItemSummary {
  id: string;
  code: string;
  name: string;
  spec: string | null;
  itemType: ItemType;
  itemTypeLabel: string;
  uom: string;
  categoryId: string | null;
  categoryName: string | null;
  status: string;
  drawingNo: string | null;
  makerName: string | null;
  makerPartNo: string | null;
}

export class ItemService {
  constructor(private readonly db: Db) {}

  private baseSelect(db: DbOrTx = this.db) {
    return db
      .select({
        id: items.id,
        code: items.code,
        name: items.name,
        spec: items.spec,
        itemType: items.itemType,
        uom: items.uom,
        categoryId: items.categoryId,
        categoryName: itemCategories.name,
        status: items.status,
        drawingNo: items.drawingNo,
        makerName: items.makerName,
        makerPartNo: items.makerPartNo,
      })
      .from(items)
      .leftJoin(itemCategories, eq(itemCategories.id, items.categoryId));
  }

  async search(input: ItemSearchInput): Promise<Page<ItemSummary>> {
    const filters: SQL[] = [];
    if (input.itemType?.length) filters.push(inArray(items.itemType, input.itemType));
    if (input.categoryId) filters.push(eq(items.categoryId, input.categoryId));
    const q = input.query?.trim();
    let rank: SQL | undefined;
    if (q) {
      const like = `%${escapeLike(q)}%`;
      filters.push(
        or(
          ilike(items.name, like),
          ilike(items.code, like),
          ilike(items.spec, like),
          ilike(items.drawingNo, like),
          ilike(items.makerPartNo, like),
          sql`${items.name} % ${q}`,
        )!,
      );
      rank = sql`greatest(similarity(${items.name}, ${q}), similarity(coalesce(${items.spec}, ''), ${q}))`;
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, totals] = await Promise.all([
      this.baseSelect()
        .where(where)
        .orderBy(...(rank ? [desc(rank)] : []), asc(items.code), asc(items.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(items).where(where),
    ]);
    return {
      items: rows.map((r) => ({ ...r, itemTypeLabel: ITEM_TYPE_LABELS[r.itemType] })),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  /** An item by id or by code. */
  async getByRef(ref: string): Promise<ItemSummary & { attributes: unknown }> {
    if (/^[0-9a-f-]{36}$/i.test(ref)) return this.get(ref);
    const [row] = await this.db
      .select({ id: items.id })
      .from(items)
      .where(eq(items.code, ref.toUpperCase()))
      .limit(1);
    if (!row) throw notFound(t`품목`, ref);
    return this.get(row.id);
  }

  async get(id: string, db: DbOrTx = this.db): Promise<ItemSummary & { attributes: unknown }> {
    const [row] = await this.baseSelect(db).where(eq(items.id, id)).limit(1);
    if (!row) throw notFound(t`품목`, id);
    const [attrs] = await db.select({ attributes: items.attributes }).from(items).where(eq(items.id, id));
    return { ...row, itemTypeLabel: ITEM_TYPE_LABELS[row.itemType], attributes: attrs?.attributes ?? {} };
  }

  /**
   * Existing items that look like the one to register. `same`: same name and spec, drawing number,
   * or manufacturer part number. Otherwise only the name is similar, which is normal for sizes of
   * one part.
   */
  async findDuplicates(
    input: Pick<ItemCreateInput, 'name' | 'spec' | 'drawingNo' | 'makerName' | 'makerPartNo'>,
    limit = 5,
  ) {
    const bare = (v: SQL) => sql`lower(regexp_replace(coalesce(${v}, ''), '\\s', '', 'g'))`;
    const equal = (column: SQL, value: string) => sql`${bare(column)} = ${bare(sql`${value}::text`)}`;
    const conds: SQL[] = [
      and(equal(sql`${items.name}`, input.name), equal(sql`${items.spec}`, input.spec ?? ''))!,
    ];
    if (input.drawingNo) conds.push(equal(sql`${items.drawingNo}`, input.drawingNo));
    if (input.makerPartNo) {
      const part = equal(sql`${items.makerPartNo}`, input.makerPartNo);
      conds.push(
        input.makerName
          ? and(part, or(isNull(items.makerName), equal(sql`${items.makerName}`, input.makerName)))!
          : part,
      );
    }
    const same = sql<boolean>`(${or(...conds)!})`;
    const similarity = sql<number>`similarity(${items.name}, ${input.name})`;
    return this.db
      .select({ id: items.id, code: items.code, name: items.name, spec: items.spec, same })
      .from(items)
      .where(or(same, sql`${similarity} >= 0.5`))
      .orderBy(desc(same), desc(similarity), asc(items.code))
      .limit(limit);
  }

  async create(input: ItemCreateInput, actor: Actor) {
    try {
      return await this.db.transaction(async (tx) => {
        const [uom] = await tx.select().from(uoms).where(eq(uoms.code, input.uom)).limit(1);
        if (!uom) throw new DomainError('VALIDATION', t`등록되지 않은 단위입니다: ${input.uom}`);
        const code =
          input.code ??
          (await nextNumber(tx, `item:${input.itemType}`, { prefix: itemPrefix(input.itemType), pad: 7 }));
        const [row] = await tx
          .insert(items)
          .values({
            code,
            name: input.name,
            spec: input.spec,
            itemType: input.itemType,
            categoryId: input.categoryId,
            uom: input.uom,
            drawingNo: input.drawingNo,
            makerName: input.makerName,
            makerPartNo: input.makerPartNo,
            attributes: input.attributes,
          })
          .returning({ id: items.id });
        await appendAudit(tx, {
          ...actor.audit,
          action: 'item.create',
          entityType: 'item',
          entityId: row!.id,
          summary: t`품목 등록: ${input.name} (${code})`,
          data: { code, name: input.name, itemType: input.itemType },
        });
        return this.get(row!.id, tx);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(t`이미 사용 중인 품목코드입니다: ${input.code}`);
      throw err;
    }
  }

  /**
   * Updates descriptive fields. Type and unit are fixed once an item exists: BOM lines, prices
   * and orders are quantified in that unit.
   */
  async update(input: ItemUpdateInput, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(items).where(eq(items.id, input.id)).for('update').limit(1);
      if (!current) throw notFound(t`품목`, input.id);
      const { id, ...fields } = input;
      if (fields.categoryId) {
        const [cat] = await tx
          .select({ id: itemCategories.id })
          .from(itemCategories)
          .where(eq(itemCategories.id, fields.categoryId))
          .limit(1);
        if (!cat) throw notFound(t`품목군`, fields.categoryId);
      }
      const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      const changed = Object.keys(set).filter(
        (k) => (current as Record<string, unknown>)[k] !== (set as Record<string, unknown>)[k],
      );
      if (changed.length) {
        await tx
          .update(items)
          .set({ ...set, updatedAt: new Date() })
          .where(eq(items.id, id));
        await appendAudit(tx, {
          ...actor.audit,
          action: 'item.update',
          entityType: 'item',
          entityId: id,
          summary: t`품목 수정: ${current.code} (${changed.join(', ')})`,
          data: Object.fromEntries(changed.map((k) => [k, (set as Record<string, unknown>)[k]])),
        });
      }
      return this.get(id, tx);
    });
  }

  async listCategories() {
    return this.db
      .select({
        id: itemCategories.id,
        code: itemCategories.code,
        name: itemCategories.name,
        parentId: itemCategories.parentId,
        level: itemCategories.level,
      })
      .from(itemCategories)
      .where(eq(itemCategories.active, true))
      .orderBy(asc(itemCategories.code));
  }

  async listUoms() {
    return this.db.select().from(uoms).where(eq(uoms.active, true)).orderBy(asc(uoms.code));
  }
}

export function itemPrefix(type: ItemType): string {
  return { raw: 'RM', component: 'CP', semi: 'SA', finished: 'FG', service: 'SV', mro: 'MR' }[type];
}
