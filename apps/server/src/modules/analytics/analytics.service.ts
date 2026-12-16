import {
  auctionBids,
  auctionLines,
  auctions,
  currencies,
  type Db,
  type DbOrTx,
  exchangeRates,
  goodsReceiptLines,
  goodsReceipts,
  inspectionLots,
  itemCategories,
  items,
  ncrs,
  poLines,
  priceRecords,
  purchaseOrders,
  rfxAwards,
  rfxEvents,
  rfxLines,
  rfxQuoteLines,
  rfxQuotes,
  suppliers,
  users,
} from '@zaidentia/db';
import {
  type AnalyticsDeliveryInput,
  type AnalyticsOverviewInput,
  type AnalyticsQualityInput,
  type AnalyticsSavingsInput,
  type AnalyticsSpendInput,
  type AnalyticsSupplierInput,
  BASE_CURRENCY,
  type FxRateSetInput,
  KPI_TARGETS,
  NCR_DEFECT_TYPE_LABELS,
  type NcrDefectType,
  type PerformanceDimension,
  PO_OTD_GRACE_DAYS,
  PO_SOURCE_LABELS,
  SAVINGS_BASELINE_LABELS,
  SAVINGS_TYPE_LABELS,
  type SavingsBaseline,
  type SavingsType,
  SPEND_BASIS_LABELS,
  SPEND_DIMENSION_LABELS,
  type SpendBasis,
  type SpendDimension,
} from '@zaidentia/shared';
import { intlLocale, t, tr } from '@zaidentia/shared/i18n';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, notFound } from '../../platform/errors.js';
import { type Actor, requirePermission } from '../actor.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';
import {
  type AbcClass,
  change,
  monthStart,
  monthsOf,
  type Period,
  ppmOf,
  priorPeriod,
  rankRows,
  rate,
  resolvePeriod,
  round1,
  won,
} from './cube.js';

export interface Ref {
  id: string;
  code: string;
  name: string;
}

/** Won per unit of `currency` in force on `day` (1 for the base currency, null without a rate). */
function rateSql(currency: AnyPgColumn | SQL, day: SQL | AnyPgColumn) {
  return sql<string | null>`case when ${currency} = ${BASE_CURRENCY} then 1 else (
    select r.rate from exchange_rates r
    where r.currency = ${currency} and r.valid_from <= ${day}
    order by r.valid_from desc limit 1) end`;
}

const seoulDay = (ts: AnyPgColumn) => sql`(${ts} at time zone 'Asia/Seoul')::date`;
const ymd = (d: SQL | AnyPgColumn) => sql<string>`to_char(${d}, 'YYYY-MM-DD')`;
const between = (d: SQL | AnyPgColumn, p: Period) => sql`${d} between ${p.from} and ${p.to}`;
const LIVE_PO = ['issued', 'confirmed', 'closed'] as const;

/** One order line (ordered basis) or one receipt line (received basis). */
interface Fact {
  poId: string;
  supplierId: string;
  itemId: string;
  categoryId: string | null;
  ownerId: string | null;
  source: 'manual' | 'rfx' | 'auction';
  currency: string;
  day: string;
  qty: number;
  amount: number;
  /** Amount in the base currency; null when no exchange rate applies. */
  base: number | null;
  contracted: boolean;
}

interface Filters {
  supplierId?: string;
  itemId?: string;
  categoryIds?: string[];
  refs: { supplier?: Ref; item?: Ref; category?: Ref };
}

interface Category {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
}

interface Lookups {
  suppliers: Map<string, Ref>;
  items: Map<string, Ref & { uom: string; categoryId: string | null }>;
  users: Map<string, string>;
  categories: Map<string, Category>;
}

type Dimension = SpendDimension | PerformanceDimension;

export interface SpendRow {
  key: string;
  code: string | null;
  name: string;
  amount: number;
  prior: number | null;
  change: number | null;
  lines: number;
  orders: number;
  suppliers: number;
  contractedShare: number | null;
  share: number;
  cumShare: number;
  abc: AbcClass | null;
  qty?: number;
  uom?: string;
  avgPrice?: number | null;
  children?: SpendRow[];
}

export interface SavingsEntry {
  event: 'rfx' | 'auction';
  eventId: string;
  eventCode: string;
  title: string;
  awardedOn: string;
  supplier: Ref;
  item: Ref & { uom: string };
  qty: number;
  currency: string;
  awardPrice: number;
  baselinePrice: number | null;
  baseline: SavingsBaseline | null;
  baselineLabel: string | null;
  type: SavingsType | null;
  typeLabel: string | null;
  /** In the base currency (null without an exchange rate). */
  awarded: number | null;
  savings: number | null;
  pct: number | null;
}

export interface PerfRow {
  key: string;
  code: string | null;
  name: string;
  /** Delivery: due lines measured (on time + late) and the result. */
  measured: number;
  onTime: number;
  late: number;
  pending: number;
  otd: number | null;
  avgDaysLate: number | null;
}

export interface QualityRow {
  key: string;
  code: string | null;
  name: string;
  received: number;
  rejected: number;
  ppm: number | null;
  lots: number;
  lotsAccepted: number;
  lar: number | null;
  ncrs: number;
  claims: number;
}

/**
 * Spend, savings, delivery and quality analytics (ADR-0017). Read-only: every figure is computed
 * from the orders, receipts, awards, inspections and NCRs at request time, in the base currency.
 */
export class AnalyticsService {
  constructor(private readonly db: Db) {}

  // ================================================================ overview

  async overview(input: AnalyticsOverviewInput, actor: Actor) {
    requirePermission(actor, 'analytics:read');
    const p = resolvePeriod(input);
    const canSpend = actor.permissions.has('analytics:spend');
    const f: Filters = { refs: {} };
    const months = monthsOf(p);

    let spend = null;
    let savings = null;
    if (canSpend) {
      const facts = await this.facts(this.db, 'ordered', p, f);
      const priorFacts = await this.facts(this.db, 'ordered', priorPeriod(p), f);
      const lk = await this.lookups(this.db, facts);
      const total = sumBase(facts);
      const prior = sumBase(priorFacts);
      spend = {
        total: won(total),
        prior: won(prior),
        change: change(total, prior),
        orders: new Set(facts.map((x) => x.poId)).size,
        suppliers: new Set(facts.map((x) => x.supplierId)).size,
        contractedShare: rate(sumBase(facts.filter((x) => x.contracted)), total),
        months: months.map((m) => ({
          month: m,
          amount: won(sumBase(facts.filter((x) => x.day.startsWith(m)))),
        })),
        topSuppliers: this.rows(facts, priorFacts, 'supplier', lk, total, 5),
        topCategories: this.rows(facts, priorFacts, 'category', lk, total, 5),
        unconverted: unconverted(facts),
      };
      const s = await this.sourcingSavings(this.db, p, f);
      const effect = await this.priceEffect(this.db, p, f, facts);
      savings = { ...savingsTotals(s), priceEffect: effect.effect, priceIndex: effect.priceIndex };
    }

    const lines = await this.dueLines(this.db, p, f);
    const delivery = perfTotals(lines);
    const overdue = await this.overdueLines(this.db, f, 1000);
    const q = await this.qualityFacts(this.db, p, f);
    const quality = qualityTotals(q);
    return {
      period: p,
      prior: priorPeriod(p),
      currency: BASE_CURRENCY,
      can: { spend: canSpend },
      targets: KPI_TARGETS,
      spend,
      savings,
      delivery: {
        ...delivery,
        overdue: overdue.length,
        months: months.map((m) => ({ month: m, ...perfTotals(lines.filter((l) => l.due.startsWith(m))) })),
      },
      quality: {
        ...quality,
        months: months.map((m) => ({ month: m, ...qualityTotals(sliceQuality(q, m)) })),
      },
    };
  }

