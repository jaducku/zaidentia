import {
  auctions,
  type CostLine,
  type CostTotals,
  type Db,
  type DbOrTx,
  items,
  priceRecords,
  rfxAwards,
  rfxEvents,
  rfxLines,
  rfxQuoteLines,
  rfxQuotes,
  shouldCosts,
  suppliers,
  uoms,
  users,
} from '@zaidentia/db';
import {
  type Page,
  PRICE_SOURCE_LABELS,
  PRICE_STATE_LABELS,
  type PriceListInput,
  type PriceSetInput,
  type PriceSource,
  type PriceState,
  type ShouldCostSetInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, invalidState, notFound } from '../../platform/errors.js';
import { type Actor, requirePermission } from '../actor.js';
import { escapeLike } from '../masterdata/suppliers.service.js';
import { summarize } from './cost.js';

type PriceRow = typeof priceRecords.$inferSelect;

export interface PriceView {
  id: string;
  item: { id: string; code: string; name: string; spec: string | null };
  supplier: { id: string; code: string; name: string };
  currency: string;
  unitPrice: number;
  uom: string;
  minQty: number;
  validFrom: string;
  validTo: string | null;
  leadTimeDays: number | null;
  moq: number | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  state: PriceState;
  stateLabel: string;
  /** Days until validTo (current prices only). */
  daysToExpiry: number | null;
  source: PriceSource;
  sourceLabel: string;
  rfx: { id: string; code: string } | null;
  auction: { id: string; code: string } | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface ShouldCostView {
  id: string;
  item: { id: string; code: string; name: string };
  currency: string;
  total: number;
  totals: CostTotals;
  lines: CostLine[];
  basis: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** Today's date in the plant's time zone (prices are agreed by calendar day). */
export function today(tz = 'Asia/Seoul') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
}

export function addDays(isoDate: string, days: number) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const dayDiff = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function stateOf(r: PriceRow, asOf: string): PriceState {
  if (r.status === 'superseded') return 'superseded';
  if (r.status === 'cancelled') return 'cancelled';
  if (r.validFrom > asOf) return 'future';
  if (r.validTo && r.validTo < asOf) return 'expired';
  return 'current';
}

function stateFilter(state: PriceState, asOf: string): SQL {
  const active = eq(priceRecords.status, 'active');
  switch (state) {
    case 'current':
      return and(
        active,
        lte(priceRecords.validFrom, asOf),
        or(isNull(priceRecords.validTo), gte(priceRecords.validTo, asOf)),
      )!;
    case 'future':
      return and(active, gt(priceRecords.validFrom, asOf))!;
    case 'expired':
      return and(active, lt(priceRecords.validTo, asOf))!;
    default:
      return eq(priceRecords.status, state);
  }
}

export interface PriceValues {
  itemId: string;
  supplierId: string;
  currency: string;
  unitPrice: number;
  uom: string;
  minQty: number;
  validFrom: string;
  validTo: string | null;
  leadTimeDays?: number | null;
  moq?: number | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  source: PriceSource;
  rfxId?: string | null;
  rfxAwardId?: string | null;
  auctionId?: string | null;
  reason: string;
}

/**
 * Price master (ADR-0010): agreed unit prices by item × supplier × currency × quantity tier with
 * validity dates. Awards write prices automatically; buyers add or end them with a reason.
 */
export class PriceService {
  constructor(private readonly db: Db) {}

