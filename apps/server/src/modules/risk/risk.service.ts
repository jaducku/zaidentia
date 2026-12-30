import {
  avlEntries,
  type Db,
  type DbOrTx,
  esgCampaigns,
  esgResponses,
  exchangeRates,
  items,
  type MineralDeclaration,
  ncrs,
  purchaseOrders,
  type RiskDimensionScore,
  riskEvents,
  roles,
  supplierDocuments,
  supplierFinancials,
  supplierRiskScores,
  suppliers,
  userRoles,
  users,
} from '@zaidentia/db';
import {
  AVL_STATUS_LABELS,
  BASE_CURRENCY,
  ESG_RESPONSE_STATUS_LABELS,
  type Page,
  RISK_DIMENSION_LABELS,
  RISK_DIMENSIONS,
  RISK_EVENT_CATEGORY_LABELS,
  RISK_EVENT_STATUS_LABELS,
  RISK_LEVEL_LABELS,
  RISK_LEVELS,
  RISK_SEVERITY_LABELS,
  type RiskDimension,
  type RiskEventCreateInput,
  type RiskEventListInput,
  type RiskEventUpdateInput,
  type RiskFinancialListInput,
  type RiskFinancialSetInput,
  type RiskLevel,
  type RiskListInput,
  type RiskSingleSourceInput,
  SUPPLIER_DOC_TYPE_LABELS,
  type SupplierDocType,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lte, or, type SQL, sql } from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, invalidState, notFound } from '../../platform/errors.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import { measureMetrics } from '../evaluation/metrics.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';
import {
  combine,
  documentFactor,
  esgFactor,
  eventsDimension,
  type Factor,
  type FinancialInput,
  financialFactors,
  mineralFactor,
  overall,
  performanceFactors,
  supplyDimension,
  worst,
} from './scoring.js';

type EventRow = typeof riskEvents.$inferSelect;
type FinancialRow = typeof supplierFinancials.$inferSelect;
type ScoreRow = typeof supplierRiskScores.$inferSelect;
type Ref = { id: string; code: string; name: string };
type Dims = Record<RiskDimension, RiskDimensionScore>;

const LEVEL_RANK: Record<RiskLevel, number> = { low: 0, medium: 1, high: 2, critical: 3 };
/** Suppliers that are scored: the ones the company buys from or might again. */
const SCORED_STATUSES = ['approved', 'suspended'] as const;
const OPEN_EVENT = ['open', 'monitoring'] as const;

export interface RiskSummary {
  supplier: Ref & { status: string; grade: string | null };
  score: number;
  level: RiskLevel;
  levelLabel: string;
  previousLevel: RiskLevel | null;
  levelChangedAt: string | null;
  dimensions: Record<RiskDimension, RiskDimensionScore & { label: string }>;
  /** The three strongest reasons across dimensions. */
  topDrivers: string[];
  openEvents: number;
  computedAt: string;
}

export interface RiskEventView {
  id: string;
  code: string;
  supplier: Ref;
  category: EventRow['category'];
  categoryLabel: string;
  severity: EventRow['severity'];
  severityLabel: string;
  status: EventRow['status'];
  statusLabel: string;
  title: string;
  description: string;
  occurredOn: string;
  source: string | null;
  impact: string | null;
  mitigation: string | null;
  notes: EventRow['notes'];
  reportedBy: string | null;
  closedAt: string | null;
  closeComment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinancialView {
  id: string;
  fiscalYear: number;
  revenue: number | null;
  operatingProfit: number | null;
  netIncome: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  creditRating: string | null;
  ratedBy: string | null;
  source: string | null;
  note: string | null;
  ratios: { debtRatio: number | null; currentRatio: number | null; operatingMargin: number | null };
  updatedAt: string;
}

export interface SingleSourceRow {
  item: Ref & { uom: string; categoryId: string | null };
  supplier: Ref;
  avlStatus: string;
  avlStatusLabel: string;
  risk: { score: number; level: RiskLevel; levelLabel: string } | null;
  openEvents: number;
}

export class RiskService {
  constructor(private readonly db: Db) {}

  // ================================================================ scores