  // ================================================================ spend

  async spend(input: AnalyticsSpendInput, actor: Actor) {
    requirePermission(actor, 'analytics:spend');
    const p = resolvePeriod(input);
    const f = await this.filters(this.db, input);
    const all = await this.facts(this.db, input.basis, p, f);
    const priorAll = await this.facts(this.db, input.basis, priorPeriod(p), f);
    const pick = (xs: Fact[]) =>
      input.contracted === undefined ? xs : xs.filter((x) => x.contracted === input.contracted);
    const facts = pick(all);
    const priorFacts = pick(priorAll);
    const lk = await this.lookups(this.db, [...facts, ...priorFacts]);
    const total = sumBase(facts);
    const prior = sumBase(priorFacts);
    const rows = this.rows(facts, priorFacts, input.by, lk, total, input.top, input.split);
    return {
      period: p,
      prior: priorPeriod(p),
      currency: BASE_CURRENCY,
      basis: input.basis,
      basisLabel: SPEND_BASIS_LABELS[input.basis],
      by: input.by,
      byLabel: SPEND_DIMENSION_LABELS[input.by],
      split: input.split ?? null,
      splitLabel: input.split ? SPEND_DIMENSION_LABELS[input.split] : null,
      filters: f.refs,
      contracted: input.contracted ?? null,
      total: won(total),
      priorTotal: won(prior),
      change: change(total, prior),
      lines: facts.length,
      orders: new Set(facts.map((x) => x.poId)).size,
      suppliers: new Set(facts.map((x) => x.supplierId)).size,
      contractedShare: rate(sumBase(facts.filter((x) => x.contracted)), total),
      rows,
      months: monthsOf(p).map((m) => ({
        month: m,
        amount: won(sumBase(facts.filter((x) => x.day.startsWith(m)))),
      })),
      unconverted: unconverted(facts),
    };
  }

  /** Groups facts by a dimension, ranks them and (optionally) splits each row by a second one. */
  private rows(
    facts: Fact[],
    priorFacts: Fact[],
    by: SpendDimension,
    lk: Lookups,
    total: number,
    top: number,
    split?: SpendDimension,
  ): SpendRow[] {
    const groups = groupBy(facts, (x) => keyOf(by, x, lk));
    const priorGroups = groupBy(priorFacts, (x) => keyOf(by, x, lk));
    const build = (key: string, xs: Fact[], prior: Fact[] | undefined): SpendRow => {
      const amount = sumBase(xs);
      const priorAmount = prior ? sumBase(prior) : 0;
      const label = labelOf(by, key, lk);
      const row: SpendRow = {
        key,
        ...label,
        amount: won(amount),
        prior: won(priorAmount),
        change: change(amount, priorAmount),
        lines: xs.length,
        orders: new Set(xs.map((x) => x.poId)).size,
        suppliers: new Set(xs.map((x) => x.supplierId)).size,
        contractedShare: rate(sumBase(xs.filter((x) => x.contracted)), amount),
        share: 0,
        cumShare: 0,
        abc: null,
      };
      if (by === 'item') {
        const it = lk.items.get(key);
        const qty = xs.reduce((a, x) => a + x.qty, 0);
        row.qty = qty;
        row.uom = it?.uom;
        row.avgPrice = qty > 0 ? Math.round((amount / qty) * 100) / 100 : null;
      }
      return row;
    };

    if (by === 'month') {
      const keys = [...new Set([...groups.keys()])].sort();
      return keys.map((k) => {
        const r = build(k, groups.get(k) ?? [], priorGroups.get(k));
        r.share = total ? round1((r.amount / total) * 100) : 0;
        if (split) r.children = this.rows(groups.get(k) ?? [], [], split, lk, r.amount, 10);
        return r;
      });
    }

    const built = [...groups.entries()].map(([k, xs]) => build(k, xs, priorGroups.get(k)));
    const ranked = rankRows(built, total, top, (rest) => {
      const amount = rest.reduce((a, r) => a + r.amount, 0);
      const prior = rest.reduce((a, r) => a + (r.prior ?? 0), 0);
      const restKeys = new Set(rest.map((r) => r.key));
      const xs = facts.filter((x) => restKeys.has(keyOf(by, x, lk)));
      return {
        key: 'other',
        code: null,
        name: t`기타 ${rest.length}개`,
        amount,
        prior,
        change: change(amount, prior),
        lines: rest.reduce((a, r) => a + r.lines, 0),
        orders: new Set(xs.map((x) => x.poId)).size,
        suppliers: new Set(xs.map((x) => x.supplierId)).size,
        contractedShare: rate(sumBase(xs.filter((x) => x.contracted)), amount),
        share: 0,
        cumShare: 0,
        abc: null,
      };
    });
    return ranked.map((r) => {
      const out: SpendRow = { ...r, abc: r.key === 'other' ? null : r.abc };
      if (split && r.key !== 'other')
        out.children = this.rows(groups.get(r.key) ?? [], [], split, lk, r.amount, 10);
      return out;
    });
  }