  async list(input: PriceListInput, actor: Actor): Promise<Page<PriceView> & { asOf: string }> {
    requirePermission(actor, 'price:read');
    const asOf = input.asOf ?? today();
    const filters: SQL[] = [];
    const states = input.states?.length ? input.states : (['current', 'future'] as PriceState[]);
    filters.push(or(...states.map((s) => stateFilter(s, asOf)))!);
    if (input.itemId) filters.push(eq(priceRecords.itemId, input.itemId));
    if (input.itemCode) filters.push(eq(items.code, input.itemCode));
    if (input.supplierId) filters.push(eq(priceRecords.supplierId, input.supplierId));
    if (input.supplierCode) filters.push(eq(suppliers.code, input.supplierCode));
    if (input.currency) filters.push(eq(priceRecords.currency, input.currency.toUpperCase()));
    if (input.expiringWithinDays) {
      filters.push(
        stateFilter('current', asOf),
        lte(priceRecords.validTo, addDays(asOf, input.expiringWithinDays)),
      );
    }
    const q = input.query?.trim();
    if (q) {
      const like = `%${escapeLike(q)}%`;
      filters.push(or(ilike(items.code, like), ilike(items.name, like), ilike(suppliers.name, like))!);
    }
    const where = and(...filters);
    const base = () =>
      this.db
        .select({
          p: priceRecords,
          i: itemCols,
          s: supplierCols,
          rfxCode: rfxEvents.code,
          auctionCode: auctions.code,
          by: users.name,
        })
        .from(priceRecords)
        .innerJoin(items, eq(items.id, priceRecords.itemId))
        .innerJoin(suppliers, eq(suppliers.id, priceRecords.supplierId))
        .leftJoin(rfxEvents, eq(rfxEvents.id, priceRecords.rfxId))
        .leftJoin(auctions, eq(auctions.id, priceRecords.auctionId))
        .leftJoin(users, eq(users.id, priceRecords.createdBy));
    const [rows, totals] = await Promise.all([
      base()
        .where(where)
        .orderBy(
          asc(items.code),
          asc(suppliers.name),
          asc(priceRecords.minQty),
          desc(priceRecords.validFrom),
          asc(priceRecords.id),
        )
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db
        .select({ total: count() })
        .from(priceRecords)
        .innerJoin(items, eq(items.id, priceRecords.itemId))
        .innerJoin(suppliers, eq(suppliers.id, priceRecords.supplierId))
        .where(where),
    ]);
    return {
      items: rows.map((r) => toView(r, asOf)),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
      asOf,
    };
  }

  async get(id: string, actor: Actor, db: DbOrTx = this.db): Promise<PriceView> {
    requirePermission(actor, 'price:read');
    const [r] = await db
      .select({
        p: priceRecords,
        i: itemCols,
        s: supplierCols,
        rfxCode: rfxEvents.code,
        auctionCode: auctions.code,
        by: users.name,
      })
      .from(priceRecords)
      .innerJoin(items, eq(items.id, priceRecords.itemId))
      .innerJoin(suppliers, eq(suppliers.id, priceRecords.supplierId))
      .leftJoin(rfxEvents, eq(rfxEvents.id, priceRecords.rfxId))
      .leftJoin(auctions, eq(auctions.id, priceRecords.auctionId))
      .leftJoin(users, eq(users.id, priceRecords.createdBy))
      .where(eq(priceRecords.id, id));
    if (!r) throw notFound(t`단가`, id);
    return toView(r, today());
  }

  async set(input: PriceSetInput, actor: Actor): Promise<PriceView> {
    requirePermission(actor, 'price:write');
    return this.db.transaction(async (tx) => {
      const item = await resolveItem(tx, input.itemId, input.itemCode);
      const supplier = await resolveSupplier(tx, input.supplierId, input.supplierCode);
      const uom = input.uom ?? item.uom;
      const [unit] = await tx.select({ code: uoms.code }).from(uoms).where(eq(uoms.code, uom));
      if (!unit) throw new DomainError('VALIDATION', t`등록되지 않은 단위입니다: ${uom}`);
      const id = await this.apply(
        tx,
        {
          itemId: item.id,
          supplierId: supplier.id,
          currency: input.currency.toUpperCase(),
          unitPrice: input.unitPrice,
          uom,
          minQty: input.minQty,
          validFrom: input.validFrom,
          validTo: input.validTo ?? null,
          leadTimeDays: input.leadTimeDays ?? null,
          moq: input.moq ?? null,
          paymentTerms: input.paymentTerms ?? null,
          deliveryTerms: input.deliveryTerms ?? null,
          source: 'manual',
          reason: input.reason,
        },
        actor,
      );
      return this.get(id, actor, tx);
    });
  }