  async dashboard(actor: Actor) {
    requirePermission(actor, 'risk:read');
    const scores = await this.db
      .select({ s: supplierRiskScores })
      .from(supplierRiskScores)
      .innerJoin(suppliers, eq(suppliers.id, supplierRiskScores.supplierId))
      .where(inArray(suppliers.status, [...SCORED_STATUSES]));
    const byLevel = Object.fromEntries(RISK_LEVELS.map((l) => [l, 0])) as Record<RiskLevel, number>;
    for (const { s } of scores) byLevel[s.level]++;
    const top = scores
      .map((r) => r.s)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rising = scores
      .map((r) => r.s)
      .filter(
        (s) =>
          s.previousLevel &&
          s.levelChangedAt &&
          s.levelChangedAt >= since &&
          LEVEL_RANK[s.level] > LEVEL_RANK[s.previousLevel],
      )
      .sort((a, b) => +b.levelChangedAt! - +a.levelChangedAt!)
      .slice(0, 10);
    const events = await this.db
      .select({ severity: riskEvents.severity, n: count() })
      .from(riskEvents)
      .where(inArray(riskEvents.status, [...OPEN_EVENT]))
      .groupBy(riskEvents.severity);
    const recentEvents = await this.db
      .select()
      .from(riskEvents)
      .where(inArray(riskEvents.status, [...OPEN_EVENT]))
      .orderBy(desc(riskEvents.occurredOn), desc(riskEvents.createdAt))
      .limit(5);
    const single = await this.singleSourceRows(this.db);
    const campaigns = await this.db
      .select({
        id: esgCampaigns.id,
        code: esgCampaigns.code,
        name: esgCampaigns.name,
        dueDate: esgCampaigns.dueDate,
        total: sql<number>`count(${esgResponses.id})::int`,
        submitted: sql<number>`count(*) filter (where ${esgResponses.status} in ('submitted','accepted'))::int`,
        toReview: sql<number>`count(*) filter (where ${esgResponses.status} = 'submitted')::int`,
      })
      .from(esgCampaigns)
      .leftJoin(esgResponses, eq(esgResponses.campaignId, esgCampaigns.id))
      .where(eq(esgCampaigns.status, 'open'))
      .groupBy(esgCampaigns.id)
      .orderBy(asc(esgCampaigns.dueDate));
    const [esgAvg] = await this.db
      .select({ avg: sql<string | null>`avg(${esgResponses.score})`, n: count() })
      .from(esgResponses)
      .where(
        and(
          eq(esgResponses.status, 'accepted'),
          sql`${esgResponses.reviewedAt} = (select max(r2.reviewed_at) from esg_responses r2 where r2.supplier_id = ${esgResponses.supplierId} and r2.status = 'accepted')`,
        ),
      );
    return {
      scored: scores.length,
      byLevel,
      lastComputedAt: scores.length
        ? new Date(Math.max(...scores.map((r) => +r.s.computedAt))).toISOString()
        : null,
      top: await this.summaries(this.db, top),
      rising: await this.summaries(this.db, rising),
      openEvents: Object.fromEntries(events.map((e) => [e.severity, e.n])) as Partial<Record<string, number>>,
      recentEvents: await this.eventViews(this.db, recentEvents),
      singleSource: {
        items: single.length,
        risky: single.filter((s) => s.risk && LEVEL_RANK[s.risk.level] >= LEVEL_RANK.high).length,
        sample: single
          .filter((s) => s.risk && LEVEL_RANK[s.risk.level] >= LEVEL_RANK.high)
          .sort((a, b) => b.risk!.score - a.risk!.score)
          .slice(0, 5),
      },
      esg: {
        openCampaigns: campaigns,
        acceptedSuppliers: esgAvg?.n ?? 0,
        averageScore: esgAvg?.avg ? Math.round(Number(esgAvg.avg) * 10) / 10 : null,
      },
    };
  }