  /** Order lines issued (ordered) or receipt lines accepted (received) in the period. */
  private async facts(db: DbOrTx, basis: SpendBasis, p: Period, f: Filters): Promise<Fact[]> {
    if (basis === 'ordered') {
      const issued = seoulDay(purchaseOrders.issuedAt);
      const closed = sql`${purchaseOrders.status} = 'closed'`;
      const rows = await db
        .select({
          poId: purchaseOrders.id,
          supplierId: purchaseOrders.supplierId,
          itemId: poLines.itemId,
          categoryId: items.categoryId,
          ownerId: purchaseOrders.ownerId,
          source: purchaseOrders.source,
          currency: purchaseOrders.currency,
          day: ymd(issued),
          // A closed order counts what was accepted: the rest was cut short.
          qty: sql<string>`case when ${closed} then ${poLines.receivedQty} else ${poLines.qty} end`,
          amount: sql<string>`case when ${closed} then ${poLines.receivedQty} * ${poLines.unitPrice} else ${poLines.amount} end`,
          contracted: sql<boolean>`(${poLines.priceRecordId} is not null or ${poLines.rfxAwardId} is not null or ${purchaseOrders.source} <> 'manual')`,
          rate: rateSql(purchaseOrders.currency, issued),
        })
        .from(poLines)
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
        .innerJoin(items, eq(items.id, poLines.itemId))
        .where(
          and(
            inArray(purchaseOrders.status, [...LIVE_PO]),
            eq(poLines.status, 'open'),
            between(issued, p),
            ...this.conds(f, purchaseOrders.supplierId, poLines.itemId),
          ),
        );
      return rows.map(toFact);
    }
    const rows = await db
      .select({
        poId: purchaseOrders.id,
        supplierId: goodsReceipts.supplierId,
        itemId: poLines.itemId,
        categoryId: items.categoryId,
        ownerId: purchaseOrders.ownerId,
        source: purchaseOrders.source,
        currency: purchaseOrders.currency,
        day: goodsReceipts.receivedOn,
        qty: sql<string>`${goodsReceiptLines.acceptedQty}`,
        amount: sql<string>`${goodsReceiptLines.acceptedQty} * ${poLines.unitPrice}`,
        contracted: sql<boolean>`(${poLines.priceRecordId} is not null or ${poLines.rfxAwardId} is not null or ${purchaseOrders.source} <> 'manual')`,
        rate: rateSql(purchaseOrders.currency, goodsReceipts.receivedOn),
      })
      .from(goodsReceiptLines)
      .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.receiptId))
      .innerJoin(poLines, eq(poLines.id, goodsReceiptLines.poLineId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .innerJoin(items, eq(items.id, poLines.itemId))
      .where(
        and(
          between(goodsReceipts.receivedOn, p),
          gt(goodsReceiptLines.acceptedQty, 0),
          ...this.conds(f, goodsReceipts.supplierId, poLines.itemId),
        ),
      );
    return rows.map(toFact);
  }

  // ================================================================ savings

  async savings(input: AnalyticsSavingsInput, actor: Actor) {
    requirePermission(actor, 'analytics:spend');
    const p = resolvePeriod(input);
    const f = await this.filters(this.db, input);
    const entries = await this.sourcingSavings(this.db, p, f);
    const effect = await this.priceEffect(this.db, p, f);
    const events = new Map<string, SavingsEntry[]>();
    for (const e of entries) {
      const list = events.get(e.eventId) ?? [];
      list.push(e);
      events.set(e.eventId, list);
    }
    const bySupplier = groupBy(entries, (e) => e.supplier.id);
    return {
      period: p,
      currency: BASE_CURRENCY,
      filters: f.refs,
      totals: savingsTotals(entries),
      events: [...events.values()]
        .map((es) => {
          const first = es[0]!;
          const tot = savingsTotals(es);
          return {
            event: first.event,
            eventId: first.eventId,
            code: first.eventCode,
            title: first.title,
            awardedOn: first.awardedOn,
            suppliers: [...new Set(es.map((e) => e.supplier.name))],
            lines: es.length,
            awarded: tot.awarded,
            baselineAmount: tot.baselineAmount,
            hard: tot.hard,
            soft: tot.soft,
            total: tot.total,
            pct: tot.pct,
            noBaseline: tot.noBaseline,
          };
        })
        .sort((a, b) => b.total - a.total),
      months: monthsOf(p).map((m) => {
        const tot = savingsTotals(entries.filter((e) => e.awardedOn.startsWith(m)));
        return { month: m, hard: tot.hard, soft: tot.soft, total: tot.total };
      }),
      suppliers: [...bySupplier.values()]
        .map((es) => ({ supplier: es[0]!.supplier, ...savingsTotals(es) }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 15),
      entries: [...entries].sort((a, b) => (b.savings ?? 0) - (a.savings ?? 0)).slice(0, 100),
      priceEffect: effect,
    };
  }

  /** Savings of the RFx and auction awards made in the period, line by line. */
  private async sourcingSavings(db: DbOrTx, p: Period, f: Filters): Promise<SavingsEntry[]> {
    const out: SavingsEntry[] = [];
    const awardedRfx = seoulDay(rfxEvents.awardedAt);
    const rfxRows = await db
      .select({
        rfxId: rfxEvents.id,
        code: rfxEvents.code,
        title: rfxEvents.title,
        awardedOn: ymd(awardedRfx),
        rfxLineId: rfxLines.id,
        supplierId: rfxAwards.supplierId,
        itemId: rfxLines.itemId,
        qty: rfxAwards.qty,
        unitPrice: rfxAwards.unitPrice,
        currency: rfxAwards.currency,
        targetPrice: rfxLines.targetPrice,
        rate: rateSql(rfxAwards.currency, awardedRfx),
      })
      .from(rfxAwards)
      .innerJoin(rfxEvents, eq(rfxEvents.id, rfxAwards.rfxId))
      .innerJoin(rfxLines, eq(rfxLines.id, rfxAwards.rfxLineId))
      .innerJoin(items, eq(items.id, rfxLines.itemId))
      .where(
        and(
          eq(rfxEvents.status, 'awarded'),
          eq(rfxAwards.status, 'awarded'),
          between(awardedRfx, p),
          ...this.conds(f, rfxAwards.supplierId, rfxLines.itemId),
        ),
      );

    const awardedAuction = seoulDay(auctions.awardedAt);
    const auctionRows = await db
      .select({
        auctionId: auctions.id,
        code: auctions.code,
        title: auctions.title,
        awardedOn: ymd(awardedAuction),
        supplierId: auctions.awardSupplierId,
        currency: auctions.currency,
        baselineTotal: auctions.baselineTotal,
        ceilingTotal: auctions.ceilingTotal,
        lineId: auctionLines.id,
        itemId: auctionLines.itemId,
        qty: auctionLines.qty,
        targetPrice: auctionLines.targetPrice,
        rate: rateSql(auctions.currency, awardedAuction),
      })
      .from(auctionLines)
      .innerJoin(auctions, eq(auctions.id, auctionLines.auctionId))
      .innerJoin(items, eq(items.id, auctionLines.itemId))
      .where(
        and(
          eq(auctions.status, 'awarded'),
          isNotNull(auctions.awardSupplierId),
          between(awardedAuction, p),
          ...this.conds(f, auctions.awardSupplierId, auctionLines.itemId),
        ),
      );

    const lk = await this.lookupsFor(db, {
      suppliers: [...rfxRows.map((r) => r.supplierId), ...auctionRows.map((r) => r.supplierId!)],
      items: [...rfxRows.map((r) => r.itemId), ...auctionRows.map((r) => r.itemId)],
    });

    for (const r of rfxRows) {
      const hard = await this.historicPrice(db, r.itemId, r.currency, r.awardedOn, { rfxId: r.rfxId });
      let baseline: SavingsBaseline | null = hard?.baseline ?? null;
      let price = hard?.price ?? null;
      if (price === null && r.targetPrice !== null) {
        baseline = 'target';
        price = r.targetPrice;
      }
      if (price === null) {
        const [q] = await db
          .select({ avg: sql<string | null>`avg(${rfxQuoteLines.unitPrice})` })
          .from(rfxQuoteLines)
          .innerJoin(rfxQuotes, eq(rfxQuotes.id, rfxQuoteLines.quoteId))
          .where(
            and(
              eq(rfxQuoteLines.rfxLineId, r.rfxLineId),
              eq(rfxQuotes.round, 1),
              eq(rfxQuotes.status, 'submitted'),
              eq(rfxQuotes.currency, r.currency),
              eq(rfxQuoteLines.noBid, false),
              isNotNull(rfxQuoteLines.unitPrice),
            ),
          );
        if (q?.avg !== null && q?.avg !== undefined) {
          baseline = 'first_quotes';
          price = Number(q.avg);
        }
      }
      out.push(
        entry({
          event: 'rfx',
          eventId: r.rfxId,
          eventCode: r.code,
          title: r.title,
          awardedOn: r.awardedOn,
          supplier: lk.suppliers.get(r.supplierId)!,
          item: lk.items.get(r.itemId)!,
          qty: r.qty,
          currency: r.currency,
          awardPrice: r.unitPrice,
          baselinePrice: price,
          baseline,
          rate: r.rate === null ? null : Number(r.rate),
        }),
      );
    }

    const winning = new Map<string, Map<string, number> & { total?: number }>();
    for (const auctionId of new Set(auctionRows.map((r) => r.auctionId))) {
      const supplierId = auctionRows.find((r) => r.auctionId === auctionId)!.supplierId!;
      const [bid] = await db
        .select({ total: auctionBids.total, lines: auctionBids.lines })
        .from(auctionBids)
        .where(and(eq(auctionBids.auctionId, auctionId), eq(auctionBids.supplierId, supplierId)))
        .orderBy(asc(auctionBids.total), desc(auctionBids.createdAt))
        .limit(1);
      if (!bid) continue;
      const m = new Map(bid.lines.map((l) => [l.lineId, l.unitPrice])) as Map<string, number> & {
        total?: number;
      };
      m.total = bid.total;
      winning.set(auctionId, m);
    }
    for (const r of auctionRows) {
      const bid = winning.get(r.auctionId);
      const awardPrice = bid?.get(r.lineId);
      if (!bid || awardPrice === undefined) continue;
      const hard = await this.historicPrice(db, r.itemId, r.currency, r.awardedOn, {
        auctionId: r.auctionId,
      });
      let baseline: SavingsBaseline | null = hard?.baseline ?? null;
      let price = hard?.price ?? null;
      if (price === null && r.targetPrice !== null) {
        baseline = 'target';
        price = r.targetPrice;
      }
      // Lot-level reference totals are spread over the lines in proportion to the award.
      const ratio = (ref: number | null) => (ref !== null && bid.total ? ref / bid.total : null);
      if (price === null && ratio(r.baselineTotal) !== null) {
        baseline = 'auction_baseline';
        price = awardPrice * ratio(r.baselineTotal)!;
      }
      if (price === null && ratio(r.ceilingTotal) !== null) {
        baseline = 'auction_ceiling';
        price = awardPrice * ratio(r.ceilingTotal)!;
      }
      out.push(
        entry({
          event: 'auction',
          eventId: r.auctionId,
          eventCode: r.code,
          title: r.title,
          awardedOn: r.awardedOn,
          supplier: lk.suppliers.get(r.supplierId!)!,
          item: lk.items.get(r.itemId)!,
          qty: r.qty,
          currency: r.currency,
          awardPrice,
          baselinePrice: price,
          baseline,
          rate: r.rate === null ? null : Number(r.rate),
        }),
      );
    }
    return out;
  }

  /**
   * The price paid for an item before a date: the last order line, else the contract price
   * (price master) in force the day before. Ignores what the event itself produced.
   */
  private async historicPrice(
    db: DbOrTx,
    itemId: string,
    currency: string,
    before: string,
    exclude: { rfxId?: string; auctionId?: string },
  ): Promise<{ baseline: SavingsBaseline; price: number } | null> {
    const issued = seoulDay(purchaseOrders.issuedAt);
    const [po] = await db
      .select({ price: poLines.unitPrice })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .where(
        and(
          eq(poLines.itemId, itemId),
          eq(poLines.status, 'open'),
          eq(purchaseOrders.currency, currency),
          inArray(purchaseOrders.status, [...LIVE_PO]),
          sql`${issued} < ${before}`,
          exclude.rfxId
            ? or(isNull(purchaseOrders.rfxId), ne(purchaseOrders.rfxId, exclude.rfxId))
            : undefined,
          exclude.auctionId
            ? or(isNull(purchaseOrders.auctionId), ne(purchaseOrders.auctionId, exclude.auctionId))
            : undefined,
        ),
      )
      .orderBy(desc(purchaseOrders.issuedAt), desc(poLines.lineNo))
      .limit(1);
    if (po) return { baseline: 'last_po', price: po.price };
    const dayBefore = addDays(before, -1);
    const [pr] = await db
      .select({ price: priceRecords.unitPrice })
      .from(priceRecords)
      .where(
        and(
          eq(priceRecords.itemId, itemId),
          eq(priceRecords.currency, currency),
          ne(priceRecords.status, 'cancelled'),
          sql`${priceRecords.validFrom} <= ${dayBefore}`,
          or(isNull(priceRecords.validTo), sql`${priceRecords.validTo} >= ${dayBefore}`),
          exclude.rfxId ? or(isNull(priceRecords.rfxId), ne(priceRecords.rfxId, exclude.rfxId)) : undefined,
          exclude.auctionId
            ? or(isNull(priceRecords.auctionId), ne(priceRecords.auctionId, exclude.auctionId))
            : undefined,
        ),
      )
      .orderBy(desc(priceRecords.validFrom), asc(priceRecords.minQty))
      .limit(1);
    return pr ? { baseline: 'price_master', price: pr.price } : null;
  }

  /**
   * Realized price effect: what this period's order lines would have cost at each item's average
   * price of the 365 days before, minus what they cost (positive = paid less than before).
   */
  private async priceEffect(db: DbOrTx, p: Period, f: Filters, current?: Fact[]) {
    const window: Period = { from: addDays(p.from, -365), to: addDays(p.from, -1) };
    const now = current ?? (await this.facts(db, 'ordered', p, f));
    const before = await this.facts(db, 'ordered', window, f);
    const prevQty = new Map<string, number>();
    const prevAmount = new Map<string, number>();
    for (const x of before) {
      if (x.base === null || x.qty <= 0) continue;
      prevQty.set(x.itemId, (prevQty.get(x.itemId) ?? 0) + x.qty);
      prevAmount.set(x.itemId, (prevAmount.get(x.itemId) ?? 0) + x.base);
    }
    const byItem = groupBy(
      now.filter((x) => x.base !== null && x.qty > 0 && prevQty.has(x.itemId)),
      (x) => x.itemId,
    );
    const lk = await this.lookupsFor(db, { items: [...byItem.keys()] });
    let effect = 0;
    let atPrior = 0;
    let covered = 0;
    const rows = [...byItem.entries()].map(([itemId, xs]) => {
      const qty = xs.reduce((a, x) => a + x.qty, 0);
      const amount = sumBase(xs);
      const prevAvg = prevAmount.get(itemId)! / prevQty.get(itemId)!;
      const e = prevAvg * qty - amount;
      effect += e;
      atPrior += prevAvg * qty;
      covered += amount;
      return {
        item: lk.items.get(itemId)!,
        qty,
        prevAvg: Math.round(prevAvg * 100) / 100,
        avg: Math.round((amount / qty) * 100) / 100,
        change: change(amount / qty, prevAvg),
        effect: won(e),
      };
    });
    const totalNow = sumBase(now);
    return {
      window,
      effect: won(effect),
      coveredSpend: won(covered),
      coverage: rate(covered, totalNow),
      /** This period's prices against last year's (100 = unchanged, below 100 = cheaper). */
      priceIndex: atPrior > 0 ? round1((covered / atPrior) * 100) : null,
      items: rows.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, 30),
    };
  }

  // ================================================================ delivery

  async delivery(input: AnalyticsDeliveryInput, actor: Actor) {
    requirePermission(actor, 'analytics:read');
    const p = resolvePeriod(input);
    const f = await this.filters(this.db, input);
    return {
      ...(await this.deliveryReport(this.db, p, f, input.by, input.top)),
      can: { spend: actor.permissions.has('analytics:spend') },
    };
  }

  private async deliveryReport(db: DbOrTx, p: Period, f: Filters, by: PerformanceDimension, top: number) {
    const lines = await this.dueLines(db, p, f);
    const overdue = await this.overdueLines(db, f, 50);
    const lk = await this.lookupsFor(db, {
      suppliers: [...lines.map((l) => l.supplierId), ...overdue.map((l) => l.supplierId)],
      items: [...lines.map((l) => l.itemId), ...overdue.map((l) => l.itemId)],
    });
    const groups = groupBy(lines, (l) => (by === 'month' ? l.due.slice(0, 7) : keyOf(by, l, lk)));
    let rows: PerfRow[] = [...groups.entries()].map(([key, ls]) => ({
      key,
      ...labelOf(by, key, lk),
      ...perfTotals(ls),
    }));
    if (by === 'month') rows.sort((a, b) => a.key.localeCompare(b.key));
    // Worst first: most late lines, then lowest on-time rate.
    else
      rows = rows
        .sort((a, b) => b.late - a.late || (a.otd ?? 101) - (b.otd ?? 101) || b.measured - a.measured)
        .slice(0, top);
    return {
      period: p,
      by,
      byLabel: SPEND_DIMENSION_LABELS[by],
      filters: f.refs,
      graceDays: PO_OTD_GRACE_DAYS,
      target: KPI_TARGETS.otd,
      totals: perfTotals(lines),
      rows,
      months: monthsOf(p).map((m) => ({ month: m, ...perfTotals(lines.filter((l) => l.due.startsWith(m))) })),
      overdue: overdue.map((l) => ({
        poId: l.poId,
        poCode: l.poCode,
        lineNo: l.lineNo,
        supplier: lk.suppliers.get(l.supplierId)!,
        item: lk.items.get(l.itemId)!,
        due: l.due,
        open: l.open,
        daysLate: l.daysLate,
      })),
    };
  }

  /** Order lines due in the period, classified like the evaluation metric `po_otd`. */
  private async dueLines(db: DbOrTx, p: Period, f: Filters) {
    const due = sql`coalesce(${poLines.promisedDate}, ${poLines.needDate})`;
    const rows = await db
      .select({
        supplierId: purchaseOrders.supplierId,
        itemId: poLines.itemId,
        categoryId: items.categoryId,
        due: ymd(due),
        completedOn: poLines.completedOn,
        poStatus: purchaseOrders.status,
      })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .innerJoin(items, eq(items.id, poLines.itemId))
      .where(
        and(
          inArray(purchaseOrders.status, [...LIVE_PO]),
          eq(poLines.status, 'open'),
          between(due, p),
          ...this.conds(f, purchaseOrders.supplierId, poLines.itemId),
        ),
      );
    const now = today();
    return (
      rows
        // A short-closed order's unreceived lines were stopped by the buyer: not counted.
        .filter((r) => r.completedOn || r.poStatus !== 'closed')
        .map((r) => {
          const limit = addDays(r.due, PO_OTD_GRACE_DAYS);
          const state: 'on_time' | 'late' | 'pending' = r.completedOn
            ? r.completedOn <= limit
              ? 'on_time'
              : 'late'
            : limit >= now
              ? 'pending'
              : 'late';
          return {
            ...r,
            state,
            daysLate: state === 'late' ? daysBetween(r.due, r.completedOn ?? now) : 0,
          };
        })
    );
  }

  /** Open order lines past their due date (plus grace) that are not yet received in full. */
  private async overdueLines(db: DbOrTx, f: Filters, limit: number) {
    const due = sql`coalesce(${poLines.promisedDate}, ${poLines.needDate})`;
    const cutoff = addDays(today(), -PO_OTD_GRACE_DAYS);
    const rows = await db
      .select({
        poId: purchaseOrders.id,
        poCode: purchaseOrders.code,
        lineNo: poLines.lineNo,
        supplierId: purchaseOrders.supplierId,
        itemId: poLines.itemId,
        due: ymd(due),
        qty: poLines.qty,
        received: poLines.receivedQty,
      })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .innerJoin(items, eq(items.id, poLines.itemId))
      .where(
        and(
          inArray(purchaseOrders.status, ['issued', 'confirmed']),
          eq(poLines.status, 'open'),
          isNull(poLines.completedOn),
          sql`${due} < ${cutoff}`,
          ...this.conds(f, purchaseOrders.supplierId, poLines.itemId),
        ),
      )
      .orderBy(asc(due), asc(purchaseOrders.code), asc(poLines.lineNo))
      .limit(limit);
    const now = today();
    return rows.map((r) => ({
      ...r,
      open: Math.max(0, r.qty - r.received),
      daysLate: daysBetween(r.due, now),
    }));
  }

  // ================================================================ quality

  async quality(input: AnalyticsQualityInput, actor: Actor) {
    requirePermission(actor, 'analytics:read');
    const p = resolvePeriod(input);
    const f = await this.filters(this.db, input);
    return {
      ...(await this.qualityReport(this.db, p, f, input.by, input.top)),
      can: { spend: actor.permissions.has('analytics:spend') },
    };
  }

  private async qualityReport(db: DbOrTx, p: Period, f: Filters, by: PerformanceDimension, top: number) {
    const q = await this.qualityFacts(db, p, f);
    const lk = await this.lookupsFor(db, {
      suppliers: [...q.receipts, ...q.lots, ...q.ncrs].map((x) => x.supplierId),
      items: [...q.receipts, ...q.lots, ...q.ncrs].flatMap((x) => (x.itemId ? [x.itemId] : [])),
    });
    const key = (x: { supplierId: string; itemId: string | null; categoryId: string | null; day: string }) =>
      by === 'month' ? x.day.slice(0, 7) : keyOf(by, { ...x, itemId: x.itemId ?? '-' }, lk);
    const keys = new Set([...q.receipts, ...q.lots, ...q.ncrs].map(key));
    let rows: QualityRow[] = [...keys].map((k) => ({
      key: k,
      ...labelOf(by, k, lk),
      ...qualityTotals({
        receipts: q.receipts.filter((x) => key(x) === k),
        lots: q.lots.filter((x) => key(x) === k),
        ncrs: q.ncrs.filter((x) => key(x) === k),
      }),
    }));
    if (by === 'month') rows.sort((a, b) => a.key.localeCompare(b.key));
    else
      rows = rows
        .sort((a, b) => (b.ppm ?? -1) - (a.ppm ?? -1) || b.ncrs - a.ncrs || b.received - a.received)
        .slice(0, top);
    const defects = groupBy(q.ncrs, (n) => n.defectType);
    return {
      period: p,
      by,
      byLabel: SPEND_DIMENSION_LABELS[by],
      filters: f.refs,
      currency: BASE_CURRENCY,
      targets: { ppm: KPI_TARGETS.ppm, lar: KPI_TARGETS.lar },
      totals: qualityTotals(q),
      rows,
      months: monthsOf(p).map((m) => ({ month: m, ...qualityTotals(sliceQuality(q, m)) })),
      defectTypes: [...defects.entries()]
        .map(([type, ns]) => ({
          type,
          label: NCR_DEFECT_TYPE_LABELS[type as NcrDefectType] ?? type,
          count: ns.length,
        }))
        .sort((a, b) => b.count - a.count),
    };
  }

  private async qualityFacts(db: DbOrTx, p: Period, f: Filters) {
    const receipts = (
      await db
        .select({
          supplierId: goodsReceipts.supplierId,
          itemId: poLines.itemId,
          categoryId: items.categoryId,
          day: goodsReceipts.receivedOn,
          accepted: goodsReceiptLines.acceptedQty,
          rejected: goodsReceiptLines.rejectedQty,
        })
        .from(goodsReceiptLines)
        .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.receiptId))
        .innerJoin(poLines, eq(poLines.id, goodsReceiptLines.poLineId))
        .innerJoin(items, eq(items.id, poLines.itemId))
        .where(
          and(
            between(goodsReceipts.receivedOn, p),
            ...this.conds(f, goodsReceipts.supplierId, poLines.itemId),
          ),
        )
    ).map((r) => ({ ...r, itemId: r.itemId as string | null }));
    const inspected = seoulDay(inspectionLots.inspectedAt);
    const lots = (
      await db
        .select({
          supplierId: inspectionLots.supplierId,
          itemId: inspectionLots.itemId,
          categoryId: items.categoryId,
          day: ymd(inspected),
          status: inspectionLots.status,
        })
        .from(inspectionLots)
        .innerJoin(items, eq(items.id, inspectionLots.itemId))
        .where(
          and(
            inArray(inspectionLots.status, ['accepted', 'rejected']),
            between(inspected, p),
            ...this.conds(f, inspectionLots.supplierId, inspectionLots.itemId),
          ),
        )
    ).map((r) => ({ ...r, itemId: r.itemId as string | null }));
    const created = seoulDay(ncrs.createdAt);
    const ncrRows = await db
      .select({
        supplierId: ncrs.supplierId,
        itemId: ncrs.itemId,
        categoryId: items.categoryId,
        day: ymd(created),
        defectType: ncrs.defectType,
        claimAmount: ncrs.claimAmount,
        rate: rateSql(sql`coalesce(${ncrs.claimCurrency}, ${BASE_CURRENCY})`, created),
      })
      .from(ncrs)
      .leftJoin(items, eq(items.id, ncrs.itemId))
      .where(
        and(
          ne(ncrs.status, 'cancelled'),
          between(created, p),
          ...this.conds(f, ncrs.supplierId, ncrs.itemId),
        ),
      );
    return {
      receipts,
      lots,
      ncrs: ncrRows.map((n) => ({
        ...n,
        claim: n.claimAmount && n.rate !== null ? n.claimAmount * Number(n.rate) : 0,
      })),
    };
  }

  // ================================================================ supplier

  async supplier(input: AnalyticsSupplierInput, actor: Actor) {
    requirePermission(actor, 'analytics:read');
    const p = resolvePeriod(input);
    const s = await this.supplierRow(this.db, input.supplier);
    const ref: Ref = { id: s.id, code: s.code, name: s.name };
    const f: Filters = { supplierId: s.id, refs: { supplier: ref } };
    const canSpend = actor.permissions.has('analytics:spend');
    let spend = null;
    let savings = null;
    if (canSpend) {
      const facts = await this.facts(this.db, 'ordered', p, f);
      const priorFacts = await this.facts(this.db, 'ordered', priorPeriod(p), f);
      const lk = await this.lookups(this.db, [...facts, ...priorFacts]);
      const total = sumBase(facts);
      const prior = sumBase(priorFacts);
      spend = {
        total: won(total),
        prior: won(prior),
        change: change(total, prior),
        orders: new Set(facts.map((x) => x.poId)).size,
        contractedShare: rate(sumBase(facts.filter((x) => x.contracted)), total),
        months: monthsOf(p).map((m) => ({
          month: m,
          amount: won(sumBase(facts.filter((x) => x.day.startsWith(m)))),
        })),
        items: this.rows(facts, priorFacts, 'item', lk, total, 10),
        unconverted: unconverted(facts),
      };
      const entries = await this.sourcingSavings(this.db, p, f);
      savings = { ...savingsTotals(entries), entries: entries.slice(0, 20) };
    }
    const delivery = await this.deliveryReport(this.db, p, f, 'item', 10);
    const quality = await this.qualityReport(this.db, p, f, 'item', 10);
    return {
      supplier: { ...ref, status: s.status, grade: s.grade },
      period: p,
      currency: BASE_CURRENCY,
      can: { spend: canSpend },
      targets: KPI_TARGETS,
      spend,
      savings,
      delivery,
      quality,
    };
  }

  // ================================================================ supplier portal

  /** The supplier's own delivery and quality KPIs (no amounts). */
  async portalKpi(months: number, actor: Actor) {
    if (!actor.supplierId) throw new DomainError('FORBIDDEN', t`협력사 사용자만 이용할 수 있습니다.`);
    const now = today();
    const p: Period = { from: monthStart(now, months - 1), to: now };
    const f: Filters = { supplierId: actor.supplierId, refs: {} };
    const delivery = await this.deliveryReport(this.db, p, f, 'month', months);
    const quality = await this.qualityReport(this.db, p, f, 'month', months);
    const rejections = await this.db
      .select({
        receivedOn: goodsReceipts.receivedOn,
        receiptCode: goodsReceipts.code,
        poCode: purchaseOrders.code,
        itemCode: items.code,
        itemName: items.name,
        uom: items.uom,
        accepted: goodsReceiptLines.acceptedQty,
        rejected: goodsReceiptLines.rejectedQty,
        reason: goodsReceiptLines.rejectReason,
      })
      .from(goodsReceiptLines)
      .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.receiptId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, goodsReceipts.poId))
      .innerJoin(poLines, eq(poLines.id, goodsReceiptLines.poLineId))
      .innerJoin(items, eq(items.id, poLines.itemId))
      .where(and(eq(goodsReceipts.supplierId, actor.supplierId), gt(goodsReceiptLines.rejectedQty, 0)))
      .orderBy(desc(goodsReceipts.receivedOn), desc(goodsReceipts.code))
      .limit(10);
    return {
      period: p,
      targets: { otd: KPI_TARGETS.otd, ppm: KPI_TARGETS.ppm, lar: KPI_TARGETS.lar },
      graceDays: PO_OTD_GRACE_DAYS,
      delivery: { totals: delivery.totals, months: delivery.months, overdue: delivery.overdue },
      quality: { totals: quality.totals, months: quality.months, defectTypes: quality.defectTypes },
      rejections,
    };
  }

  // ================================================================ exchange rates

  async listRates(input: { currency?: string }, actor: Actor) {
    requirePermission(actor, 'masterdata:read');
    const rows = await this.db
      .select({
        id: exchangeRates.id,
        currency: exchangeRates.currency,
        validFrom: exchangeRates.validFrom,
        rate: exchangeRates.rate,
        source: exchangeRates.source,
        createdBy: users.name,
        createdAt: exchangeRates.createdAt,
      })
      .from(exchangeRates)
      .leftJoin(users, eq(users.id, exchangeRates.createdBy))
      .where(input.currency ? eq(exchangeRates.currency, input.currency) : undefined)
      .orderBy(asc(exchangeRates.currency), desc(exchangeRates.validFrom))
      .limit(500);
    const used = await this.db
      .selectDistinct({ currency: purchaseOrders.currency })
      .from(purchaseOrders)
      .where(and(inArray(purchaseOrders.status, [...LIVE_PO]), ne(purchaseOrders.currency, BASE_CURRENCY)));
    const codes = await this.db
      .select({ code: currencies.code, name: currencies.name })
      .from(currencies)
      .where(and(eq(currencies.active, true), ne(currencies.code, BASE_CURRENCY)))
      .orderBy(asc(currencies.code));
    const usedSet = new Set(used.map((u) => u.currency));
    return {
      base: BASE_CURRENCY,
      rates: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      currencies: codes.map((c) => {
        const latest = rows.find((r) => r.currency === c.code) ?? null;
        return {
          ...c,
          name: tr(c.name),
          latest: latest ? { validFrom: latest.validFrom, rate: latest.rate } : null,
          usedInOrders: usedSet.has(c.code),
          missing: usedSet.has(c.code) && !latest,
        };
      }),
    };
  }

  async setRate(input: FxRateSetInput, actor: Actor) {
    requirePermission(actor, 'masterdata:write');
    if (input.currency === BASE_CURRENCY)
      throw new DomainError('VALIDATION', t`${BASE_CURRENCY}는 기준 통화라 환율이 필요 없습니다.`);
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(currencies).where(eq(currencies.code, input.currency)).limit(1);
      if (!c) throw notFound(t`통화`, input.currency);
      const [row] = await tx
        .insert(exchangeRates)
        .values({
          currency: input.currency,
          validFrom: input.validFrom,
          rate: input.rate,
          source: input.source ?? null,
          createdBy: actor.userId,
        })
        .onConflictDoUpdate({
          target: [exchangeRates.currency, exchangeRates.validFrom],
          set: {
            rate: input.rate,
            source: input.source ?? null,
            createdBy: actor.userId,
            createdAt: new Date(),
          },
        })
        .returning();
      await appendAudit(tx, {
        ...actor.audit,
        action: 'fx.rate.set',
        entityType: 'exchange_rate',
        entityId: row!.id,
        summary: t`환율 ${input.currency} ${input.validFrom}부터 ${input.rate.toLocaleString(intlLocale())}원`,
      });
      return { id: row!.id, currency: row!.currency, validFrom: row!.validFrom, rate: row!.rate };
    });
  }

  async deleteRate(id: string, actor: Actor) {
    requirePermission(actor, 'masterdata:write');
    return this.db.transaction(async (tx) => {
      const [row] = await tx.delete(exchangeRates).where(eq(exchangeRates.id, id)).returning();
      if (!row) throw notFound(t`환율`, id);
      await appendAudit(tx, {
        ...actor.audit,
        action: 'fx.rate.delete',
        entityType: 'exchange_rate',
        entityId: id,
        summary: t`환율 삭제 ${row.currency} ${row.validFrom} (${row.rate.toLocaleString(intlLocale())}원)`,
      });
      return { id, currency: row.currency, validFrom: row.validFrom };
    });
  }

  // ================================================================ helpers

  private conds(f: Filters, supplierCol: AnyPgColumn, itemCol: AnyPgColumn): SQL[] {
    const out: SQL[] = [];
    if (f.supplierId) out.push(eq(supplierCol, f.supplierId));
    if (f.itemId) out.push(eq(itemCol, f.itemId));
    if (f.categoryIds) out.push(inArray(items.categoryId, f.categoryIds));
    return out;
  }

  private async filters(
    db: DbOrTx,
    input: { supplier?: string; item?: string; category?: string },
  ): Promise<Filters> {
    const f: Filters = { refs: {} };
    if (input.supplier) {
      const s = await this.supplierRow(db, input.supplier);
      f.supplierId = s.id;
      f.refs.supplier = { id: s.id, code: s.code, name: s.name };
    }
    if (input.item) {
      const isUuid = /^[0-9a-f-]{36}$/i.test(input.item);
      const [it] = await db
        .select({ id: items.id, code: items.code, name: items.name })
        .from(items)
        .where(isUuid ? eq(items.id, input.item) : eq(items.code, input.item.toUpperCase()))
        .limit(1);
      if (!it) throw notFound(t`품목`, input.item);
      f.itemId = it.id;
      f.refs.item = it;
    }
    if (input.category) {
      const cats = await this.categories(db);
      const ref = input.category;
      const c = [...cats.values()].find((x) => x.id === ref || x.code.toUpperCase() === ref.toUpperCase());
      if (!c) throw notFound(t`품목 분류`, ref);
      const ids = new Set([c.id]);
      // Include every descendant (categories nest a few levels at most).
      for (let grew = true; grew; ) {
        grew = false;
        for (const x of cats.values())
          if (x.parentId && ids.has(x.parentId) && !ids.has(x.id)) {
            ids.add(x.id);
            grew = true;
          }
      }
      f.categoryIds = [...ids];
      f.refs.category = { id: c.id, code: c.code, name: c.name };
    }
    return f;
  }

  private async supplierRow(db: DbOrTx, ref: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const [s] = await db
      .select()
      .from(suppliers)
      .where(
        isUuid ? eq(suppliers.id, ref) : or(eq(suppliers.code, ref.toUpperCase()), eq(suppliers.name, ref)),
      )
      .limit(1);
    if (!s) throw notFound(t`협력사`, ref);
    return s;
  }

  private async categories(db: DbOrTx): Promise<Map<string, Category>> {
    const rows = await db
      .select({
        id: itemCategories.id,
        code: itemCategories.code,
        name: itemCategories.name,
        parentId: itemCategories.parentId,
      })
      .from(itemCategories);
    return new Map(rows.map((r) => [r.id, { ...r, name: tr(r.name) }]));
  }

  private lookups(db: DbOrTx, facts: Fact[]) {
    return this.lookupsFor(db, {
      suppliers: facts.map((x) => x.supplierId),
      items: facts.map((x) => x.itemId),
      users: facts.flatMap((x) => (x.ownerId ? [x.ownerId] : [])),
    });
  }

  private async lookupsFor(
    db: DbOrTx,
    ids: { suppliers?: string[]; items?: string[]; users?: string[] },
  ): Promise<Lookups> {
    const sIds = [...new Set(ids.suppliers ?? [])];
    const iIds = [...new Set(ids.items ?? [])];
    const uIds = [...new Set(ids.users ?? [])];
    const [sRows, iRows, uRows, categories] = await Promise.all([
      sIds.length
        ? db
            .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
            .from(suppliers)
            .where(inArray(suppliers.id, sIds))
        : [],
      iIds.length
        ? db
            .select({
              id: items.id,
              code: items.code,
              name: items.name,
              uom: items.uom,
              categoryId: items.categoryId,
            })
            .from(items)
            .where(inArray(items.id, iIds))
        : [],
      uIds.length
        ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uIds))
        : [],
      this.categories(db),
    ]);
    return {
      suppliers: new Map(sRows.map((r) => [r.id, r])),
      items: new Map(iRows.map((r) => [r.id, r])),
      users: new Map(uRows.map((r) => [r.id, r.name])),
      categories,
    };
  }
}