  /**
   * Inserts a price and closes the overlapping prices of the same item × supplier × currency ×
   * tier: an earlier open price ends the day before; prices starting inside the new range are
   * superseded. Runs inside the caller's transaction.
   */
  async apply(tx: DbOrTx, v: PriceValues, actor: Actor): Promise<string> {
    const [item] = await tx
      .select({ code: items.code, name: items.name })
      .from(items)
      .where(eq(items.id, v.itemId));
    const [sup] = await tx
      .select({ name: suppliers.name })
      .from(suppliers)
      .where(eq(suppliers.id, v.supplierId));
    const existing = await tx
      .select()
      .from(priceRecords)
      .where(
        and(
          eq(priceRecords.itemId, v.itemId),
          eq(priceRecords.supplierId, v.supplierId),
          eq(priceRecords.currency, v.currency),
          eq(priceRecords.minQty, v.minQty),
          eq(priceRecords.status, 'active'),
        ),
      )
      .for('update');
    let closed = 0;
    let superseded = 0;
    for (const r of existing) {
      if (r.validFrom >= v.validFrom) {
        if (!v.validTo || r.validFrom <= v.validTo) {
          await tx.update(priceRecords).set({ status: 'superseded' }).where(eq(priceRecords.id, r.id));
          superseded++;
        }
      } else if (!r.validTo || r.validTo >= v.validFrom) {
        await tx
          .update(priceRecords)
          .set({ validTo: addDays(v.validFrom, -1) })
          .where(eq(priceRecords.id, r.id));
        closed++;
      }
    }
    const [row] = await tx
      .insert(priceRecords)
      .values({ ...v, createdBy: actor.userId })
      .returning({ id: priceRecords.id });
    const detail = `${item?.code} ${item?.name} / ${sup?.name}: ${v.unitPrice.toLocaleString(intlLocale())} ${v.currency}${v.minQty ? t` (${v.minQty} 이상)` : ''}, ${v.validFrom}~${v.validTo ?? ''}`;
    await appendAudit(tx, {
      ...actor.audit,
      action: 'price.set',
      entityType: 'price',
      entityId: row!.id,
      summary: v.source === 'rfx' ? t`단가 반영 ${detail}` : t`단가 등록 ${detail}`,
      data: { reason: v.reason, source: v.source, closed, superseded },
    });
    return row!.id;
  }