  async list(input: RiskListInput, actor: Actor): Promise<Page<RiskSummary>> {
    requirePermission(actor, 'risk:read');
    const where: SQL[] = [inArray(suppliers.status, [...SCORED_STATUSES])];
    if (input.levels?.length) where.push(inArray(supplierRiskScores.level, input.levels));
    if (input.q) {
      const q = `%${input.q}%`;
      where.push(or(ilike(suppliers.name, q), ilike(suppliers.code, q))!);
    }
    const cond = and(...where);
    const [total] = await this.db
      .select({ n: count() })
      .from(supplierRiskScores)
      .innerJoin(suppliers, eq(suppliers.id, supplierRiskScores.supplierId))
      .where(cond);
    const order = input.dimension
      ? [
          sql`(${supplierRiskScores.dimensions}->${input.dimension}->>'score')::numeric desc nulls last`,
          desc(supplierRiskScores.score),
        ]
      : [desc(supplierRiskScores.score), asc(suppliers.name)];
    const rows = await this.db
      .select({ s: supplierRiskScores })
      .from(supplierRiskScores)
      .innerJoin(suppliers, eq(suppliers.id, supplierRiskScores.supplierId))
      .where(cond)
      .orderBy(...order, asc(supplierRiskScores.supplierId))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: await this.summaries(
        this.db,
        rows.map((r) => r.s),
      ),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  /**
   * A supplier's risk. One that was never scored is scored now, and the score kept so that the
   * nightly run follows it from then on. `keep: false` scores without keeping: a read-only
   * connection (ADR-0032) changes nothing, a first look included.
   */
  async get(supplierRef: string, actor: Actor, db: DbOrTx = this.db, { keep = true } = {}) {
    requirePermission(actor, 'risk:read');
    const supplier = await this.supplierRow(db, supplierRef);
    let [row] = await db
      .select()
      .from(supplierRiskScores)
      .where(eq(supplierRiskScores.supplierId, supplier.id));
    if (!row) {
      const c = (await this.compute(db, [supplier.id])).get(supplier.id)!;
      row = keep
        ? await this.store(db, supplier.id, c)
        : {
            supplierId: supplier.id,
            score: c.score,
            level: c.level,
            dimensions: c.dims,
            previousLevel: null,
            levelChangedAt: null,
            computedAt: new Date(),
          };
    }
    const [summary] = await this.summaries(db, [row]);
    const events = await db
      .select()
      .from(riskEvents)
      .where(eq(riskEvents.supplierId, supplier.id))
      .orderBy(desc(riskEvents.occurredOn), desc(riskEvents.createdAt))
      .limit(20);
    const fin = await db
      .select()
      .from(supplierFinancials)
      .where(eq(supplierFinancials.supplierId, supplier.id))
      .orderBy(desc(supplierFinancials.fiscalYear))
      .limit(3);
    const single = (await this.singleSourceRows(db)).filter((s) => s.supplier.id === supplier.id);
    const esg = await db
      .select({
        id: esgResponses.id,
        status: esgResponses.status,
        score: esgResponses.score,
        rating: esgResponses.rating,
        sectionScores: esgResponses.sectionScores,
        submittedAt: esgResponses.submittedAt,
        reviewedAt: esgResponses.reviewedAt,
        minerals: esgResponses.minerals,
        campaignId: esgCampaigns.id,
        campaignCode: esgCampaigns.code,
        campaignName: esgCampaigns.name,
        dueDate: esgCampaigns.dueDate,
      })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(eq(esgResponses.supplierId, supplier.id))
      .orderBy(desc(esgCampaigns.launchedAt))
      .limit(5);
    const latestMinerals = esg.find((e) => e.status === 'accepted' && e.minerals)?.minerals ?? null;
    return {
      ...summary!,
      events: await this.eventViews(db, events),
      financials: fin.map(financialView),
      singleSourceItems: single.map((s) => ({
        item: s.item,
        avlStatus: s.avlStatus,
        avlStatusLabel: s.avlStatusLabel,
      })),
      esg: esg.map(({ minerals: _m, ...e }) => ({
        ...e,
        statusLabel: ESG_RESPONSE_STATUS_LABELS[e.status],
        submittedAt: e.submittedAt?.toISOString() ?? null,
        reviewedAt: e.reviewedAt?.toISOString() ?? null,
      })),
      minerals: latestMinerals ? mineralSummary(latestMinerals) : null,
      can: { write: actor.permissions.has('risk:write') },
    };
  }

  /** Recomputes one supplier or every scored supplier; returns the level changes. */
  async recompute(input: { supplier?: string }, actor: Actor) {
    requirePermission(actor, 'risk:write');
    if (input.supplier) {
      const s = await this.supplierRow(this.db, input.supplier);
      await this.refresh([s.id]);
      return { recomputed: 1, detail: await this.get(s.id, actor) };
    }
    const r = await this.refreshAll();
    return { recomputed: r.recomputed, changed: r.changed };
  }

  /** Nightly (and on demand): every scored supplier plus those already holding a score. */
  async refreshAll() {
    const ids = await this.db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(inArray(suppliers.status, [...SCORED_STATUSES]));
    const held = await this.db.select({ id: supplierRiskScores.supplierId }).from(supplierRiskScores);
    const all = [...new Set([...ids.map((r) => r.id), ...held.map((r) => r.id)])];
    let changed = 0;
    for (let i = 0; i < all.length; i += 200) {
      changed += await this.refresh(all.slice(i, i + 200));
    }
    return { recomputed: all.length, changed };
  }

  /** Recomputes and stores the given suppliers; mails risk managers when one rises to high or above. */
  async refresh(supplierIds: string[], db: DbOrTx = this.db): Promise<number> {
    if (!supplierIds.length) return 0;
    const computed = await this.compute(db, supplierIds);
    let changed = 0;
    for (const [id, c] of computed) {
      const [prev] = await db.select().from(supplierRiskScores).where(eq(supplierRiskScores.supplierId, id));
      const row = await this.store(db, id, c, prev);
      if (prev && prev.level !== row.level) changed++;
      if (
        prev &&
        LEVEL_RANK[row.level] > LEVEL_RANK[prev.level] &&
        LEVEL_RANK[row.level] >= LEVEL_RANK.high
      ) {
        await this.alert(db, row, prev.level);
      }
    }
    return changed;
  }

  private async store(
    db: DbOrTx,
    supplierId: string,
    c: { score: number; level: RiskLevel; dims: Dims },
    prev?: ScoreRow,
  ): Promise<ScoreRow> {
    const now = new Date();
    const levelChanged = prev && prev.level !== c.level;
    const values = {
      supplierId,
      score: c.score,
      level: c.level,
      dimensions: c.dims,
      computedAt: now,
      previousLevel: levelChanged ? prev.level : (prev?.previousLevel ?? null),
      levelChangedAt: levelChanged ? now : (prev?.levelChangedAt ?? null),
    };
    const [row] = (await db
      .insert(supplierRiskScores)
      .values(values)
      .onConflictDoUpdate({ target: supplierRiskScores.supplierId, set: values })
      .returning()) as [ScoreRow];
    return row;
  }

  private async alert(db: DbOrTx, row: ScoreRow, from: RiskLevel) {
    const s = await this.supplierById(db, row.supplierId);
    const lines = () =>
      RISK_DIMENSIONS.filter((d) => row.dimensions[d]?.score !== null)
        .map(
          (d) =>
            `- ${RISK_DIMENSION_LABELS[d]} ${row.dimensions[d].score}: ${row.dimensions[d].drivers[0] ?? ''}`,
        )
        .join('\n');
    for (const to of await this.managerEmails(db)) {
      await queueMail(db, {
        to,
        subject: () => t`[리스크 ${RISK_LEVEL_LABELS[row.level]}] ${s.name}`,
        body: () =>
          t`${s.code} ${s.name}의 공급 리스크가 ${RISK_LEVEL_LABELS[from]} → ${RISK_LEVEL_LABELS[row.level]}(${row.score}점)로 올라갔습니다.\n\n${lines()}\n\nClaude 또는 ChatGPT에서 "${s.name} 리스크 보여줘"라고 요청해 확인하세요.`,
        relatedType: 'supplier',
        relatedId: s.id,
      });
    }
  }

  /** Computes the risk of each supplier from SRM data (ADR-0016). */
  async compute(db: DbOrTx, ids: string[]) {
    const day = today();
    const out = new Map<string, { score: number; level: RiskLevel; dims: Dims }>();
    if (!ids.length) return out;
    const sup = await db
      .select({ id: suppliers.id, grade: suppliers.grade })
      .from(suppliers)
      .where(inArray(suppliers.id, ids));

    // financial: the two latest statements
    const fin = await db
      .select()
      .from(supplierFinancials)
      .where(inArray(supplierFinancials.supplierId, ids))
      .orderBy(desc(supplierFinancials.fiscalYear));

    // supply: single-source items and the share of the 12-month order value
    const single = await this.singleSourceRows(db, ids);
    const start = addDays(day, -365);
    const spend = await db
      .select({
        supplierId: purchaseOrders.supplierId,
        currency: purchaseOrders.currency,
        amount: sql<string>`sum(${purchaseOrders.totalAmount})`,
      })
      .from(purchaseOrders)
      .where(
        and(
          inArray(purchaseOrders.status, ['issued', 'confirmed', 'closed']),
          gte(purchaseOrders.issuedAt, new Date(`${start}T00:00:00Z`)),
        ),
      )
      .groupBy(purchaseOrders.supplierId, purchaseOrders.currency);
    // Amounts are compared in the base currency at the latest rate; a currency without a rate
    // keeps its own pool, so its suppliers are still ranked against each other.
    const rateRows = await db
      .select({ currency: exchangeRates.currency, rate: exchangeRates.rate })
      .from(exchangeRates)
      .where(lte(exchangeRates.validFrom, day))
      .orderBy(asc(exchangeRates.currency), desc(exchangeRates.validFrom));
    const rates = new Map<string, number>([[BASE_CURRENCY, 1]]);
    for (const r of rateRows) if (!rates.has(r.currency)) rates.set(r.currency, Number(r.rate));
    const pool = (currency: string) => (rates.has(currency) ? BASE_CURRENCY : currency);
    const inPool = (r: { currency: string; amount: string }) =>
      Number(r.amount) * (rates.get(r.currency) ?? 1);
    const totals = new Map<string, number>();
    for (const r of spend) totals.set(pool(r.currency), (totals.get(pool(r.currency)) ?? 0) + inPool(r));

    // performance
    const metrics = await measureMetrics(db, new Set(['po_otd', 'receipt_ppm', 'inspection_lar']), ids, {
      start,
      end: day,
    });
    const openNcrs = await db
      .select({ supplierId: ncrs.supplierId, n: count() })
      .from(ncrs)
      .where(and(inArray(ncrs.supplierId, ids), inArray(ncrs.status, ['open', 'issued'])))
      .groupBy(ncrs.supplierId);

    // compliance: current documents, ESG responses
    const docs = await db
      .select({
        supplierId: supplierDocuments.supplierId,
        docType: supplierDocuments.docType,
        expiresOn: supplierDocuments.expiresOn,
      })
      .from(supplierDocuments)
      .where(
        and(
          inArray(supplierDocuments.supplierId, ids),
          inArray(supplierDocuments.status, ['submitted', 'verified']),
        ),
      );
    const esg = await db
      .select({
        supplierId: esgResponses.supplierId,
        status: esgResponses.status,
        score: esgResponses.score,
        rating: esgResponses.rating,
        minerals: esgResponses.minerals,
        reviewedAt: esgResponses.reviewedAt,
        dueDate: esgCampaigns.dueDate,
        campaignStatus: esgCampaigns.status,
        launchedAt: esgCampaigns.launchedAt,
      })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(and(inArray(esgResponses.supplierId, ids), inArray(esgCampaigns.status, ['open', 'closed'])));

    const events = await db
      .select({
        supplierId: riskEvents.supplierId,
        code: riskEvents.code,
        title: riskEvents.title,
        severity: riskEvents.severity,
      })
      .from(riskEvents)
      .where(and(inArray(riskEvents.supplierId, ids), inArray(riskEvents.status, [...OPEN_EVENT])));

    for (const s of sup) {
      const mineFin = fin.filter((f) => f.supplierId === s.id);
      const financial = combine(financialFactors(finInput(mineFin[0]), finInput(mineFin[1])));

      let share: number | null = null;
      const mine = new Map<string, number>();
      for (const r of spend.filter((x) => x.supplierId === s.id))
        mine.set(pool(r.currency), (mine.get(pool(r.currency)) ?? 0) + inPool(r));
      for (const [p, amount] of mine) {
        const total = totals.get(p) ?? 0;
        if (total > 0) share = Math.max(share ?? 0, (amount / total) * 100);
      }
      const supply = supplyDimension(single.filter((x) => x.supplier.id === s.id).length, share);

      const m = metrics.get(s.id) ?? {};
      const performance = combine(
        performanceFactors({
          otd: m.po_otd?.value ?? null,
          ppm: m.receipt_ppm?.value ?? null,
          lar: m.inspection_lar?.value ?? null,
          grade: s.grade,
          openNcrs: openNcrs.find((n) => n.supplierId === s.id)?.n ?? 0,
        }),
      );

      const factors: Factor[] = [];
      const mineDocs = docs.filter((d) => d.supplierId === s.id);
      // A document type counts as expired only when no current copy of the type is still valid.
      const byType = new Map<string, string | null>();
      for (const d of mineDocs) {
        const cur = byType.get(d.docType);
        const exp = d.expiresOn;
        if (cur === undefined || exp === null || (cur !== null && exp > cur)) byType.set(d.docType, exp);
      }
      const label = (type: string) =>
        SUPPLIER_DOC_TYPE_LABELS[type as SupplierDocType]?.split(' (')[0] ?? type;
      const expired = [...byType].filter(([, e]) => e && e < day).map(([type]) => label(type));
      const expiring = [...byType]
        .filter(([, e]) => e && e >= day && daysBetween(day, e) <= 30)
        .map(([type]) => label(type));
      const df = documentFactor(expired, expiring);
      if (df) factors.push(df);
      else if (byType.size) factors.push({ score: 0, text: t`인증·서류 유효` });

      const mineEsg = esg.filter((e) => e.supplierId === s.id);
      const accepted = mineEsg
        .filter((e) => e.status === 'accepted' && e.score !== null)
        .sort((a, b) => +b.reviewedAt! - +a.reviewedAt!)[0];
      const overdue = mineEsg.some(
        (e) =>
          (e.status === 'expired' ||
            (['requested', 'draft', 'returned'].includes(e.status) &&
              e.dueDate !== null &&
              e.dueDate < day)) &&
          (!accepted || (e.launchedAt && accepted.reviewedAt && e.launchedAt > accepted.reviewedAt)),
      );
      factors.push(...esgFactor(accepted?.score ?? null, accepted?.rating ?? null, overdue));
      const mf = mineralFactor(accepted?.minerals ?? null);
      if (mf) factors.push(mf);
      const compliance = worst(factors);

      const ev = eventsDimension(events.filter((e) => e.supplierId === s.id));
      const dims: Dims = { financial, supply, performance, compliance, events: ev };
      const o = overall(dims);
      out.set(s.id, { ...o, dims });
    }
    return out;
  }

  // ================================================================ single source

  async singleSource(input: RiskSingleSourceInput, actor: Actor): Promise<Page<SingleSourceRow>> {
    requirePermission(actor, 'risk:read');
    let rows = await this.singleSourceRows(this.db);
    if (input.riskyOnly) rows = rows.filter((r) => r.risk && LEVEL_RANK[r.risk.level] >= LEVEL_RANK.high);
    if (input.q) {
      const q = input.q.toLowerCase();
      rows = rows.filter(
        (r) => r.item.code.toLowerCase().includes(q) || r.item.name.toLowerCase().includes(q),
      );
    }
    rows.sort(
      (a, b) => (b.risk?.score ?? -1) - (a.risk?.score ?? -1) || a.item.code.localeCompare(b.item.code),
    );
    const start = (input.page - 1) * input.pageSize;
    return {
      items: rows.slice(start, start + input.pageSize),
      page: input.page,
      pageSize: input.pageSize,
      total: rows.length,
    };
  }

  /** Active items whose AVL has exactly one approved or conditional, currently valid source. */
  private async singleSourceRows(db: DbOrTx, supplierIds?: string[]): Promise<SingleSourceRow[]> {
    const day = today();
    const valid = and(
      inArray(avlEntries.status, ['approved', 'conditional']),
      sql`${avlEntries.itemId} is not null`,
      or(isNull(avlEntries.validTo), gte(avlEntries.validTo, day)),
      or(isNull(avlEntries.validFrom), sql`${avlEntries.validFrom} <= ${day}`),
    );
    const singles = db
      .select({ itemId: avlEntries.itemId })
      .from(avlEntries)
      .where(valid)
      .groupBy(avlEntries.itemId)
      .having(sql`count(*) = 1`);
    const rows = await db
      .select({
        item: {
          id: items.id,
          code: items.code,
          name: items.name,
          uom: items.uom,
          categoryId: items.categoryId,
        },
        supplier: { id: suppliers.id, code: suppliers.code, name: suppliers.name },
        avlStatus: avlEntries.status,
        score: supplierRiskScores.score,
        level: supplierRiskScores.level,
      })
      .from(avlEntries)
      .innerJoin(items, eq(items.id, avlEntries.itemId))
      .innerJoin(suppliers, eq(suppliers.id, avlEntries.supplierId))
      .leftJoin(supplierRiskScores, eq(supplierRiskScores.supplierId, avlEntries.supplierId))
      .where(
        and(
          valid,
          eq(items.status, 'active'),
          inArray(avlEntries.itemId, singles),
          supplierIds ? inArray(avlEntries.supplierId, supplierIds) : undefined,
        ),
      );
    const evs = rows.length
      ? await db
          .select({ supplierId: riskEvents.supplierId, n: count() })
          .from(riskEvents)
          .where(
            and(
              inArray(riskEvents.status, [...OPEN_EVENT]),
              inArray(riskEvents.supplierId, [...new Set(rows.map((r) => r.supplier.id))]),
            ),
          )
          .groupBy(riskEvents.supplierId)
      : [];
    return rows.map((r) => ({
      item: r.item,
      supplier: r.supplier,
      avlStatus: r.avlStatus,
      avlStatusLabel: AVL_STATUS_LABELS[r.avlStatus as keyof typeof AVL_STATUS_LABELS] ?? r.avlStatus,
      risk:
        r.score !== null && r.level
          ? { score: r.score, level: r.level, levelLabel: RISK_LEVEL_LABELS[r.level] }
          : null,
      openEvents: evs.find((e) => e.supplierId === r.supplier.id)?.n ?? 0,
    }));
  }

  // ================================================================ events

  async listEvents(input: RiskEventListInput, actor: Actor): Promise<Page<RiskEventView>> {
    requirePermission(actor, 'risk:read');
    const where: SQL[] = [];
    if (input.supplier)
      where.push(eq(riskEvents.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.statuses?.length) where.push(inArray(riskEvents.status, input.statuses));
    if (input.open) where.push(inArray(riskEvents.status, [...OPEN_EVENT]));
    if (input.categories?.length) where.push(inArray(riskEvents.category, input.categories));
    const cond = where.length ? and(...where) : undefined;
    const [total] = await this.db.select({ n: count() }).from(riskEvents).where(cond);
    const rows = await this.db
      .select()
      .from(riskEvents)
      .where(cond)
      .orderBy(
        sql`case ${riskEvents.status} when 'open' then 0 when 'monitoring' then 1 else 2 end`,
        sql`case ${riskEvents.severity} when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`,
        desc(riskEvents.occurredOn),
        desc(riskEvents.id),
      )
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: await this.eventViews(this.db, rows),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async getEvent(eventId: string, actor: Actor, db: DbOrTx = this.db) {
    requirePermission(actor, 'risk:read');
    const [r] = await db.select().from(riskEvents).where(eq(riskEvents.id, eventId));
    if (!r) throw notFound(t`리스크 이벤트`, eventId);
    const [v] = await this.eventViews(db, [r]);
    return v!;
  }

  async createEvent(input: RiskEventCreateInput, actor: Actor) {
    requirePermission(actor, 'risk:write');
    return this.db.transaction(async (tx) => {
      const s = await this.supplierRow(tx, input.supplier);
      const day = today();
      const occurredOn = input.occurredOn ?? day;
      if (occurredOn > day) throw new DomainError('VALIDATION', t`발생일이 미래입니다.`);
      const code = await nextNumber(tx, 'risk_event', {
        prefix: 'RSK',
        period: day.slice(0, 4),
        pad: 4,
      });
      const [row] = (await tx
        .insert(riskEvents)
        .values({
          code,
          supplierId: s.id,
          category: input.category,
          severity: input.severity,
          title: input.title,
          description: input.description,
          occurredOn,
          source: input.source ?? null,
          impact: input.impact ?? null,
          mitigation: input.mitigation ?? null,
          reportedBy: actor.userId,
        })
        .returning()) as [EventRow];
      await appendAudit(tx, {
        ...actor.audit,
        action: 'risk.event.create',
        entityType: 'risk_event',
        entityId: row.id,
        summary: t`리스크 이벤트 ${code} ${s.name} [${RISK_SEVERITY_LABELS[row.severity]}] ${row.title}`,
      });
      await this.refresh([s.id], tx);
      return { event: await this.getEvent(row.id, actor, tx), risk: await this.scoreOf(tx, s.id) };
    });
  }

  async updateEvent(input: RiskEventUpdateInput, actor: Actor) {
    requirePermission(actor, 'risk:write');
    return this.db.transaction(async (tx) => {
      const e = await this.lockEvent(tx, input.eventId);
      if (e.status === 'closed') throw invalidState(t`종결된 이벤트입니다.`);
      const changes: string[] = [];
      const set: Partial<typeof riskEvents.$inferInsert> = {};
      if (input.severity && input.severity !== e.severity) {
        set.severity = input.severity;
        changes.push(t`심각도 ${RISK_SEVERITY_LABELS[e.severity]} → ${RISK_SEVERITY_LABELS[input.severity]}`);
      }
      if (input.status && input.status !== e.status) {
        set.status = input.status;
        changes.push(
          t`상태 ${RISK_EVENT_STATUS_LABELS[e.status]} → ${RISK_EVENT_STATUS_LABELS[input.status]}`,
        );
      }
      if (input.title !== undefined) set.title = input.title;
      if (input.description !== undefined) set.description = input.description;
      if (input.impact !== undefined) set.impact = input.impact;
      if (input.mitigation !== undefined) {
        set.mitigation = input.mitigation;
        changes.push(t`대응 계획 수정`);
      }
      const note = input.note || (changes.length ? changes.join(', ') : null);
      if (note) set.notes = [...e.notes, { at: new Date().toISOString(), by: actor.name, text: note }];
      if (!Object.keys(set).length) throw new DomainError('VALIDATION', t`바꿀 내용이 없습니다.`);
      await tx.update(riskEvents).set(set).where(eq(riskEvents.id, e.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'risk.event.update',
        entityType: 'risk_event',
        entityId: e.id,
        summary: t`리스크 이벤트 ${e.code} 수정${note ? `: ${note}` : ''}`,
      });
      if (set.severity || set.status) await this.refresh([e.supplierId], tx);
      return { event: await this.getEvent(e.id, actor, tx), risk: await this.scoreOf(tx, e.supplierId) };
    });
  }

  async closeEvent(input: { eventId: string; comment: string }, actor: Actor) {
    requirePermission(actor, 'risk:write');
    return this.db.transaction(async (tx) => {
      const e = await this.lockEvent(tx, input.eventId);
      if (e.status === 'closed') throw invalidState(t`이미 종결된 이벤트입니다.`);
      const now = new Date();
      await tx
        .update(riskEvents)
        .set({
          status: 'closed',
          closedAt: now,
          closedBy: actor.userId,
          closeComment: input.comment,
          notes: [...e.notes, { at: now.toISOString(), by: actor.name, text: t`종결: ${input.comment}` }],
        })
        .where(eq(riskEvents.id, e.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'risk.event.close',
        entityType: 'risk_event',
        entityId: e.id,
        summary: t`리스크 이벤트 ${e.code} 종결: ${input.comment}`,
      });
      await this.refresh([e.supplierId], tx);
      return { event: await this.getEvent(e.id, actor, tx), risk: await this.scoreOf(tx, e.supplierId) };
    });
  }

  // ================================================================ financials

  async listFinancials(supplierRef: string, actor: Actor) {
    requirePermission(actor, 'risk:read');
    const s = await this.supplierRow(this.db, supplierRef);
    const rows = await this.db
      .select()
      .from(supplierFinancials)
      .where(eq(supplierFinancials.supplierId, s.id))
      .orderBy(desc(supplierFinancials.fiscalYear));
    return {
      supplier: { id: s.id, code: s.code, name: s.name },
      financials: rows.map(financialView),
      risk: await this.scoreOf(this.db, s.id),
    };
  }

  /** Latest fiscal year of every scored supplier (or none yet), searchable and paged. */
  async listFinancialsAll(input: RiskFinancialListInput, actor: Actor) {
    requirePermission(actor, 'risk:read');
    const latest = this.db
      .select({
        supplierId: supplierFinancials.supplierId,
        year: sql<number>`max(${supplierFinancials.fiscalYear})`.as('year'),
        years: sql<number>`count(*)::int`.as('years'),
      })
      .from(supplierFinancials)
      .groupBy(supplierFinancials.supplierId)
      .as('latest');
    const where: SQL[] = [inArray(suppliers.status, [...SCORED_STATUSES])];
    if (input.q) {
      const q = `%${input.q}%`;
      where.push(or(ilike(suppliers.name, q), ilike(suppliers.code, q))!);
    }
    const coverage = input.coverage ?? [];
    if (coverage.length === 1)
      where.push(
        coverage[0] === 'registered' ? sql`${latest.year} is not null` : sql`${latest.year} is null`,
      );
    const cond = and(...where);
    const [total] = await this.db
      .select({ n: count() })
      .from(suppliers)
      .leftJoin(latest, eq(latest.supplierId, suppliers.id))
      .where(cond);
    const rows = await this.db
      .select({
        supplier: { id: suppliers.id, code: suppliers.code, name: suppliers.name },
        years: latest.years,
        fin: supplierFinancials,
        score: supplierRiskScores,
      })
      .from(suppliers)
      .leftJoin(latest, eq(latest.supplierId, suppliers.id))
      .leftJoin(
        supplierFinancials,
        and(eq(supplierFinancials.supplierId, suppliers.id), eq(supplierFinancials.fiscalYear, latest.year)),
      )
      .leftJoin(supplierRiskScores, eq(supplierRiskScores.supplierId, suppliers.id))
      .where(cond)
      .orderBy(sql`${latest.year} is null`, asc(suppliers.name), asc(suppliers.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return {
      items: rows.map((r) => ({
        id: r.supplier.id,
        supplier: r.supplier,
        years: r.years ?? 0,
        latest: r.fin ? financialView(r.fin) : null,
        financialScore: r.score ? (r.score.dimensions.financial?.score ?? null) : null,
        level: r.score?.level ?? null,
        levelLabel: r.score ? RISK_LEVEL_LABELS[r.score.level] : null,
      })),
      page: input.page,
      pageSize: input.pageSize,
      total: total?.n ?? 0,
    };
  }

  async setFinancial(input: RiskFinancialSetInput, actor: Actor) {
    requirePermission(actor, 'risk:write');
    const thisYear = Number(today().slice(0, 4));
    if (input.fiscalYear > thisYear) throw new DomainError('VALIDATION', t`미래 회계연도입니다.`);
    return this.db.transaction(async (tx) => {
      const s = await this.supplierRow(tx, input.supplier);
      const { supplier: _s, ...rest } = input;
      const values = {
        supplierId: s.id,
        fiscalYear: input.fiscalYear,
        revenue: rest.revenue ?? null,
        operatingProfit: rest.operatingProfit ?? null,
        netIncome: rest.netIncome ?? null,
        totalAssets: rest.totalAssets ?? null,
        totalLiabilities: rest.totalLiabilities ?? null,
        currentAssets: rest.currentAssets ?? null,
        currentLiabilities: rest.currentLiabilities ?? null,
        creditRating: rest.creditRating ?? null,
        ratedBy: rest.ratedBy ?? null,
        source: rest.source ?? null,
        note: rest.note ?? null,
        updatedBy: actor.userId,
      };
      if (
        values.currentAssets !== null &&
        values.totalAssets !== null &&
        values.currentAssets > values.totalAssets
      )
        throw new DomainError('VALIDATION', t`유동자산이 자산총계보다 큽니다.`);
      if (
        values.currentLiabilities !== null &&
        values.totalLiabilities !== null &&
        values.currentLiabilities > values.totalLiabilities
      )
        throw new DomainError('VALIDATION', t`유동부채가 부채총계보다 큽니다.`);
      await tx
        .insert(supplierFinancials)
        .values(values)
        .onConflictDoUpdate({
          target: [supplierFinancials.supplierId, supplierFinancials.fiscalYear],
          set: { ...values, updatedAt: new Date() },
        });
      await appendAudit(tx, {
        ...actor.audit,
        action: 'risk.financial.set',
        entityType: 'supplier',
        entityId: s.id,
        summary: values.creditRating
          ? t`재무 정보 ${s.name} ${input.fiscalYear}년 (신용등급 ${values.creditRating})`
          : t`재무 정보 ${s.name} ${input.fiscalYear}년`,
      });
      await this.refresh([s.id], tx);
      const rows = await tx
        .select()
        .from(supplierFinancials)
        .where(eq(supplierFinancials.supplierId, s.id))
        .orderBy(desc(supplierFinancials.fiscalYear));
      return {
        supplier: { id: s.id, code: s.code, name: s.name },
        financials: rows.map(financialView),
        risk: await this.scoreOf(tx, s.id),
      };
    });
  }

  // ================================================================ clock

  /** Every six hours: recomputes all scores (nightly data such as metrics and expiries move slowly). */
  async tick() {
    return this.refreshAll();
  }

  // ================================================================ internals

  async scoreOf(db: DbOrTx, supplierId: string) {
    const [row] = await db
      .select()
      .from(supplierRiskScores)
      .where(eq(supplierRiskScores.supplierId, supplierId));
    if (!row) return null;
    const [s] = await this.summaries(db, [row]);
    return s ?? null;
  }

  private async summaries(db: DbOrTx, rows: ScoreRow[]): Promise<RiskSummary[]> {
    if (!rows.length) return [];
    const ids = [...new Set(rows.map((r) => r.supplierId))];
    const sup = await db
      .select({
        id: suppliers.id,
        code: suppliers.code,
        name: suppliers.name,
        status: suppliers.status,
        grade: suppliers.grade,
      })
      .from(suppliers)
      .where(inArray(suppliers.id, ids));
    const ev = await db
      .select({ supplierId: riskEvents.supplierId, n: count() })
      .from(riskEvents)
      .where(and(inArray(riskEvents.supplierId, ids), inArray(riskEvents.status, [...OPEN_EVENT])))
      .groupBy(riskEvents.supplierId);
    return rows.map((r) => {
      const dims = Object.fromEntries(
        RISK_DIMENSIONS.map((d) => [
          d,
          { ...(r.dimensions[d] ?? { score: null, drivers: [] }), label: RISK_DIMENSION_LABELS[d] },
        ]),
      ) as RiskSummary['dimensions'];
      const top = RISK_DIMENSIONS.filter((d) => (dims[d].score ?? 0) > 0)
        .sort((a, b) => (dims[b].score ?? 0) - (dims[a].score ?? 0))
        .slice(0, 3)
        .map((d) => `${dims[d].label}: ${dims[d].drivers[0] ?? ''}`);
      return {
        supplier: sup.find((s) => s.id === r.supplierId)!,
        score: r.score,
        level: r.level,
        levelLabel: RISK_LEVEL_LABELS[r.level],
        previousLevel: r.previousLevel,
        levelChangedAt: r.levelChangedAt?.toISOString() ?? null,
        dimensions: dims,
        topDrivers: top,
        openEvents: ev.find((e) => e.supplierId === r.supplierId)?.n ?? 0,
        computedAt: r.computedAt.toISOString(),
      };
    });
  }

  private async eventViews(db: DbOrTx, rows: EventRow[]): Promise<RiskEventView[]> {
    if (!rows.length) return [];
    const sup = await db
      .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
      .from(suppliers)
      .where(inArray(suppliers.id, [...new Set(rows.map((r) => r.supplierId))]));
    const uids = [...new Set(rows.map((r) => r.reportedBy).filter((x): x is string => !!x))];
    const names = uids.length
      ? new Map(
          (
            await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uids))
          ).map((u) => [u.id, u.name]),
        )
      : new Map<string, string>();
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      supplier: sup.find((s) => s.id === r.supplierId)!,
      category: r.category,
      categoryLabel: RISK_EVENT_CATEGORY_LABELS[r.category],
      severity: r.severity,
      severityLabel: RISK_SEVERITY_LABELS[r.severity],
      status: r.status,
      statusLabel: RISK_EVENT_STATUS_LABELS[r.status],
      title: r.title,
      description: r.description,
      occurredOn: r.occurredOn,
      source: r.source,
      impact: r.impact,
      mitigation: r.mitigation,
      notes: r.notes,
      reportedBy: r.reportedBy ? (names.get(r.reportedBy) ?? null) : null,
      closedAt: r.closedAt?.toISOString() ?? null,
      closeComment: r.closeComment,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  private async lockEvent(db: DbOrTx, id: string) {
    const [r] = await db.select().from(riskEvents).where(eq(riskEvents.id, id)).for('update').limit(1);
    if (!r) throw notFound(t`리스크 이벤트`, id);
    return r;
  }

  async supplierRow(db: DbOrTx, ref: string) {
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

  private async supplierById(db: DbOrTx, id: string) {
    const [s] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!s) throw notFound(t`협력사`, id);
    return s;
  }

  /** Active internal users holding risk:manage. */
  async managerEmails(db: DbOrTx) {
    const rows = await db
      .selectDistinct({ email: users.email })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(
        and(
          eq(users.status, 'active'),
          eq(users.userType, 'internal'),
          sql`'risk:manage' = any(${roles.permissions})`,
        ),
      );
    return rows.map((r) => r.email);
  }
}

function finInput(r: FinancialRow | undefined): FinancialInput | null {
  return r ?? null;
}

function financialView(r: FinancialRow): FinancialView {
  const equity =
    r.totalAssets !== null && r.totalLiabilities !== null ? r.totalAssets - r.totalLiabilities : null;
  const pct = (n: number) => Math.round(n * 10) / 10;
  return {
    id: r.id,
    fiscalYear: r.fiscalYear,
    revenue: r.revenue,
    operatingProfit: r.operatingProfit,
    netIncome: r.netIncome,
    totalAssets: r.totalAssets,
    totalLiabilities: r.totalLiabilities,
    currentAssets: r.currentAssets,
    currentLiabilities: r.currentLiabilities,
    creditRating: r.creditRating,
    ratedBy: r.ratedBy,
    source: r.source,
    note: r.note,
    ratios: {
      debtRatio: equity !== null && equity > 0 ? pct((r.totalLiabilities! / equity) * 100) : null,
      currentRatio:
        r.currentAssets !== null && r.currentLiabilities
          ? pct((r.currentAssets / r.currentLiabilities) * 100)
          : null,
      operatingMargin:
        r.operatingProfit !== null && r.revenue ? pct((r.operatingProfit / r.revenue) * 100) : null,
    },
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function mineralSummary(m: MineralDeclaration) {
  const byStatus: Record<string, number> = {};
  for (const s of m.smelters) byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
  return { metals: m.metals, policy: m.policy ?? null, smelters: m.smelters.length, byStatus };
}