// ---------------------------------------------------------------- pure helpers

function toFact(r: {
  poId: string;
  supplierId: string;
  itemId: string;
  categoryId: string | null;
  ownerId: string | null;
  source: 'manual' | 'rfx' | 'auction';
  currency: string;
  day: string;
  qty: string;
  amount: string;
  contracted: boolean;
  rate: string | null;
}): Fact {
  const amount = Number(r.amount);
  return {
    ...r,
    qty: Number(r.qty),
    amount,
    base: r.rate === null ? null : amount * Number(r.rate),
  };
}

function sumBase(xs: Fact[]) {
  return xs.reduce((a, x) => a + (x.base ?? 0), 0);
}

/** Amounts left out of the totals for want of an exchange rate, per currency. */
function unconverted(xs: Fact[]) {
  const by = groupBy(
    xs.filter((x) => x.base === null),
    (x) => x.currency,
  );
  return [...by.entries()].map(([currency, ys]) => ({
    currency,
    amount: Math.round(ys.reduce((a, y) => a + y.amount, 0) * 100) / 100,
    lines: ys.length,
  }));
}

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = m.get(k);
    if (list) list.push(x);
    else m.set(k, [x]);
  }
  return m;
}

function rootCategory(id: string | null, cats: Map<string, Category>): string | null {
  let c = id ? cats.get(id) : undefined;
  for (let i = 0; c?.parentId && i < 10; i++) c = cats.get(c.parentId) ?? c;
  return c?.id ?? null;
}