  async end(input: { priceId: string; validTo: string; reason: string }, actor: Actor): Promise<PriceView> {
    requirePermission(actor, 'price:write');
    return this.db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(priceRecords)
        .where(eq(priceRecords.id, input.priceId))
        .for('update');
      if (!r) throw notFound(t`단가`, input.priceId);
      if (r.status !== 'active') throw invalidState(t`이미 대체되었거나 취소된 단가입니다.`);
      if (r.validTo && r.validTo < input.validTo)
        throw invalidState(t`이미 ${r.validTo}에 종료되는 단가입니다.`);
      // Ending before it starts withdraws it.
      const cancel = input.validTo < r.validFrom;
      await tx
        .update(priceRecords)
        .set(cancel ? { status: 'cancelled' } : { validTo: input.validTo })
        .where(eq(priceRecords.id, r.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: cancel ? 'price.cancel' : 'price.end',
        entityType: 'price',
        entityId: r.id,
        summary: cancel ? t`단가 취소` : t`단가 종료일 ${input.validTo}`,
        data: { reason: input.reason, previousValidTo: r.validTo },
      });
      return this.get(r.id, actor, tx);
    });
  }

  /** Writes the prices of an approved RFx award (called from the approval transaction). */
  async recordFromAward(tx: DbOrTx, rfxId: string, approvalRequestId: string, actor: Actor) {
    const rows = await tx
      .select({
        award: rfxAwards,
        itemId: rfxLines.itemId,
        uom: rfxLines.uom,
        moq: rfxQuoteLines.moq,
        quoteTerms: rfxQuotes.paymentTerms,
        rfxCode: rfxEvents.code,
        rfxTerms: rfxEvents.paymentTerms,
        delivery: rfxEvents.deliveryTerms,
      })
      .from(rfxAwards)
      .innerJoin(rfxLines, eq(rfxLines.id, rfxAwards.rfxLineId))
      .innerJoin(rfxQuoteLines, eq(rfxQuoteLines.id, rfxAwards.quoteLineId))
      .innerJoin(rfxQuotes, eq(rfxQuotes.id, rfxQuoteLines.quoteId))
      .innerJoin(rfxEvents, eq(rfxEvents.id, rfxAwards.rfxId))
      .where(and(eq(rfxAwards.rfxId, rfxId), eq(rfxAwards.approvalRequestId, approvalRequestId)));
    const from = today();
    for (const r of rows) {
      await this.apply(
        tx,
        {
          itemId: r.itemId,
          supplierId: r.award.supplierId,
          currency: r.award.currency,
          unitPrice: r.award.unitPrice,
          uom: r.uom,
          minQty: 0,
          validFrom: from,
          validTo: null,
          leadTimeDays: r.award.leadTimeDays,
          moq: r.moq,
          paymentTerms: r.quoteTerms ?? r.rfxTerms,
          deliveryTerms: r.delivery,
          source: 'rfx',
          rfxId,
          rfxAwardId: r.award.id,
          reason: t`${r.rfxCode} 낙찰`,
        },
        actor,
      );
    }
    return rows.length;
  }

  /** Lowest current base-tier price per item, for comparisons. */
  async currentLowest(db: DbOrTx, itemIds: string[], currency: string) {
    const out = new Map<
      string,
      { unitPrice: number; supplierId: string; supplierName: string; validFrom: string }
    >();
    if (!itemIds.length) return out;
    const rows = await db
      .select({ p: priceRecords, name: suppliers.name })
      .from(priceRecords)
      .innerJoin(suppliers, eq(suppliers.id, priceRecords.supplierId))
      .where(
        and(
          inArray(priceRecords.itemId, itemIds),
          eq(priceRecords.currency, currency),
          eq(priceRecords.minQty, 0),
          stateFilter('current', today()),
        ),
      )
      .orderBy(asc(priceRecords.unitPrice));
    for (const { p, name } of rows) {
      if (!out.has(p.itemId)) {
        out.set(p.itemId, {
          unitPrice: p.unitPrice,
          supplierId: p.supplierId,
          supplierName: name,
          validFrom: p.validFrom,
        });
      }
    }
    return out;
  }

  /** The supplier's own agreed prices (portal). */
  async portalList(actor: Actor) {
    if (!actor.supplierId) throw new DomainError('FORBIDDEN', t`협력사 사용자만 이용할 수 있습니다.`);
    const asOf = today();
    const rows = await this.db
      .select({
        p: priceRecords,
        i: itemCols,
        s: supplierCols,
        rfxCode: rfxEvents.code,
        auctionCode: auctions.code,
        by: sql<null>`null`,
      })
      .from(priceRecords)
      .innerJoin(items, eq(items.id, priceRecords.itemId))
      .innerJoin(suppliers, eq(suppliers.id, priceRecords.supplierId))
      .leftJoin(rfxEvents, eq(rfxEvents.id, priceRecords.rfxId))
      .leftJoin(auctions, eq(auctions.id, priceRecords.auctionId))
      .where(
        and(
          eq(priceRecords.supplierId, actor.supplierId),
          ne(priceRecords.status, 'cancelled'),
          ne(priceRecords.status, 'superseded'),
          or(isNull(priceRecords.validTo), gte(priceRecords.validTo, addDays(asOf, -365))),
        ),
      )
      .orderBy(asc(items.code), asc(priceRecords.minQty), desc(priceRecords.validFrom));
    // Internal notes (reason, who entered it) are not shown to suppliers.
    return rows.map((r) => {
      const { reason: _r, createdBy: _c, ...v } = toView(r, asOf);
      return v;
    });
  }

  // ---------------------------------------------------------------- should-cost

  async setShouldCost(input: ShouldCostSetInput, actor: Actor): Promise<ShouldCostView> {
    requirePermission(actor, 'price:write');
    return this.db.transaction(async (tx) => {
      const item = await resolveItem(tx, input.itemId, input.itemCode);
      const b = summarize(input.lines);
      const [row] = await tx
        .insert(shouldCosts)
        .values({
          itemId: item.id,
          currency: input.currency.toUpperCase(),
          total: b.total,
          totals: b.totals,
          lines: b.lines,
          basis: input.basis ?? null,
          createdBy: actor.userId,
        })
        .returning();
      await appendAudit(tx, {
        ...actor.audit,
        action: 'should_cost.set',
        entityType: 'item',
        entityId: item.id,
        summary: t`적정 원가 등록 ${item.code} ${item.name}: ${b.total.toLocaleString(intlLocale())} ${row!.currency}`,
        data: { totals: b.totals },
      });
      return (await this.shouldCostOf(item.id, actor, tx))!;
    });
  }

  async shouldCostOf(itemId: string, actor: Actor, db: DbOrTx = this.db): Promise<ShouldCostView | null> {
    requirePermission(actor, 'price:read');
    const [r] = await db
      .select({ s: shouldCosts, i: { id: items.id, code: items.code, name: items.name }, by: users.name })
      .from(shouldCosts)
      .innerJoin(items, eq(items.id, shouldCosts.itemId))
      .leftJoin(users, eq(users.id, shouldCosts.createdBy))
      .where(eq(shouldCosts.itemId, itemId))
      .orderBy(desc(shouldCosts.createdAt))
      .limit(1);
    return r ? shouldCostView(r) : null;
  }

  async resolveItemId(itemId: string | undefined, itemCode: string | undefined) {
    return (await resolveItem(this.db, itemId, itemCode, false)).id;
  }

  /** Latest should-cost per item in the currency (for RFx comparison). */
  async latestShouldCosts(db: DbOrTx, itemIds: string[], currency: string) {
    const out = new Map<
      string,
      { total: number; totals: CostTotals; lines: CostLine[]; basis: string | null }
    >();
    if (!itemIds.length) return out;
    const rows = await db
      .select()
      .from(shouldCosts)
      .where(and(inArray(shouldCosts.itemId, itemIds), eq(shouldCosts.currency, currency)))
      .orderBy(desc(shouldCosts.createdAt));
    for (const r of rows) {
      if (!out.has(r.itemId))
        out.set(r.itemId, { total: r.total, totals: r.totals, lines: r.lines, basis: r.basis });
    }
    return out;
  }
}

