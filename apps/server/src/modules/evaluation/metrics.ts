import {
  contracts,
  type DbOrTx,
  type EvaluationMetricSource,
  type EvaluationMetricValue,
  esgCampaigns,
  esgResponses,
  goodsReceiptLines,
  goodsReceipts,
  inspectionLots,
  poLines,
  purchaseOrders,
  rfxEvents,
  rfxQuoteLines,
  rfxQuotes,
  rfxRounds,
  rfxSuppliers,
  supplierDocuments,
} from '@zaidentia/db';
import { PO_OTD_GRACE_DAYS, SUPPLIER_DOC_TYPE_LABELS, type SupplierDocType } from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { addDays } from '../pricing/price.service.js';

type Metrics = Record<string, EvaluationMetricValue>;

const pct = (n: number) => Math.round(n * 10) / 10;

/**
 * Measures the automatic metrics of a sheet for each supplier from SRM data (ADR-0013).
 * A metric without data in the period is `value: null` (the criterion becomes not applicable).
 */
export async function measureMetrics(
  db: DbOrTx,
  sources: ReadonlySet<EvaluationMetricSource>,
  supplierIds: string[],
  period: { start: string; end: string },
): Promise<Map<string, Metrics>> {
  const out = new Map<string, Metrics>(supplierIds.map((id) => [id, {}]));
  if (!supplierIds.length) return out;
  const set = (supplierId: string, source: string, v: EvaluationMetricValue) => {
    out.get(supplierId)![source] = v;
  };

  if (sources.has('quality_cert') || sources.has('esg_cert')) {
    // Verified certificates valid on the last day of the period.
    const docs = await db
      .select({
        supplierId: supplierDocuments.supplierId,
        docType: supplierDocuments.docType,
        expiresOn: supplierDocuments.expiresOn,
      })
      .from(supplierDocuments)
      .where(
        and(
          inArray(supplierDocuments.supplierId, supplierIds),
          eq(supplierDocuments.status, 'verified'),
          inArray(supplierDocuments.docType, ['iso9001', 'iatf16949', 'iso14001', 'iso45001']),
          or(isNull(supplierDocuments.issuedOn), lte(supplierDocuments.issuedOn, period.end)),
          or(isNull(supplierDocuments.expiresOn), gte(supplierDocuments.expiresOn, period.end)),
        ),
      );
    const label = (ty: string) => SUPPLIER_DOC_TYPE_LABELS[ty as SupplierDocType]?.split(' (')[0] ?? ty;
    for (const id of supplierIds) {
      const mine = docs.filter((d) => d.supplierId === id);
      if (sources.has('quality_cert')) {
        const q = mine.filter((d) => d.docType === 'iso9001' || d.docType === 'iatf16949');
        set(id, 'quality_cert', {
          value: q.length ? 100 : 0,
          detail: q.length
            ? t`${q.map((d) => `${label(d.docType)}${d.expiresOn ? ` (~${d.expiresOn})` : ''}`).join(', ')} 유효`
            : t`${period.end} 기준 확인된 유효 인증서 없음`,
        });
      }
      if (sources.has('esg_cert')) {
        const kinds = new Set(
          mine.filter((d) => d.docType === 'iso14001' || d.docType === 'iso45001').map((d) => d.docType),
        );
        set(id, 'esg_cert', {
          value: (kinds.size / 2) * 100,
          detail: kinds.size
            ? t`${[...kinds].map(label).join(', ')} 보유 (${kinds.size}/2)`
            : t`보유 인증 없음 (0/2)`,
        });
      }
    }
  }

  if (sources.has('contract_coverage')) {
    // A signed master/quality agreement in force on the last day of the period.
    const rows = await db
      .select({ supplierId: contracts.supplierId, kind: contracts.kind, code: contracts.code })
      .from(contracts)
      .where(
        and(
          inArray(contracts.supplierId, supplierIds),
          inArray(contracts.kind, ['master', 'quality']),
          isNotNull(contracts.signedAt),
          ne(contracts.status, 'cancelled'),
          lte(contracts.startDate, period.end),
          or(isNull(contracts.endDate), gte(contracts.endDate, period.end), eq(contracts.autoRenew, true)),
          or(isNull(contracts.terminationDate), gte(contracts.terminationDate, period.end)),
        ),
      );
    for (const id of supplierIds) {
      const kinds = new Set(rows.filter((r) => r.supplierId === id).map((r) => r.kind));
      const names = [
        kinds.has('master') ? t`기본거래계약` : null,
        kinds.has('quality') ? t`품질보증계약` : null,
      ].filter(Boolean);
      set(id, 'contract_coverage', {
        value: (kinds.size / 2) * 100,
        detail: names.length
          ? t`${names.join(', ')} 체결 (${kinds.size}/2)`
          : t`유효한 기본거래·품질보증 계약 없음 (0/2)`,
      });
    }
  }

  const periodFilter = and(
    isNotNull(rfxEvents.publishedAt),
    gte(rfxEvents.publishedAt, new Date(`${period.start}T00:00:00+09:00`)),
    lt(rfxEvents.publishedAt, new Date(`${addDays(period.end, 1)}T00:00:00+09:00`)),
    ne(rfxEvents.status, 'cancelled'),
  );

  if (sources.has('rfx_response_rate')) {
    const rows = await db
      .select({
        supplierId: rfxSuppliers.supplierId,
        invited: sql<number>`count(*)::int`,
        quoted: sql<number>`count(*) filter (where exists (select 1 from ${rfxQuotes} q where q.rfx_id = ${rfxSuppliers.rfxId} and q.supplier_id = ${rfxSuppliers.supplierId} and q.status = 'submitted'))::int`,
      })
      .from(rfxSuppliers)
      .innerJoin(rfxEvents, eq(rfxEvents.id, rfxSuppliers.rfxId))
      .where(and(inArray(rfxSuppliers.supplierId, supplierIds), periodFilter))
      .groupBy(rfxSuppliers.supplierId);
    for (const id of supplierIds) {
      const r = rows.find((x) => x.supplierId === id);
      set(
        id,
        'rfx_response_rate',
        r && r.invited > 0
          ? {
              value: pct((r.quoted / r.invited) * 100),
              detail: t`RFx ${r.invited}건 초대, ${r.quoted}건 견적 제출`,
            }
          : { value: null, detail: t`평가 기간에 초대된 RFx 없음` },
      );
    }
  }

  if (sources.has('rfx_price_index')) {
    // Opened rounds only: sealed prices are never used before opening.
    const lines = await db
      .select({
        rfxId: rfxQuotes.rfxId,
        round: rfxQuotes.round,
        supplierId: rfxQuotes.supplierId,
        currency: rfxQuotes.currency,
        lineId: rfxQuoteLines.rfxLineId,
        unitPrice: rfxQuoteLines.unitPrice,
      })
      .from(rfxQuoteLines)
      .innerJoin(rfxQuotes, eq(rfxQuotes.id, rfxQuoteLines.quoteId))
      .innerJoin(rfxEvents, eq(rfxEvents.id, rfxQuotes.rfxId))
      .innerJoin(rfxRounds, and(eq(rfxRounds.rfxId, rfxQuotes.rfxId), eq(rfxRounds.round, rfxQuotes.round)))
      .where(
        and(
          periodFilter,
          eq(rfxQuotes.status, 'submitted'),
          eq(rfxQuoteLines.noBid, false),
          isNotNull(rfxQuoteLines.unitPrice),
          isNotNull(rfxRounds.openedAt),
          sql`${rfxQuotes.rfxId} in (select rfx_id from ${rfxQuotes} where supplier_id in (${sql.join(
            supplierIds.map((s) => sql`${s}`),
            sql`, `,
          )}))`,
        ),
      );
    // Lowest price per (rfx, round, line, currency).
    const best = new Map<string, number>();
    for (const l of lines) {
      const k = `${l.rfxId}|${l.round}|${l.lineId}|${l.currency}`;
      const p = l.unitPrice!;
      if (p > 0 && (!best.has(k) || p < best.get(k)!)) best.set(k, p);
    }
    // Each supplier's last opened round per RFx.
    const lastRound = new Map<string, number>();
    for (const l of lines) {
      const k = `${l.rfxId}|${l.supplierId}`;
      lastRound.set(k, Math.max(lastRound.get(k) ?? 0, l.round));
    }
    for (const id of supplierIds) {
      const ratios: number[] = [];
      const rfxs = new Set<string>();
      for (const l of lines) {
        if (l.supplierId !== id || l.round !== lastRound.get(`${l.rfxId}|${id}`) || !l.unitPrice) continue;
        const min = best.get(`${l.rfxId}|${l.round}|${l.lineId}|${l.currency}`);
        if (!min) continue;
        ratios.push(Math.min(1, min / l.unitPrice));
        rfxs.add(l.rfxId);
      }
      set(
        id,
        'rfx_price_index',
        ratios.length
          ? {
              value: pct((ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100),
              detail: t`개찰된 RFx ${rfxs.size}건 ${ratios.length}개 품목 (최저가 ${ratios.filter((r) => r === 1).length}개)`,
            }
          : { value: null, detail: t`평가 기간에 개찰된 견적 없음` },
      );
    }
  }

  if (sources.has('po_otd')) {
    // Order lines due in the period: on time when fully received by the due date + grace.
    // Lines left open on a short-closed order are not counted (the buyer stopped them).
    const due = sql<string>`coalesce(${poLines.promisedDate}, ${poLines.needDate})`;
    const rows = await db
      .select({
        supplierId: purchaseOrders.supplierId,
        due,
        completedOn: poLines.completedOn,
        poStatus: purchaseOrders.status,
      })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .where(
        and(
          inArray(purchaseOrders.supplierId, supplierIds),
          inArray(purchaseOrders.status, ['issued', 'confirmed', 'closed']),
          eq(poLines.status, 'open'),
          sql`${due} >= ${period.start}`,
          sql`${due} <= ${period.end}`,
        ),
      );
    for (const id of supplierIds) {
      const mine = rows.filter((r) => r.supplierId === id && (r.completedOn || r.poStatus !== 'closed'));
      const onTime = mine.filter((r) => r.completedOn && r.completedOn <= addDays(r.due, PO_OTD_GRACE_DAYS));
      set(
        id,
        'po_otd',
        mine.length
          ? {
              value: pct((onTime.length / mine.length) * 100),
              detail: t`납기 라인 ${mine.length}개 중 ${onTime.length}개 정시 입고`,
            }
          : { value: null, detail: t`평가 기간에 납기인 발주 라인 없음` },
      );
    }
  }

  if (sources.has('receipt_ppm')) {
    const rows = await db
      .select({
        supplierId: goodsReceipts.supplierId,
        accepted: sql<string>`sum(${goodsReceiptLines.acceptedQty})`,
        rejected: sql<string>`sum(${goodsReceiptLines.rejectedQty})`,
        receipts: sql<string>`count(distinct ${goodsReceipts.id})`,
      })
      .from(goodsReceiptLines)
      .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.receiptId))
      .where(
        and(
          inArray(goodsReceipts.supplierId, supplierIds),
          gte(goodsReceipts.receivedOn, period.start),
          lte(goodsReceipts.receivedOn, period.end),
        ),
      )
      .groupBy(goodsReceipts.supplierId);
    for (const id of supplierIds) {
      const r = rows.find((x) => x.supplierId === id);
      const total = r ? Number(r.accepted) + Number(r.rejected) : 0;
      set(
        id,
        'receipt_ppm',
        total > 0
          ? {
              value: Math.round((Number(r!.rejected) / total) * 1_000_000),
              detail: t`입고 ${r!.receipts}건, 수량 ${total.toLocaleString(intlLocale())} 중 불합격 ${Number(r!.rejected).toLocaleString(intlLocale())}`,
            }
          : { value: null, detail: t`평가 기간 입고 없음` },
      );
    }
  }

  if (sources.has('inspection_lar')) {
    // Lots judged in the period (by inspection date); pending lots do not count yet.
    const rows = await db
      .select({
        supplierId: inspectionLots.supplierId,
        judged: sql<string>`count(*)`,
        accepted: sql<string>`count(*) filter (where ${inspectionLots.status} = 'accepted')`,
      })
      .from(inspectionLots)
      .where(
        and(
          inArray(inspectionLots.supplierId, supplierIds),
          inArray(inspectionLots.status, ['accepted', 'rejected']),
          gte(inspectionLots.receivedOn, period.start),
          lte(inspectionLots.receivedOn, period.end),
        ),
      )
      .groupBy(inspectionLots.supplierId);
    for (const id of supplierIds) {
      const r = rows.find((x) => x.supplierId === id);
      const judged = r ? Number(r.judged) : 0;
      set(
        id,
        'inspection_lar',
        judged > 0
          ? {
              value: Math.round((Number(r!.accepted) / judged) * 1000) / 10,
              detail: t`수입검사 ${judged}로트 중 합격 ${r!.accepted}로트`,
            }
          : { value: null, detail: t`평가 기간 수입검사 없음` },
      );
    }
  }
  if (sources.has('esg_score')) {
    // The latest accepted self-assessment reviewed by the end of the period.
    const rows = await db
      .select({
        supplierId: esgResponses.supplierId,
        score: esgResponses.score,
        rating: esgResponses.rating,
        reviewedAt: esgResponses.reviewedAt,
        campaign: esgCampaigns.code,
      })
      .from(esgResponses)
      .innerJoin(esgCampaigns, eq(esgCampaigns.id, esgResponses.campaignId))
      .where(
        and(
          inArray(esgResponses.supplierId, supplierIds),
          eq(esgResponses.status, 'accepted'),
          sql`${esgResponses.reviewedAt}::date <= ${period.end}`,
        ),
      );
    for (const id of supplierIds) {
      const latest = rows
        .filter((r) => r.supplierId === id && r.score !== null)
        .sort((a, b) => +b.reviewedAt! - +a.reviewedAt!)[0];
      set(
        id,
        'esg_score',
        latest
          ? {
              value: latest.score,
              detail: t`${latest.campaign} 자가진단 ${latest.score}점 (${latest.rating ?? '-'}등급)`,
            }
          : { value: null, detail: t`확정된 ESG 자가진단 없음` },
      );
    }
  }
  return out;
}