function keyOf(
  dim: Dimension,
  x: {
    supplierId: string;
    itemId: string;
    categoryId: string | null;
    ownerId?: string | null;
    source?: string;
    day?: string;
  },
  lk: Lookups,
): string {
  switch (dim) {
    case 'supplier':
      return x.supplierId;
    case 'item':
      return x.itemId;
    case 'subcategory':
      return x.categoryId ?? '-';
    case 'category':
      return rootCategory(x.categoryId, lk.categories) ?? '-';
    case 'month':
      return (x.day ?? '').slice(0, 7);
    case 'buyer':
      return x.ownerId ?? '-';
    case 'source':
      return x.source ?? 'manual';
  }
}

function labelOf(dim: Dimension, key: string, lk: Lookups): { code: string | null; name: string } {
  switch (dim) {
    case 'supplier': {
      const s = lk.suppliers.get(key);
      return { code: s?.code ?? null, name: s?.name ?? key };
    }
    case 'item': {
      const it = lk.items.get(key);
      return { code: it?.code ?? null, name: it?.name ?? (key === '-' ? t`품목 미지정` : key) };
    }
    case 'category':
    case 'subcategory': {
      const c = lk.categories.get(key);
      return c ? { code: c.code, name: c.name } : { code: null, name: t`미분류` };
    }
    case 'month':
      return { code: null, name: key };
    case 'buyer':
      return { code: null, name: lk.users.get(key) ?? t`담당 미지정` };
    case 'source':
      return { code: null, name: PO_SOURCE_LABELS[key as keyof typeof PO_SOURCE_LABELS] ?? key };
  }
}