const itemCols = { id: items.id, code: items.code, name: items.name, spec: items.spec };
const supplierCols = { id: suppliers.id, code: suppliers.code, name: suppliers.name };

function toView(
  r: {
    p: PriceRow;
    i: PriceView['item'];
    s: PriceView['supplier'];
    rfxCode: string | null;
    auctionCode: string | null;
    by: string | null;
  },
  asOf: string,
): PriceView {
  const { p } = r;
  const state = stateOf(p, asOf);
  return {
    id: p.id,
    item: r.i,
    supplier: r.s,
    currency: p.currency,
    unitPrice: p.unitPrice,
    uom: p.uom,
    minQty: p.minQty,
    validFrom: p.validFrom,
    validTo: p.validTo,
    leadTimeDays: p.leadTimeDays,
    moq: p.moq,
    paymentTerms: p.paymentTerms,
    deliveryTerms: p.deliveryTerms,
    state,
    stateLabel: PRICE_STATE_LABELS[state],
    daysToExpiry: state === 'current' && p.validTo ? dayDiff(asOf, p.validTo) : null,
    source: p.source,
    sourceLabel: PRICE_SOURCE_LABELS[p.source],
    rfx: p.rfxId && r.rfxCode ? { id: p.rfxId, code: r.rfxCode } : null,
    auction: p.auctionId && r.auctionCode ? { id: p.auctionId, code: r.auctionCode } : null,
    reason: p.reason,
    createdBy: r.by,
    createdAt: p.createdAt.toISOString(),
  };
}

function shouldCostView(r: {
  s: typeof shouldCosts.$inferSelect;
  i: ShouldCostView['item'];
  by: string | null;
}): ShouldCostView {
  return {
    id: r.s.id,
    item: r.i,
    currency: r.s.currency,
    total: r.s.total,
    totals: r.s.totals,
    lines: r.s.lines,
    basis: r.s.basis,
    createdBy: r.by,
    createdAt: r.s.createdAt.toISOString(),
  };
}

async function resolveItem(
  db: DbOrTx,
  itemId: string | undefined,
  itemCode: string | undefined,
  activeOnly = true,
) {
  const [item] = await db
    .select({ id: items.id, code: items.code, name: items.name, uom: items.uom, status: items.status })
    .from(items)
    .where(itemId ? eq(items.id, itemId) : eq(items.code, itemCode ?? ''));
  if (!item) throw notFound(t`품목`, itemId ?? itemCode ?? '');
  if (activeOnly && item.status !== 'active')
    throw new DomainError('VALIDATION', t`사용 중지된 품목입니다: ${item.code}`);
  return item;
}

async function resolveSupplier(db: DbOrTx, supplierId: string | undefined, supplierCode: string | undefined) {
  const [s] = await db
    .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name, status: suppliers.status })
    .from(suppliers)
    .where(supplierId ? eq(suppliers.id, supplierId) : eq(suppliers.code, supplierCode ?? ''));
  if (!s) throw notFound(t`협력사`, supplierId ?? supplierCode ?? '');
  if (s.status === 'blocked')
    throw new DomainError('VALIDATION', t`거래불가 협력사에는 단가를 등록할 수 없습니다: ${s.name}`);
  return s;
}