function entry(e: {
  event: 'rfx' | 'auction';
  eventId: string;
  eventCode: string;
  title: string;
  awardedOn: string;
  supplier: Ref;
  item: Ref & { uom: string };
  qty: number;
  currency: string;
  awardPrice: number;
  baselinePrice: number | null;
  baseline: SavingsBaseline | null;
  rate: number | null;
}): SavingsEntry {
  const type: SavingsType | null =
    e.baseline === null ? null : e.baseline === 'last_po' || e.baseline === 'price_master' ? 'hard' : 'soft';
  const awarded = e.rate === null ? null : e.awardPrice * e.qty * e.rate;
  const savings =
    e.rate === null || e.baselinePrice === null ? null : (e.baselinePrice - e.awardPrice) * e.qty * e.rate;
  return {
    event: e.event,
    eventId: e.eventId,
    eventCode: e.eventCode,
    title: e.title,
    awardedOn: e.awardedOn,
    supplier: e.supplier,
    item: { id: e.item.id, code: e.item.code, name: e.item.name, uom: e.item.uom },
    qty: e.qty,
    currency: e.currency,
    awardPrice: e.awardPrice,
    baselinePrice: e.baselinePrice === null ? null : Math.round(e.baselinePrice * 100) / 100,
    baseline: e.baseline,
    baselineLabel: e.baseline ? SAVINGS_BASELINE_LABELS[e.baseline] : null,
    type,
    typeLabel: type ? SAVINGS_TYPE_LABELS[type] : null,
    awarded: awarded === null ? null : won(awarded),
    savings: savings === null ? null : won(savings),
    pct: e.baselinePrice ? round1(((e.baselinePrice - e.awardPrice) / e.baselinePrice) * 100) : null,
  };
}

export function savingsTotals(es: SavingsEntry[]) {
  let hard = 0;
  let soft = 0;
  let awarded = 0;
  let baselineAmount = 0;
  let noBaseline = 0;
  for (const e of es) {
    if (e.savings === null || e.awarded === null) {
      noBaseline += 1;
      continue;
    }
    if (e.type === 'hard') hard += e.savings;
    else soft += e.savings;
    awarded += e.awarded;
    baselineAmount += e.awarded + e.savings;
  }
  return {
    hard: won(hard),
    soft: won(soft),
    total: won(hard + soft),
    awarded: won(awarded),
    baselineAmount: won(baselineAmount),
    pct: rate(hard + soft, baselineAmount),
    events: new Set(es.map((e) => e.eventId)).size,
    lines: es.length,
    noBaseline,
  };
}

function perfTotals(ls: Array<{ state: 'on_time' | 'late' | 'pending'; daysLate: number }>) {
  const onTime = ls.filter((l) => l.state === 'on_time').length;
  const lateLines = ls.filter((l) => l.state === 'late');
  const measured = onTime + lateLines.length;
  return {
    measured,
    onTime,
    late: lateLines.length,
    pending: ls.length - measured,
    otd: rate(onTime, measured),
    avgDaysLate: lateLines.length
      ? round1(lateLines.reduce((a, l) => a + l.daysLate, 0) / lateLines.length)
      : null,
  };
}

interface QualityFacts {
  receipts: Array<{ day: string; accepted: number; rejected: number }>;
  lots: Array<{ day: string; status: 'pending' | 'accepted' | 'rejected' }>;
  ncrs: Array<{ day: string; claim: number }>;
}

function sliceQuality<T extends QualityFacts>(q: T, month: string): QualityFacts {
  return {
    receipts: q.receipts.filter((x) => x.day.startsWith(month)),
    lots: q.lots.filter((x) => x.day.startsWith(month)),
    ncrs: q.ncrs.filter((x) => x.day.startsWith(month)),
  };
}

function qualityTotals(q: QualityFacts) {
  const accepted = q.receipts.reduce((a, r) => a + r.accepted, 0);
  const rejected = q.receipts.reduce((a, r) => a + r.rejected, 0);
  const lotsAccepted = q.lots.filter((l) => l.status === 'accepted').length;
  return {
    received: accepted + rejected,
    rejected,
    ppm: ppmOf(rejected, accepted + rejected),
    lots: q.lots.length,
    lotsAccepted,
    lar: rate(lotsAccepted, q.lots.length),
    ncrs: q.ncrs.length,
    claims: won(q.ncrs.reduce((a, n) => a + n.claim, 0)),
  };
}
