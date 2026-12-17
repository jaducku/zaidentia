import {
  asnLines,
  asns,
  auctionBids,
  auctionLines,
  auctions,
  type Db,
  type DbOrTx,
  files,
  goodsReceiptLines,
  goodsReceipts,
  items,
  type PoChange,
  poChangeRequests,
  poLines,
  priceRecords,
  purchaseOrders,
  rfxAwards,
  rfxEvents,
  rfxLines,
  suppliers,
  users,
} from '@zaidentia/db';
import {
  ASN_STATUS_LABELS,
  type AsnListInput,
  type Page,
  PO_ACK_DAYS,
  PO_CHANGE_STATUS_LABELS,
  PO_DELIVERY_REMINDER_DAYS,
  PO_PORTAL_STATUS_LABELS,
  PO_SOURCE_LABELS,
  PO_STATUS_LABELS,
  type PoChangeDecideInput,
  type PoChangeProposeInput,
  type PoCreateInput,
  type PoDeliveryInput,
  type PoListInput,
  type PoNewLine,
  type PoReceiveInput,
  type PortalAsnCreateInput,
  type PortalPoChangeInput,
  type PortalPoConfirmInput,
  type PoStatus,
  type PoUpdateInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { appendAudit } from '../../platform/audit.js';
import { DomainError, forbidden, invalidState, notFound } from '../../platform/errors.js';
import { DOCUMENT_TYPES, type FileStore } from '../../platform/files.js';
import { queueMail } from '../../platform/mail.js';
import { nextNumber } from '../../platform/numbering.js';
import { type Actor, requirePermission } from '../actor.js';
import type { ApprovalRequestRow, ApprovalService } from '../approvals/approval.service.js';
import { koDate } from '../contracts/render.js';
import { daysBetween } from '../onboarding/documents.service.js';
import { addDays, today } from '../pricing/price.service.js';

export const PO_APPROVAL = 'purchase_order';

type PoRow = typeof purchaseOrders.$inferSelect;
type LineRow = typeof poLines.$inferSelect;
type AsnRow = typeof asns.$inferSelect;
type Party = 'buyer' | 'supplier';

/** Statuses the supplier sees. */
const SENT: PoStatus[] = ['issued', 'confirmed', 'closed', 'cancelled'];
const LIVE: PoStatus[] = ['issued', 'confirmed'];

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toLocaleString(intlLocale(), { maximumFractionDigits: 4 });

export interface PoLineView {
  id: string;
  lineNo: number;
  item: { id: string; code: string; name: string; spec: string | null };
  qty: number;
  uom: string;
  unitPrice: number;
  amount: number;
  needDate: string;
  promisedDate: string | null;
  /** Promised date once confirmed, else the requested date. */
  dueDate: string;
  /** The supplier promised later than requested. */
  late: boolean;
  status: 'open' | 'cancelled';
  state: 'open' | 'partial' | 'received' | 'cancelled';
  stateLabel: string;
  receivedQty: number;
  rejectedQty: number;
  inTransitQty: number;
  /** Still to be received (ordered − accepted). */
  remainingQty: number;
  /** Still to be shipped (remaining − in transit). */
  shippableQty: number;
  completedOn: string | null;
  overdueDays: number | null;
  note: string | null;
}

export interface PoChangeView {
  id: string;
  seq: number;
  initiator: Party;
  initiatorLabel: string;
  kind: 'confirmation' | 'change';
  kindLabel: string;
  status: 'open' | 'accepted' | 'rejected' | 'withdrawn';
  statusLabel: string;
  reason: string | null;
  response: string | null;
  baseRevision: number;
  /** One readable line per change. */
  lines: string[];
  changes: PoChange[];
  createdBy: string | null;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface AsnView {
  id: string;
  code: string;
  poId: string;
  poCode: string;
  supplier: { id: string; code: string; name: string };
  status: 'shipped' | 'received' | 'cancelled';
  statusLabel: string;
  shipDate: string;
  eta: string | null;
  carrier: string | null;
  trackingNo: string | null;
  note: string | null;
  packingFile: { id: string; name: string } | null;
  lines: Array<{
    lineNo: number;
    poLineId: string;
    item: string;
    qty: number;
    uom: string;
    lotNo: string | null;
  }>;
  createdAt: string;
  receivedAt: string | null;
}

export interface ReceiptView {
  id: string;
  code: string;
  asnCode: string | null;
  receivedOn: string;
  note: string | null;
  receivedBy: string | null;
  lines: Array<{
    lineNo: number;
    item: string;
    acceptedQty: number;
    rejectedQty: number;
    rejectReason: string | null;
    lotNo: string | null;
    /** Incoming inspection of this line, if the item has an inspection plan (ADR-0015). */
    inspection: ReceiptInspection | null;
  }>;
}

export interface ReceiptInspection {
  lotId: string;
  code: string;
  status: 'pending' | 'accepted' | 'rejected';
  statusLabel: string;
  ncrCode: string | null;
  disposition: string | null;
}

/** Hooks the quality service sets (ADR-0015). */
export interface PoQualityHooks {
  /** Opens inspection lots for received lines; returns their codes. */
  afterReceipt(
    tx: DbOrTx,
    receipt: {
      po: { id: string; code: string; supplierId: string; ownerId: string | null };
      receiptId: string;
      receivedOn: string;
      lines: Array<{
        receiptLineId: string;
        poLineId: string;
        itemId: string;
        qty: number;
        lotNo: string | null;
      }>;
    },
    actor: Actor,
  ): Promise<string[]>;
  /** Why the order cannot close yet (inspection pending or rejected lots without disposition). */
  holdsClose(db: DbOrTx, poId: string): Promise<string | null>;
  receiptInspections(db: DbOrTx, receiptLineIds: string[]): Promise<Map<string, ReceiptInspection>>;
}

export interface PoSummary {
  id: string;
  code: string;
  supplier: { id: string; code: string; name: string };
  status: PoStatus;
  statusLabel: string;
  source: 'manual' | 'rfx' | 'auction';
  sourceLabel: string;
  currency: string;
  totalAmount: number;
  revision: number;
  lineCount: number;
  /** Earliest due date of a line still to be received. */
  nextDue: string | null;
  overdueLines: number;
  /** Received value ÷ ordered value, 0–100. */
  progress: number;
  openChange: { id: string; initiator: Party; kind: 'confirmation' | 'change' } | null;
  ackDueDate: string | null;
  owner: string | null;
  issuedAt: string | null;
  updatedAt: string;
}

export interface PoDetail extends PoSummary {
  paymentTerms: string | null;
  deliveryTerms: string | null;
  shipTo: string | null;
  note: string | null;
  rfx: { id: string; code: string; title: string } | null;
  auction: { id: string; code: string; title: string } | null;
  approvalRequestId: string | null;
  confirmedAt: string | null;
  closedAt: string | null;
  closeReason: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  lines: PoLineView[];
  changes: PoChangeView[];
  asns: AsnView[];
  receipts: ReceiptView[];
  warnings: string[];
  can: {
    edit: boolean;
    submit: boolean;
    cancel: boolean;
    close: boolean;
    propose: boolean;
    decide: boolean;
    receive: boolean;
  };
}

export interface DeliveryRow {
  poId: string;
  poCode: string;
  poStatus: PoStatus;
  supplier: { id: string; code: string; name: string };
  lineNo: number;
  item: { id: string; code: string; name: string };
  qty: number;
  uom: string;
  remainingQty: number;
  inTransitQty: number;
  needDate: string;
  promisedDate: string | null;
  dueDate: string;
  overdueDays: number | null;
  confirmed: boolean;
}

/** Packing lists come as PDF, scans or the shipper's spreadsheet. */
const PACKING_TYPES = [
  ...DOCUMENT_TYPES,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

/**
 * Purchase orders and supplier collaboration (ADR-0014): orders from awards or the price master,
 * approval, supplier confirmation and change requests, shipping notices and goods receipts.
 */
export class PoService {
  constructor(
    private readonly db: Db,
    private readonly approvals: ApprovalService,
    private readonly store: FileStore,
    private readonly opts: { portalUrl: string; companyName: string },
  ) {
    approvals.register(PO_APPROVAL, {
      onApproved: (tx, req, actor) => this.onApproved(tx, req, actor),
      onClosed: (tx, req, outcome, actor) => this.onApprovalClosed(tx, req, outcome, actor),
    });
  }

  /** Set by the quality service. */
  quality?: PoQualityHooks;

  // ================================================================ buyer: read

  async list(input: PoListInput, actor: Actor): Promise<Page<PoSummary>> {
    requirePermission(actor, 'po:read');
    const filters: SQL[] = [];
    if (input.statuses?.length) filters.push(inArray(purchaseOrders.status, input.statuses));
    if (input.supplier)
      filters.push(eq(purchaseOrders.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.mine && actor.userId) filters.push(eq(purchaseOrders.ownerId, actor.userId));
    if (input.q) {
      const like = `%${input.q}%`;
      filters.push(
        or(
          ilike(purchaseOrders.code, like),
          sql`exists (select 1 from ${suppliers} s where s.id = ${purchaseOrders.supplierId} and s.name ilike ${like})`,
          sql`exists (select 1 from ${poLines} l join ${items} i on i.id = l.item_id where l.po_id = ${purchaseOrders.id} and (i.code ilike ${like} or i.name ilike ${like}))`,
        )!,
      );
    }
    if (input.awaitingAck) {
      filters.push(
        or(
          eq(purchaseOrders.status, 'issued'),
          sql`exists (select 1 from ${poChangeRequests} c where c.po_id = ${purchaseOrders.id} and c.status = 'open')`,
        )!,
      );
    }
    if (input.overdue) {
      filters.push(inArray(purchaseOrders.status, LIVE));
      filters.push(
        sql`exists (select 1 from ${poLines} l where l.po_id = ${purchaseOrders.id} and l.status = 'open' and l.completed_on is null and coalesce(l.promised_date, l.need_date) < ${today()})`,
      );
    }
    const where = and(...filters);
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(purchaseOrders)
        .where(where)
        .orderBy(desc(purchaseOrders.updatedAt), desc(purchaseOrders.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(purchaseOrders).where(where),
    ]);
    return {
      items: await this.summaries(this.db, rows),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  async get(poId: string, actor: Actor, db: DbOrTx = this.db): Promise<PoDetail> {
    requirePermission(actor, 'po:read');
    return this.detail(db, await this.row(db, poId));
  }

  /** Open lines by due date across live orders: what is coming in, and what is late. */
  async delivery(input: PoDeliveryInput, actor: Actor): Promise<Page<DeliveryRow> & { overdue: number }> {
    requirePermission(actor, 'po:read');
    const due = sql<string>`coalesce(${poLines.promisedDate}, ${poLines.needDate})`;
    const filters: SQL[] = [
      inArray(purchaseOrders.status, LIVE),
      eq(poLines.status, 'open'),
      isNull(poLines.completedOn),
    ];
    if (input.supplier)
      filters.push(eq(purchaseOrders.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.item) filters.push(eq(poLines.itemId, (await this.itemRow(this.db, input.item)).id));
    if (input.from) filters.push(sql`${due} >= ${input.from}`);
    if (input.to) filters.push(sql`${due} <= ${input.to}`);
    if (input.overdueOnly) filters.push(sql`${due} < ${today()}`);
    const where = and(...filters);
    const base = this.db
      .select({ line: poLines, po: purchaseOrders, item: items, supplier: suppliers })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .innerJoin(items, eq(items.id, poLines.itemId))
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(where);
    const [rows, totals, late] = await Promise.all([
      base
        .orderBy(asc(due), asc(purchaseOrders.code), asc(poLines.lineNo), asc(poLines.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db
        .select({ total: count() })
        .from(poLines)
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
        .where(where),
      this.db
        .select({ total: count() })
        .from(poLines)
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
        .where(and(where, sql`${due} < ${today()}`)),
    ]);
    const transit = await this.inTransit(
      this.db,
      rows.map((r) => r.line.id),
    );
    const day = today();
    return {
      items: rows.map(({ line, po, item, supplier }) => {
        const dueDate = line.promisedDate ?? line.needDate;
        const lateDays = daysBetween(dueDate, day);
        return {
          poId: po.id,
          poCode: po.code,
          poStatus: po.status,
          supplier: { id: supplier.id, code: supplier.code, name: supplier.name },
          lineNo: line.lineNo,
          item: { id: item.id, code: item.code, name: item.name },
          qty: line.qty,
          uom: line.uom,
          remainingQty: r6(Math.max(0, line.qty - line.receivedQty)),
          inTransitQty: transit.get(line.id) ?? 0,
          needDate: line.needDate,
          promisedDate: line.promisedDate,
          dueDate,
          overdueDays: lateDays > 0 ? lateDays : null,
          confirmed: po.status === 'confirmed',
        };
      }),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
      overdue: late[0]?.total ?? 0,
    };
  }

  async listAsns(input: AsnListInput, actor: Actor): Promise<Page<AsnView>> {
    requirePermission(actor, 'po:read');
    const filters: SQL[] = [];
    if (input.poId) filters.push(eq(asns.poId, input.poId));
    if (input.supplier)
      filters.push(eq(asns.supplierId, (await this.supplierRow(this.db, input.supplier)).id));
    if (input.statuses?.length) filters.push(inArray(asns.status, input.statuses));
    const where = and(...filters);
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(asns)
        .where(where)
        .orderBy(desc(asns.createdAt), desc(asns.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      this.db.select({ total: count() }).from(asns).where(where),
    ]);
    return {
      items: await this.asnViews(this.db, rows),
      page: input.page,
      pageSize: input.pageSize,
      total: totals[0]?.total ?? 0,
    };
  }

  async getAsn(asnId: string, actor: Actor): Promise<AsnView> {
    requirePermission(actor, 'po:read');
    const [a] = await this.db.select().from(asns).where(eq(asns.id, asnId));
    if (!a) throw notFound(t`출하 통지`, asnId);
    return (await this.asnViews(this.db, [a]))[0]!;
  }

  /** The packing list of a shipping notice (access-checked, without the content). */
  async packingFile(asnId: string, actor: Actor) {
    const [a] = await this.db.select().from(asns).where(eq(asns.id, asnId));
    if (!a) throw notFound(t`출하 통지`, asnId);
    if (actor.supplierId) {
      if (a.supplierId !== actor.supplierId) throw notFound(t`출하 통지`, asnId);
    } else {
      requirePermission(actor, 'po:read');
    }
    if (!a.packingFileId) throw notFound(t`포장 명세서`, asnId);
    const [f] = await this.db.select().from(files).where(eq(files.id, a.packingFileId));
    if (!f) throw notFound(t`포장 명세서`, asnId);
    return f;
  }

  async openPackingFile(asnId: string, actor: Actor) {
    const f = await this.packingFile(asnId, actor);
    return this.store.read(this.db, f.id);
  }

  // ================================================================ buyer: write

  async create(input: PoCreateInput, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      let supplierId: string;
      let currency = input.currency?.toUpperCase() ?? 'KRW';
      let source: PoRow['source'] = 'manual';
      let rfxId: string | null = null;
      let auctionId: string | null = null;
      let paymentTerms = input.paymentTerms ?? null;
      let deliveryTerms = input.deliveryTerms ?? null;
      const lines: Array<Omit<typeof poLines.$inferInsert, 'poId' | 'lineNo'>> = [];

      if (input.fromRfxId) {
        const [rfx] = await tx.select().from(rfxEvents).where(eq(rfxEvents.id, input.fromRfxId));
        if (!rfx) throw notFound('RFx', input.fromRfxId);
        if (rfx.status !== 'awarded') throw invalidState(t`${rfx.code}는 아직 낙찰 확정 전입니다.`);
        const awarded = await tx
          .select({ award: rfxAwards, line: rfxLines })
          .from(rfxAwards)
          .innerJoin(rfxLines, eq(rfxLines.id, rfxAwards.rfxLineId))
          .where(and(eq(rfxAwards.rfxId, rfx.id), eq(rfxAwards.status, 'awarded')))
          .orderBy(asc(rfxLines.lineNo));
        const supplierIds = [...new Set(awarded.map((a) => a.award.supplierId))];
        if (input.supplier) {
          supplierId = (await this.supplierRow(tx, input.supplier)).id;
          if (!supplierIds.includes(supplierId))
            throw new DomainError('VALIDATION', t`${rfx.code}에서 이 협력사에 낙찰된 라인이 없습니다.`);
        } else if (supplierIds.length === 1) {
          supplierId = supplierIds[0]!;
        } else {
          const names = (await tx.select().from(suppliers).where(inArray(suppliers.id, supplierIds))).map(
            (s) => `${s.code} ${s.name}`,
          );
          throw new DomainError(
            'VALIDATION',
            t`${rfx.code}는 협력사 ${supplierIds.length}곳에 나눠 낙찰되었습니다. supplier를 지정하세요: ${names.join(', ')}`,
          );
        }
        const mine = awarded.filter((a) => a.award.supplierId === supplierId);
        const ordered = await this.orderedByAward(
          tx,
          mine.map((a) => a.award.id),
        );
        for (const { award, line } of mine) {
          const rest = r6(award.qty - (ordered.get(award.id) ?? 0));
          if (rest <= 0) continue;
          lines.push({
            itemId: line.itemId,
            qty: rest,
            uom: line.uom,
            unitPrice: award.unitPrice,
            amount: r2(rest * award.unitPrice),
            needDate: line.needBy ?? input.needDate ?? addDays(today(), award.leadTimeDays ?? 14),
            rfxAwardId: award.id,
            note: line.note,
          });
        }
        if (!lines.length) throw invalidState(t`${rfx.code}의 낙찰 수량은 이미 모두 발주했습니다.`);
        currency = mine[0]!.award.currency;
        source = 'rfx';
        rfxId = rfx.id;
      } else if (input.fromAuctionId) {
        const [auction] = await tx.select().from(auctions).where(eq(auctions.id, input.fromAuctionId));
        if (!auction) throw notFound(t`역경매`, input.fromAuctionId);
        if (auction.status !== 'awarded' || !auction.awardSupplierId)
          throw invalidState(t`${auction.code}는 아직 낙찰 확정 전입니다.`);
        const [dup] = await tx
          .select({ code: purchaseOrders.code })
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.auctionId, auction.id), ne(purchaseOrders.status, 'cancelled')));
        if (dup) throw invalidState(t`${auction.code}는 이미 ${dup.code}로 발주했습니다.`);
        const [bid] = await tx
          .select()
          .from(auctionBids)
          .where(
            and(eq(auctionBids.auctionId, auction.id), eq(auctionBids.supplierId, auction.awardSupplierId)),
          )
          .orderBy(asc(auctionBids.total))
          .limit(1);
        if (!bid) throw invalidState(t`낙찰 협력사의 입찰을 찾을 수 없습니다.`);
        const aLines = await tx
          .select()
          .from(auctionLines)
          .where(eq(auctionLines.auctionId, auction.id))
          .orderBy(asc(auctionLines.lineNo));
        for (const l of aLines) {
          const price = bid.lines.find((b) => b.lineId === l.id)?.unitPrice;
          if (price === undefined) throw invalidState(t`입찰에 라인 ${l.lineNo}의 단가가 없습니다.`);
          lines.push({
            itemId: l.itemId,
            qty: l.qty,
            uom: l.uom,
            unitPrice: price,
            amount: r2(l.qty * price),
            needDate: input.needDate ?? addDays(today(), 14),
            note: l.note,
          });
        }
        supplierId = auction.awardSupplierId;
        currency = auction.currency;
        source = 'auction';
        auctionId = auction.id;
        paymentTerms ??= auction.paymentTerms;
        deliveryTerms ??= auction.deliveryTerms;
      } else {
        supplierId = (await this.supplierRow(tx, input.supplier!)).id;
        for (const l of input.lines ?? []) lines.push(await this.newLine(tx, supplierId, currency, l));
      }

      const supplier = await this.supplierById(tx, supplierId);
      if (supplier.status !== 'approved')
        throw invalidState(t`${supplier.name}은(는) 승인된 협력사가 아닙니다 (${supplier.status}).`);
      const code = await nextNumber(tx, 'po', {
        prefix: 'PO',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          code,
          supplierId,
          currency,
          paymentTerms,
          deliveryTerms,
          shipTo: input.shipTo ?? null,
          note: input.note ?? null,
          source,
          rfxId,
          auctionId,
          ownerId: actor.userId,
          totalAmount: r2(lines.reduce((a, l) => a + (l.amount as number), 0)),
        })
        .returning();
      await tx.insert(poLines).values(lines.map((l, i) => ({ ...l, poId: po!.id, lineNo: i + 1 })));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.create',
        entityType: 'purchase_order',
        entityId: po!.id,
        summary: t`발주 작성 ${code}: ${supplier.name}, ${lines.length}개 라인 (${PO_SOURCE_LABELS[source]})`,
      });
      return this.detail(tx, po!);
    });
  }

  async update(input: PoUpdateInput, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      const po = await this.lock(tx, input.poId);
      if (po.status !== 'draft')
        throw invalidState(
          t`${PO_STATUS_LABELS[po.status]} 발주는 직접 고칠 수 없습니다. 변경 요청(po_change_request)을 쓰세요.`,
        );
      const header: Partial<PoRow> = {};
      for (const k of ['paymentTerms', 'deliveryTerms', 'shipTo', 'note'] as const) {
        if (input[k] !== undefined) header[k] = input[k] ?? null;
      }
      const lines = await this.lineRows(tx, po.id);
      for (const no of input.removeLines ?? []) {
        const l = lines.find((x) => x.lineNo === no);
        if (!l) throw notFound(t`발주 라인`, String(no));
        await tx.delete(poLines).where(eq(poLines.id, l.id));
      }
      for (const u of input.updateLines ?? []) {
        const l = lines.find((x) => x.lineNo === u.lineNo);
        if (!l || input.removeLines?.includes(u.lineNo)) throw notFound(t`발주 라인`, String(u.lineNo));
        const q = u.qty ?? l.qty;
        const p = u.unitPrice ?? l.unitPrice;
        await tx
          .update(poLines)
          .set({
            qty: q,
            unitPrice: p,
            amount: r2(q * p),
            needDate: u.needDate ?? l.needDate,
            note: u.note !== undefined ? (u.note ?? null) : l.note,
            ...(u.unitPrice !== undefined && u.unitPrice !== l.unitPrice ? { priceRecordId: null } : {}),
          })
          .where(eq(poLines.id, l.id));
      }
      let no = Math.max(0, ...lines.map((l) => l.lineNo));
      for (const n of input.addLines ?? []) {
        const v = await this.newLine(tx, po.supplierId, po.currency, n);
        await tx.insert(poLines).values({ ...v, poId: po.id, lineNo: ++no });
      }
      const total = await this.recomputeTotal(tx, po.id);
      if (total.lines === 0) throw new DomainError('VALIDATION', t`발주에는 라인이 하나 이상 있어야 합니다.`);
      await tx
        .update(purchaseOrders)
        .set({ ...header, totalAmount: total.amount, updatedAt: new Date() })
        .where(eq(purchaseOrders.id, po.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.update',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`발주 수정 ${po.code}`,
        data: {
          added: input.addLines?.length ?? 0,
          updated: input.updateLines?.length ?? 0,
          removed: input.removeLines?.length ?? 0,
        },
      });
      return this.detail(tx, await this.row(tx, po.id));
    });
  }

  /**
   * Draft → issued. Orders that only repeat an approved award (same or lower prices, within the
   * awarded quantity) are issued at once; everything else goes through approval.
   */
  async submit(input: { poId: string; reason?: string }, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      const po = await this.lock(tx, input.poId);
      if (po.status !== 'draft') throw invalidState(t`${PO_STATUS_LABELS[po.status]} 상태입니다.`);
      const lines = (await this.lineRows(tx, po.id)).filter((l) => l.status === 'open');
      if (!lines.length) throw new DomainError('VALIDATION', t`발주 라인이 없습니다.`);
      const supplier = await this.supplierById(tx, po.supplierId);
      if (supplier.status !== 'approved')
        throw invalidState(t`${supplier.name}은(는) 승인된 협력사가 아닙니다.`);
      if (!(await this.supplierRecipients(tx, po.supplierId)).length) {
        throw new DomainError(
          'VALIDATION',
          t`${supplier.name}에 활성 포털 계정이 없어 발주를 확인받을 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.`,
        );
      }
      const check = await this.priceCheck(tx, po, lines);
      if (check.coveredByAward) {
        await this.issue(tx, po, actor, input.reason ?? t`낙찰 결재로 갈음`);
        return this.detail(tx, await this.row(tx, po.id));
      }
      const req = await this.approvals.submit(
        tx,
        {
          subjectType: PO_APPROVAL,
          subjectId: po.id,
          title: t`${po.code} ${supplier.name} 발주`,
          snapshot: {
            poCode: po.code,
            supplier: `${supplier.code} ${supplier.name}`,
            source: PO_SOURCE_LABELS[po.source],
            currency: po.currency,
            total: po.totalAmount,
            paymentTerms: po.paymentTerms,
            deliveryTerms: po.deliveryTerms,
            lines: check.lines,
            aboveMaster: check.lines.filter((l) => l.diffPct !== null && l.diffPct > 0).length,
            withoutMaster: check.lines.filter((l) => l.masterPrice === null).length,
          },
          amount: po.totalAmount,
          currency: po.currency,
          reason: input.reason,
        },
        actor,
      );
      await tx
        .update(purchaseOrders)
        .set({ status: 'approving', approvalRequestId: req.id, updatedAt: new Date() })
        .where(eq(purchaseOrders.id, po.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.submit',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`발주 결재 상신 ${po.code} (${fmt(po.totalAmount)} ${po.currency})`,
        data: { reason: input.reason ?? null, approvalRequestId: req.id },
      });
      return this.detail(tx, await this.row(tx, po.id));
    });
  }

  private async onApproved(tx: DbOrTx, req: ApprovalRequestRow, actor: Actor) {
    const po = await this.lock(tx, req.subjectId);
    if (po.status !== 'approving') return;
    await this.issue(tx, po, actor, t`결재 승인`);
  }

  private async onApprovalClosed(
    tx: DbOrTx,
    req: ApprovalRequestRow,
    outcome: 'rejected' | 'withdrawn',
    actor: Actor,
  ) {
    const po = await this.lock(tx, req.subjectId);
    if (po.status !== 'approving') return;
    await tx
      .update(purchaseOrders)
      .set({ status: 'draft', updatedAt: new Date() })
      .where(eq(purchaseOrders.id, po.id));
    await this.mailOwner(
      tx,
      po,
      () => (outcome === 'rejected' ? t`[발주 반려] ${po.code}` : t`[발주 회수] ${po.code}`),
      () =>
        outcome === 'rejected'
          ? t`${po.code} 결재가 반려되어 작성중으로 돌아왔습니다.`
          : t`${po.code} 결재가 회수되어 작성중으로 돌아왔습니다.`,
    );
    await appendAudit(tx, {
      ...actor.audit,
      action: `po.approval.${outcome}`,
      entityType: 'purchase_order',
      entityId: po.id,
      summary: outcome === 'rejected' ? t`발주 결재 반려 ${po.code}` : t`발주 결재 회수 ${po.code}`,
    });
  }

  private async issue(tx: DbOrTx, po: PoRow, actor: Actor, why: string) {
    const now = new Date();
    const ack = addDays(today(), PO_ACK_DAYS);
    await tx
      .update(purchaseOrders)
      .set({ status: 'issued', issuedAt: now, ackDueDate: ack, reminderStage: null, updatedAt: now })
      .where(eq(purchaseOrders.id, po.id));
    const lines = await this.lineViews(tx, po.id);
    await this.mailSupplier(
      tx,
      po,
      () => t`[발주] ${po.code} ${this.opts.companyName}`,
      () =>
        t`${this.opts.companyName}에서 발주를 보냈습니다.\n\n${po.code} · ${lines.length}개 라인 · ${fmt(po.totalAmount)} ${po.currency}\n${lines
          .slice(0, 20)
          .map(
            (l) => t`${l.lineNo}. ${l.item.code} ${l.item.name} ${fmt(l.qty)} ${l.uom} · 납기 ${l.needDate}`,
          )
          .join(
            '\n',
          )}${lines.length > 20 ? t`\n외 ${lines.length - 20}개` : ''}\n\n${koDate(ack)}까지 협력사 포털에서 납기를 확인(확약)해 주세요. 조건이 맞지 않으면 날짜·수량·단가 변경을 제안할 수 있습니다.\n${this.link(po.id)}`,
    );
    await appendAudit(tx, {
      ...actor.audit,
      action: 'po.issue',
      entityType: 'purchase_order',
      entityId: po.id,
      summary: t`발주 발행 ${po.code} (${why})`,
    });
  }

  async cancel(input: { poId: string; reason: string }, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      const po = await this.lock(tx, input.poId);
      if (po.status === 'approving') throw invalidState(t`결재중인 발주입니다. 결재함에서 먼저 회수하세요.`);
      if (!['draft', 'issued', 'confirmed'].includes(po.status))
        throw invalidState(t`${PO_STATUS_LABELS[po.status]} 발주는 취소할 수 없습니다.`);
      const lines = await this.lineRows(tx, po.id);
      if (lines.some((l) => l.receivedQty > 0 || l.rejectedQty > 0))
        throw invalidState(t`입고된 라인이 있어 취소할 수 없습니다. 잔량은 완료 처리(po_close)하세요.`);
      const [shipped] = await tx
        .select({ code: asns.code })
        .from(asns)
        .where(and(eq(asns.poId, po.id), eq(asns.status, 'shipped')))
        .limit(1);
      if (shipped) throw invalidState(t`출하된 통지(${shipped.code})가 있어 취소할 수 없습니다.`);
      const now = new Date();
      await tx
        .update(purchaseOrders)
        .set({ status: 'cancelled', cancelledAt: now, cancelReason: input.reason, updatedAt: now })
        .where(eq(purchaseOrders.id, po.id));
      await this.closeOpenChanges(tx, po.id, t`발주 취소`);
      if (po.status !== 'draft') {
        await this.mailSupplier(
          tx,
          po,
          () => t`[발주 취소] ${po.code}`,
          () =>
            t`${this.opts.companyName}에서 ${po.code} 발주를 취소했습니다.\n사유: ${input.reason}\n${this.link(po.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.cancel',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`발주 취소 ${po.code}: ${input.reason}`,
      });
      return this.detail(tx, await this.row(tx, po.id));
    });
  }

  /** Closes an order with quantities still open (short close). */
  async close(input: { poId: string; reason: string }, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      const po = await this.lock(tx, input.poId);
      if (!LIVE.includes(po.status)) throw invalidState(t`${PO_STATUS_LABELS[po.status]} 상태입니다.`);
      const [shipped] = await tx
        .select({ code: asns.code })
        .from(asns)
        .where(and(eq(asns.poId, po.id), eq(asns.status, 'shipped')))
        .limit(1);
      if (shipped)
        throw invalidState(t`입고 처리되지 않은 출하 통지(${shipped.code})가 있습니다. 먼저 입고하세요.`);
      const held = await this.quality?.holdsClose(tx, po.id);
      if (held) throw invalidState(held);
      const now = new Date();
      await tx
        .update(purchaseOrders)
        .set({ status: 'closed', closedAt: now, closeReason: input.reason, updatedAt: now })
        .where(eq(purchaseOrders.id, po.id));
      await this.closeOpenChanges(tx, po.id, t`발주 완료 처리`);
      await this.mailSupplier(
        tx,
        po,
        () => t`[발주 완료 처리] ${po.code}`,
        () =>
          t`${this.opts.companyName}에서 ${po.code}의 남은 수량을 더 받지 않고 완료 처리했습니다.\n사유: ${input.reason}\n${this.link(po.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.close',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`발주 완료 처리(잔량 마감) ${po.code}: ${input.reason}`,
      });
      return this.detail(tx, await this.row(tx, po.id));
    });
  }

  /**
   * Buyer change. While the supplier has not confirmed yet, it applies at once and the supplier
   * confirms the new revision; after confirmation the supplier has to accept it.
   */
  async proposeChange(input: PoChangeProposeInput, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      const po = await this.lock(tx, input.poId);
      if (!LIVE.includes(po.status))
        throw invalidState(
          t`${PO_STATUS_LABELS[po.status]} 발주는 변경할 수 없습니다.${po.status === 'draft' ? t` 작성중에는 po_update를 쓰세요.` : ''}`,
        );
      const changes: PoChange[] = [];
      for (const c of input.changes) {
        if (c.op === 'add') {
          const v = await this.newLine(tx, po.supplierId, po.currency, {
            item: c.item,
            qty: c.qty,
            unitPrice: c.unitPrice,
            needDate: c.needDate,
            note: c.note,
          });
          changes.push({
            op: 'add',
            itemId: v.itemId,
            qty: c.qty,
            unitPrice: v.unitPrice as number,
            needDate: c.needDate,
            note: c.note ?? null,
          });
        } else {
          changes.push(c);
        }
      }
      const lines = await this.lineRows(tx, po.id);
      const transit = await this.inTransit(
        tx,
        lines.map((l) => l.id),
      );
      validateChanges(lines, transit, changes, 'buyer');
      const supplier = await this.supplierById(tx, po.supplierId);
      const described = await this.describe(tx, lines, changes);

      if (po.status === 'issued') {
        await this.closeOpenChanges(tx, po.id, t`발주사가 발주를 변경해 제안이 철회되었습니다`);
        const seq = await this.nextSeq(tx, po.id);
        await tx.insert(poChangeRequests).values({
          poId: po.id,
          seq,
          initiator: 'buyer',
          kind: 'change',
          status: 'accepted',
          reason: input.reason,
          changes,
          baseRevision: po.revision,
          createdBy: actor.userId,
          decidedBy: actor.userId,
          decidedAt: new Date(),
          response: t`확인 전 발주 변경: 바로 반영`,
        });
        await this.applyChanges(tx, po, changes, 'buyer');
        const ack = addDays(today(), PO_ACK_DAYS);
        await tx
          .update(purchaseOrders)
          .set({ ackDueDate: ack, reminderStage: null })
          .where(eq(purchaseOrders.id, po.id));
        await this.mailSupplier(
          tx,
          po,
          () => t`[발주 변경] ${po.code}`,
          () =>
            t`${this.opts.companyName}에서 확인 전인 ${po.code}를 변경했습니다 (${po.revision + 1}차).\n사유: ${input.reason}\n\n${described().join('\n')}\n\n${koDate(ack)}까지 변경된 발주를 확인해 주세요.\n${this.link(po.id)}`,
        );
      } else {
        await this.requireNoOpenChange(tx, po.id);
        await tx.insert(poChangeRequests).values({
          poId: po.id,
          seq: await this.nextSeq(tx, po.id),
          initiator: 'buyer',
          kind: 'change',
          reason: input.reason,
          changes,
          baseRevision: po.revision,
          createdBy: actor.userId,
        });
        await tx.update(purchaseOrders).set({ updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
        await this.mailSupplier(
          tx,
          po,
          () => t`[발주 변경 요청] ${po.code}`,
          () =>
            t`${this.opts.companyName}에서 ${po.code} 변경을 요청했습니다.\n사유: ${input.reason}\n\n${described().join('\n')}\n\n협력사 포털에서 수락 또는 거절해 주세요.\n${this.link(po.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.change.propose',
        entityType: 'purchase_order',
        entityId: po.id,
        summary:
          po.status === 'issued'
            ? t`발주 변경 반영 ${po.code} (${supplier.name}): ${described().join('; ')}`
            : t`발주 변경 요청 ${po.code} (${supplier.name}): ${described().join('; ')}`,
        data: { reason: input.reason },
      });
      return this.detail(tx, await this.row(tx, po.id));
    });
  }

  /** Buyer accepts or rejects the supplier's proposal (a confirmation with deviations, or a change). */
  async decideChange(input: PoChangeDecideInput, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      const cr = await this.changeRow(tx, input.changeId);
      const po = await this.lock(tx, cr.poId);
      if (cr.status !== 'open' || cr.initiator !== 'supplier')
        throw invalidState(t`검토할 협력사 제안이 아닙니다.`);
      if (input.decision === 'rejected' && !input.response?.trim())
        throw new DomainError('VALIDATION', t`거절 사유(response)를 적어 주세요.`);
      if (cr.baseRevision !== po.revision)
        throw invalidState(t`발주가 그 사이 바뀌었습니다. 협력사에 다시 제안을 요청하세요.`);
      const lines = await this.lineRows(tx, po.id);
      const described = await this.describe(tx, lines, cr.changes);
      if (input.decision === 'accepted') {
        const transit = await this.inTransit(
          tx,
          lines.map((l) => l.id),
        );
        validateChanges(lines, transit, cr.changes, 'supplier');
        await this.applyChanges(tx, po, cr.changes, 'supplier');
        if (cr.kind === 'confirmation') {
          const now = new Date();
          await tx
            .update(purchaseOrders)
            .set({ status: 'confirmed', confirmedAt: now, reminderStage: null, updatedAt: now })
            .where(and(eq(purchaseOrders.id, po.id), eq(purchaseOrders.status, 'issued')));
        }
      }
      await tx
        .update(poChangeRequests)
        .set({
          status: input.decision,
          response: input.response?.trim() || null,
          decidedBy: actor.userId,
          decidedAt: new Date(),
        })
        .where(eq(poChangeRequests.id, cr.id));
      await tx.update(purchaseOrders).set({ updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
      const accepted = input.decision === 'accepted';
      const confirmation = cr.kind === 'confirmation';
      await this.mailSupplier(
        tx,
        po,
        () =>
          confirmation
            ? accepted
              ? t`[납기 확인 제안 수락] ${po.code}`
              : t`[납기 확인 제안 거절] ${po.code}`
            : accepted
              ? t`[변경 요청 수락] ${po.code}`
              : t`[변경 요청 거절] ${po.code}`,
        () =>
          `${(() => {
            const company = this.opts.companyName;
            return confirmation
              ? accepted
                ? t`${company}에서 ${po.code}에 대한 납기 확인 제안을(를) 수락했습니다.`
                : t`${company}에서 ${po.code}에 대한 납기 확인 제안을(를) 거절했습니다.`
              : accepted
                ? t`${company}에서 ${po.code}에 대한 변경 요청을(를) 수락했습니다.`
                : t`${company}에서 ${po.code}에 대한 변경 요청을(를) 거절했습니다.`;
          })()}\n\n${described().join('\n')}${input.response ? t`\n\n의견: ${input.response}` : ''}${
            input.decision === 'rejected' && cr.kind === 'confirmation'
              ? t`\n\n원래 조건으로 확인하거나 다른 조건을 다시 제안해 주세요.`
              : ''
          }\n${this.link(po.id)}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: `po.change.${input.decision}`,
        entityType: 'purchase_order',
        entityId: po.id,
        summary: confirmation
          ? accepted
            ? t`협력사 납기 확인 제안 수락 ${po.code}: ${described().join('; ')}`
            : t`협력사 납기 확인 제안 거절 ${po.code}: ${described().join('; ')}`
          : accepted
            ? t`협력사 변경 요청 수락 ${po.code}: ${described().join('; ')}`
            : t`협력사 변경 요청 거절 ${po.code}: ${described().join('; ')}`,
        data: { changeId: cr.id, response: input.response ?? null },
      });
      return this.detail(tx, await this.row(tx, po.id));
    });
  }

  /** Records a goods receipt (from a shipping notice or without one). */
  async receive(input: PoReceiveInput, actor: Actor): Promise<PoDetail> {
    requirePermission(actor, 'po:write');
    return this.db.transaction(async (tx) => {
      const po = await this.lock(tx, input.poId);
      if (!LIVE.includes(po.status))
        throw invalidState(t`${PO_STATUS_LABELS[po.status]} 발주는 입고할 수 없습니다.`);
      const receivedOn = input.receivedOn ?? today();
      if (receivedOn > today()) throw new DomainError('VALIDATION', t`입고일이 미래일 수 없습니다.`);
      const lines = await this.lineRows(tx, po.id);
      let asn: AsnRow | null = null;
      let asnQty = new Map<string, { qty: number; lotNo: string | null }>();
      if (input.asnId) {
        [asn] = (await tx.select().from(asns).where(eq(asns.id, input.asnId)).for('update')) as [AsnRow];
        if (!asn || asn.poId !== po.id) throw notFound(t`출하 통지`, input.asnId);
        if (asn.status !== 'shipped')
          throw invalidState(t`${asn.code}는 ${ASN_STATUS_LABELS[asn.status]} 상태입니다.`);
        asnQty = new Map(
          (await tx.select().from(asnLines).where(eq(asnLines.asnId, asn.id))).map((a) => [
            a.poLineId,
            { qty: a.qty, lotNo: a.lotNo },
          ]),
        );
      }
      const seen = new Set<number>();
      const rows: Array<typeof goodsReceiptLines.$inferInsert & { line: LineRow }> = [];
      for (const r of input.lines) {
        if (seen.has(r.lineNo))
          throw new DomainError('VALIDATION', t`라인 ${r.lineNo}이(가) 두 번 있습니다.`);
        seen.add(r.lineNo);
        const line = lines.find((l) => l.lineNo === r.lineNo);
        if (!line) throw notFound(t`발주 라인`, String(r.lineNo));
        if (line.status !== 'open') throw invalidState(t`라인 ${r.lineNo}은(는) 취소된 라인입니다.`);
        if (asn && !asnQty.has(line.id))
          throw new DomainError('VALIDATION', t`라인 ${r.lineNo}은(는) ${asn.code}에 없습니다.`);
        if (r.acceptedQty + r.rejectedQty <= 0)
          throw new DomainError('VALIDATION', t`라인 ${r.lineNo}의 입고 수량이 0입니다.`);
        const remaining = r6(line.qty - line.receivedQty);
        if (r.acceptedQty > remaining + 1e-9)
          throw new DomainError(
            'VALIDATION',
            t`라인 ${r.lineNo}: 합격 수량 ${fmt(r.acceptedQty)}이(가) 남은 발주 수량 ${fmt(remaining)}보다 많습니다.`,
          );
        if (r.rejectedQty > 0 && !r.rejectReason)
          throw new DomainError('VALIDATION', t`라인 ${r.lineNo}: 불합격 사유를 적어 주세요.`);
        rows.push({
          receiptId: '',
          poLineId: line.id,
          acceptedQty: r.acceptedQty,
          rejectedQty: r.rejectedQty,
          rejectReason: r.rejectReason ?? null,
          lotNo: r.lotNo ?? asnQty.get(line.id)?.lotNo ?? null,
          line,
        });
      }
      const code = await nextNumber(tx, 'gr', {
        prefix: 'GR',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const [gr] = await tx
        .insert(goodsReceipts)
        .values({
          code,
          poId: po.id,
          supplierId: po.supplierId,
          asnId: asn?.id ?? null,
          receivedOn,
          note: input.note ?? null,
          receivedBy: actor.userId,
        })
        .returning();
      const inserted = await tx
        .insert(goodsReceiptLines)
        .values(rows.map(({ line: _l, ...r }) => ({ ...r, receiptId: gr!.id })))
        .returning();
      for (const { line, acceptedQty, rejectedQty } of rows) {
        const received = r6(line.receivedQty + (acceptedQty as number));
        await tx
          .update(poLines)
          .set({
            receivedQty: received,
            rejectedQty: r6(line.rejectedQty + ((rejectedQty as number) ?? 0)),
            completedOn: received >= line.qty - 1e-9 ? (line.completedOn ?? receivedOn) : null,
          })
          .where(eq(poLines.id, line.id));
      }
      if (asn) {
        await tx
          .update(asns)
          .set({ status: 'received', receivedAt: new Date(), updatedAt: new Date() })
          .where(eq(asns.id, asn.id));
      }
      const rejected = rows.filter((r) => (r.rejectedQty as number) > 0);
      const lots =
        (await this.quality?.afterReceipt(
          tx,
          {
            po,
            receiptId: gr!.id,
            receivedOn,
            lines: inserted
              .filter((x) => x.acceptedQty > 0)
              .map((x) => ({
                receiptLineId: x.id,
                poLineId: x.poLineId,
                itemId: rows.find((r) => r.line.id === x.poLineId)!.line.itemId,
                qty: x.acceptedQty,
                lotNo: x.lotNo,
              })),
          },
          actor,
        )) ?? [];
      const done = await this.completeIfDone(tx, po.id, t`전량 입고로 발주 완료`);
      if (!done) {
        await tx.update(purchaseOrders).set({ updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
      }
      if (rejected.length || done) {
        const names = await this.itemNames(
          tx,
          rejected.map((r) => r.line.itemId),
        );
        await this.mailSupplier(
          tx,
          po,
          () => (rejected.length ? t`[입고 불합격] ${po.code}` : t`[입고 완료] ${po.code}`),
          () =>
            t`${po.code} 입고 결과 (${code}, ${koDate(receivedOn)}${asn ? `, ${asn.code}` : ''})\n${rows
              .map(
                (r) =>
                  t`${r.line.lineNo}. ${names.get(r.line.itemId) ?? ''} 합격 ${fmt(r.acceptedQty as number)}${
                    (r.rejectedQty as number) > 0
                      ? t` · 불합격 ${fmt(r.rejectedQty as number)} (${r.rejectReason})`
                      : ''
                  }`,
              )
              .join('\n')}${rejected.length ? t`\n\n불합격 수량은 대체 납품이 필요합니다.` : ''}${
              done ? t`\n\n모든 수량이 입고되어 발주가 완료되었습니다.` : ''
            }\n${this.link(po.id)}`,
        );
      }
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.receive',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`입고 ${code} ${po.code}${asn ? ` (${asn.code})` : ''}: ${rows.length}개 라인${
          rejected.length ? t`, 불합격 ${rejected.length}개 라인` : ''
        }${lots.length ? t`, 수입검사 ${lots.join(', ')}` : ''}${done ? t`, 발주 완료` : ''}`,
      });
      return this.detail(tx, await this.row(tx, po.id));
    });
  }

  /**
   * Closes a live order whose open lines are all received, unless inspection still holds it.
   * Returns whether it closed.
   */
  async completeIfDone(tx: DbOrTx, poId: string, reason: string): Promise<boolean> {
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    if (!po || !LIVE.includes(po.status)) return false;
    const after = await this.lineRows(tx, poId);
    if (!after.filter((l) => l.status === 'open').every((l) => l.completedOn)) return false;
    if (await this.quality?.holdsClose(tx, poId)) return false;
    const now = new Date();
    await tx
      .update(purchaseOrders)
      .set({ status: 'closed', closedAt: now, updatedAt: now })
      .where(eq(purchaseOrders.id, poId));
    await this.closeOpenChanges(tx, poId, reason);
    return true;
  }

  /**
   * Moves quantity of a receipt line from accepted to rejected after an inspection disposition
   * (return, sort, scrap). The order line reopens for a replacement delivery.
   */
  async rejectReceived(
    tx: DbOrTx,
    receiptLineId: string,
    qty: number,
    reason: string,
  ): Promise<{ poId: string; lineNo: number }> {
    const [rl] = await tx
      .select()
      .from(goodsReceiptLines)
      .where(eq(goodsReceiptLines.id, receiptLineId))
      .for('update');
    if (!rl) throw notFound(t`입고 라인`, receiptLineId);
    const move = r6(Math.min(qty, rl.acceptedQty));
    const [line] = await tx.select().from(poLines).where(eq(poLines.id, rl.poLineId)).for('update');
    if (!line) throw notFound(t`발주 라인`, rl.poLineId);
    if (move > 0) {
      await tx
        .update(goodsReceiptLines)
        .set({
          acceptedQty: r6(rl.acceptedQty - move),
          rejectedQty: r6(rl.rejectedQty + move),
          rejectReason: rl.rejectReason ? `${rl.rejectReason} / ${reason}` : reason,
        })
        .where(eq(goodsReceiptLines.id, rl.id));
      const received = r6(line.receivedQty - move);
      await tx
        .update(poLines)
        .set({
          receivedQty: received,
          rejectedQty: r6(line.rejectedQty + move),
          completedOn: received >= line.qty - 1e-9 ? line.completedOn : null,
        })
        .where(eq(poLines.id, line.id));
    }
    return { poId: line.poId, lineNo: line.lineNo };
  }

  // ================================================================ clock

  /** Hourly: confirmation and delivery reminders, late-delivery escalation. */
  async tick() {
    const day = today();
    let reminded = 0;
    const waiting = await this.db
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.status, 'issued'),
          lte(purchaseOrders.ackDueDate, day),
          isNull(purchaseOrders.reminderStage),
        ),
      );
    for (const po of waiting) {
      await this.db.transaction(async (tx) => {
        const [locked] = await tx
          .update(purchaseOrders)
          .set({ reminderStage: 'ack:0' })
          .where(and(eq(purchaseOrders.id, po.id), isNull(purchaseOrders.reminderStage)))
          .returning();
        if (!locked) return;
        await this.mailSupplier(
          tx,
          po,
          () => t`[발주 확인 요청] ${po.code}`,
          () =>
            t`${po.code} 발주의 확인 기한(${koDate(po.ackDueDate!)})입니다. 협력사 포털에서 납기를 확인해 주세요.\n${this.link(po.id)}`,
        );
        await this.mailOwner(
          tx,
          po,
          () => t`[발주 미확인] ${po.code}`,
          () => t`${po.code}를 협력사가 아직 확인하지 않았습니다 (기한 ${koDate(po.ackDueDate!)}).`,
        );
        reminded++;
      });
    }

    const due = sql<string>`coalesce(${poLines.promisedDate}, ${poLines.needDate})`;
    const soon = addDays(day, PO_DELIVERY_REMINDER_DAYS);
    const open = await this.db
      .select({ line: poLines, po: purchaseOrders })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .where(
        and(
          eq(purchaseOrders.status, 'confirmed'),
          eq(poLines.status, 'open'),
          isNull(poLines.completedOn),
          sql`${due} <= ${soon}`,
          or(isNull(poLines.reminderStage), ne(poLines.reminderStage, 'late'))!,
        ),
      );
    const transit = await this.inTransit(
      this.db,
      open.map((o) => o.line.id),
    );
    const byPo = new Map<string, { po: PoRow; soon: LineRow[]; late: LineRow[] }>();
    for (const { line, po } of open) {
      const d = line.promisedDate ?? line.needDate;
      const covered = line.receivedQty + (transit.get(line.id) ?? 0) >= line.qty - 1e-9;
      const g = byPo.get(po.id) ?? { po, soon: [], late: [] };
      if (d < day) g.late.push(line);
      else if (!covered && line.reminderStage !== 'due') g.soon.push(line);
      byPo.set(po.id, g);
    }
    const names = await this.itemNames(
      this.db,
      open.map((o) => o.line.itemId),
    );
    const text = (ls: LineRow[]) =>
      ls
        .map(
          (l) =>
            t`${l.lineNo}. ${names.get(l.itemId) ?? ''} 잔량 ${fmt(r6(l.qty - l.receivedQty))} ${l.uom} · 납기 ${l.promisedDate ?? l.needDate}`,
        )
        .join('\n');
    for (const { po, soon: s, late } of byPo.values()) {
      if (!s.length && !late.length) continue;
      await this.db.transaction(async (tx) => {
        if (s.length) {
          await tx
            .update(poLines)
            .set({ reminderStage: 'due' })
            .where(
              inArray(
                poLines.id,
                s.map((l) => l.id),
              ),
            );
          await this.mailSupplier(
            tx,
            po,
            () => t`[납기 임박] ${po.code}`,
            () =>
              t`${po.code}에서 ${PO_DELIVERY_REMINDER_DAYS}일 안에 납기인데 아직 출하 통지가 없는 라인입니다.\n${text(s)}\n\n출하하면 협력사 포털에서 출하 통지(ASN)를 등록해 주세요.\n${this.link(po.id)}`,
          );
        }
        if (late.length) {
          await tx
            .update(poLines)
            .set({ reminderStage: 'late' })
            .where(
              inArray(
                poLines.id,
                late.map((l) => l.id),
              ),
            );
          await this.mailSupplier(
            tx,
            po,
            () => t`[납기 지연] ${po.code}`,
            () =>
              t`${po.code}에서 납기가 지났는데 입고가 끝나지 않은 라인입니다.\n${text(late)}\n\n납품 일정을 포털에서 변경 요청으로 알려 주세요.\n${this.link(po.id)}`,
          );
          await this.mailOwner(
            tx,
            po,
            () => t`[납기 지연] ${po.code}`,
            () => t`${po.code} 납기 지연 라인:\n${text(late)}`,
          );
        }
        reminded++;
      });
    }
    return { reminded };
  }

  // ================================================================ supplier (portal)

  async portalList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.supplierId, supplierId), inArray(purchaseOrders.status, SENT)))
      .orderBy(desc(purchaseOrders.issuedAt));
    const sums = await this.summaries(this.db, rows);
    return sums.map((s) => ({
      id: s.id,
      code: s.code,
      status: s.status,
      statusLabel: PO_PORTAL_STATUS_LABELS[s.status],
      currency: s.currency,
      totalAmount: s.totalAmount,
      lineCount: s.lineCount,
      nextDue: s.nextDue,
      overdueLines: s.overdueLines,
      progress: s.progress,
      revision: s.revision,
      issuedAt: s.issuedAt,
      ackDueDate: s.ackDueDate,
      actionNeeded:
        (s.status === 'issued' && s.openChange?.initiator !== 'supplier') ||
        s.openChange?.initiator === 'buyer',
    }));
  }

  async portalGet(poId: string, actor: Actor, db: DbOrTx = this.db) {
    const po = await this.portalRow(db, poId, requireSupplier(actor));
    const d = await this.detail(db, po);
    const open = d.changes.find((c) => c.status === 'open') ?? null;
    return {
      id: d.id,
      code: d.code,
      buyerName: this.opts.companyName,
      status: d.status,
      statusLabel: PO_PORTAL_STATUS_LABELS[d.status],
      revision: d.revision,
      currency: d.currency,
      totalAmount: d.totalAmount,
      paymentTerms: d.paymentTerms,
      deliveryTerms: d.deliveryTerms,
      shipTo: d.shipTo,
      note: d.note,
      issuedAt: d.issuedAt,
      ackDueDate: d.ackDueDate,
      confirmedAt: d.confirmedAt,
      closedAt: d.closedAt,
      closeReason: d.closeReason,
      cancelReason: d.cancelReason,
      lines: d.lines,
      changes: d.changes.map((c) => ({
        ...c,
        createdBy: c.initiator === 'supplier' ? c.createdBy : null,
        decidedBy: null,
      })),
      asns: d.asns,
      receipts: d.receipts.map((r) => ({ ...r, receivedBy: null })),
      openChange: open,
      can: {
        confirm: d.status === 'issued' && open?.initiator !== 'supplier',
        propose: d.status === 'confirmed' && !open,
        respond: open?.initiator === 'buyer',
        withdraw: open?.initiator === 'supplier',
        ship: d.status === 'confirmed' && d.lines.some((l) => l.shippableQty > 0),
      },
    };
  }

  async portalConfirm(poId: string, input: PortalPoConfirmInput, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const po = await this.portalRow(tx, poId, supplierId, true);
      if (po.status !== 'issued') throw invalidState(t`${PO_PORTAL_STATUS_LABELS[po.status]} 상태입니다.`);
      if (input.revision !== po.revision)
        throw invalidState(t`발주가 그 사이 변경되었습니다. 화면을 새로 고쳐 변경된 내용을 확인하세요.`);
      const [mine] = await tx
        .select({ id: poChangeRequests.id })
        .from(poChangeRequests)
        .where(
          and(
            eq(poChangeRequests.poId, po.id),
            eq(poChangeRequests.status, 'open'),
            eq(poChangeRequests.initiator, 'supplier'),
          ),
        );
      if (mine) throw invalidState(t`보낸 제안을 발주사가 검토하고 있습니다.`);
      const lines = (await this.lineRows(tx, po.id)).filter((l) => l.status === 'open');
      const given = new Map(input.lines.map((l) => [l.lineNo, l]));
      if (given.size !== input.lines.length)
        throw new DomainError('VALIDATION', t`같은 라인이 두 번 있습니다.`);
      const missing = lines.filter((l) => !given.has(l.lineNo));
      if (missing.length)
        throw new DomainError(
          'VALIDATION',
          t`라인 ${missing.map((l) => l.lineNo).join(', ')}의 납기를 적어 주세요.`,
        );
      const changes: PoChange[] = [];
      let deviates = false;
      for (const l of lines) {
        const g = given.get(l.lineNo)!;
        if (g.split) {
          deviates = true;
          changes.push({
            op: 'split',
            lineNo: l.lineNo,
            parts: g.split.map((p) => ({ qty: p.qty, date: p.date })),
          });
          continue;
        }
        const c: PoChange = { op: 'update', lineNo: l.lineNo, promisedDate: g.promisedDate };
        if (g.qty !== undefined && Math.abs(g.qty - l.qty) > 1e-9) {
          c.qty = g.qty;
          deviates = true;
        }
        if (g.unitPrice !== undefined && Math.abs(g.unitPrice - l.unitPrice) > 1e-9) {
          c.unitPrice = g.unitPrice;
          deviates = true;
        }
        if (g.promisedDate > l.needDate) deviates = true;
        changes.push(c);
      }
      for (const no of given.keys()) {
        if (!lines.some((l) => l.lineNo === no)) throw notFound(t`발주 라인`, String(no));
      }
      const all = await this.lineRows(tx, po.id);
      validateChanges(
        all,
        await this.inTransit(
          tx,
          all.map((l) => l.id),
        ),
        changes,
        'supplier',
      );
      const supplier = await this.supplierById(tx, supplierId);
      if (!deviates) {
        for (const c of changes) {
          if (c.op !== 'update') continue;
          await tx
            .update(poLines)
            .set({ promisedDate: c.promisedDate })
            .where(and(eq(poLines.poId, po.id), eq(poLines.lineNo, c.lineNo)));
        }
        const now = new Date();
        await tx
          .update(purchaseOrders)
          .set({ status: 'confirmed', confirmedAt: now, reminderStage: null, updatedAt: now })
          .where(eq(purchaseOrders.id, po.id));
        await this.mailOwner(
          tx,
          po,
          () => t`[발주 확인] ${po.code} ${supplier.name}`,
          () =>
            t`${supplier.name}이(가) ${po.code}를 요청 조건대로 확인했습니다.${input.note ? t`\n의견: ${input.note}` : ''}`,
        );
        await appendAudit(tx, {
          ...actor.audit,
          action: 'po.confirm',
          entityType: 'purchase_order',
          entityId: po.id,
          summary: t`발주 확인 ${po.code} (요청 조건대로)`,
        });
      } else {
        const described = await this.describe(
          tx,
          all,
          changes.filter((c) => !(c.op === 'update' && isPlainConfirm(c, all))),
        );
        await tx.insert(poChangeRequests).values({
          poId: po.id,
          seq: await this.nextSeq(tx, po.id),
          initiator: 'supplier',
          kind: 'confirmation',
          reason: input.note ?? null,
          changes,
          baseRevision: po.revision,
          createdBy: actor.userId,
        });
        await tx.update(purchaseOrders).set({ updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
        await this.mailOwner(
          tx,
          po,
          () => t`[발주 조건 변경 제안] ${po.code} ${supplier.name}`,
          () =>
            t`${supplier.name}이(가) ${po.code}를 다음 조건으로 확인하겠다고 제안했습니다.\n${described().join('\n')}${
              input.note ? t`\n의견: ${input.note}` : ''
            }\n\nClaude 또는 ChatGPT에서 "${po.code} 보여줘"라고 요청해 수락하거나 거절하세요.`,
        );
        await appendAudit(tx, {
          ...actor.audit,
          action: 'po.confirm.propose',
          entityType: 'purchase_order',
          entityId: po.id,
          summary: t`발주 확인 조건 제안 ${po.code}: ${described().join('; ')}`,
        });
      }
      return this.portalGet(po.id, actor, tx);
    });
  }

  async portalProposeChange(poId: string, input: PortalPoChangeInput, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const po = await this.portalRow(tx, poId, supplierId, true);
      if (po.status !== 'confirmed')
        throw invalidState(t`${PO_PORTAL_STATUS_LABELS[po.status]} 상태에서는 변경을 요청할 수 없습니다.`);
      if (input.revision !== po.revision)
        throw invalidState(t`발주가 그 사이 변경되었습니다. 화면을 새로 고치세요.`);
      await this.requireNoOpenChange(tx, po.id);
      const lines = await this.lineRows(tx, po.id);
      validateChanges(
        lines,
        await this.inTransit(
          tx,
          lines.map((l) => l.id),
        ),
        input.changes,
        'supplier',
      );
      const described = await this.describe(tx, lines, input.changes);
      await tx.insert(poChangeRequests).values({
        poId: po.id,
        seq: await this.nextSeq(tx, po.id),
        initiator: 'supplier',
        kind: 'change',
        reason: input.reason,
        changes: input.changes,
        baseRevision: po.revision,
        createdBy: actor.userId,
      });
      await tx.update(purchaseOrders).set({ updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
      const supplier = await this.supplierById(tx, supplierId);
      await this.mailOwner(
        tx,
        po,
        () => t`[발주 변경 요청] ${po.code} ${supplier.name}`,
        () =>
          t`${supplier.name}이(가) ${po.code} 변경을 요청했습니다.\n사유: ${input.reason}\n${described().join('\n')}\n\nClaude 또는 ChatGPT에서 "${po.code} 보여줘"라고 요청해 처리하세요.`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.change.propose',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`협력사 발주 변경 요청 ${po.code}: ${described().join('; ')}`,
        data: { reason: input.reason },
      });
      return this.portalGet(po.id, actor, tx);
    });
  }

  /** Supplier answers the buyer's change request on a confirmed order. */
  async portalRespond(
    poId: string,
    changeId: string,
    input: { decision: 'accepted' | 'rejected'; response?: string },
    actor: Actor,
  ) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const po = await this.portalRow(tx, poId, supplierId, true);
      const cr = await this.changeRow(tx, changeId);
      if (cr.poId !== po.id || cr.status !== 'open' || cr.initiator !== 'buyer')
        throw invalidState(t`응답할 변경 요청이 아닙니다.`);
      if (input.decision === 'rejected' && !input.response?.trim())
        throw new DomainError('VALIDATION', t`거절 사유를 적어 주세요.`);
      const lines = await this.lineRows(tx, po.id);
      const described = await this.describe(tx, lines, cr.changes);
      if (input.decision === 'accepted') {
        validateChanges(
          lines,
          await this.inTransit(
            tx,
            lines.map((l) => l.id),
          ),
          cr.changes,
          'buyer',
        );
        await this.applyChanges(tx, po, cr.changes, 'buyer', true);
      }
      await tx
        .update(poChangeRequests)
        .set({
          status: input.decision,
          response: input.response?.trim() || null,
          decidedBy: actor.userId,
          decidedAt: new Date(),
        })
        .where(eq(poChangeRequests.id, cr.id));
      await tx.update(purchaseOrders).set({ updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
      const supplier = await this.supplierById(tx, supplierId);
      await this.mailOwner(
        tx,
        po,
        () =>
          input.decision === 'accepted'
            ? t`[발주 변경 수락] ${po.code} ${supplier.name}`
            : t`[발주 변경 거절] ${po.code} ${supplier.name}`,
        () =>
          `${
            input.decision === 'accepted'
              ? t`${supplier.name}이(가) ${po.code} 변경 요청을 수락했습니다.`
              : t`${supplier.name}이(가) ${po.code} 변경 요청을 거절했습니다.`
          }\n${described().join('\n')}${input.response ? t`\n의견: ${input.response}` : ''}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: `po.change.${input.decision}`,
        entityType: 'purchase_order',
        entityId: po.id,
        summary:
          input.decision === 'accepted'
            ? t`발주사 변경 요청 수락 ${po.code} (협력사)`
            : t`발주사 변경 요청 거절 ${po.code} (협력사)`,
      });
      return this.portalGet(po.id, actor, tx);
    });
  }

  async portalWithdraw(poId: string, changeId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const po = await this.portalRow(tx, poId, supplierId, true);
      const cr = await this.changeRow(tx, changeId);
      if (cr.poId !== po.id || cr.status !== 'open' || cr.initiator !== 'supplier')
        throw invalidState(t`철회할 제안이 아닙니다.`);
      await tx
        .update(poChangeRequests)
        .set({ status: 'withdrawn', decidedBy: actor.userId, decidedAt: new Date() })
        .where(eq(poChangeRequests.id, cr.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'po.change.withdraw',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`협력사 제안 철회 ${po.code}`,
      });
      return this.portalGet(po.id, actor, tx);
    });
  }

  async portalCreateAsn(poId: string, input: PortalAsnCreateInput, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const po = await this.portalRow(tx, poId, supplierId, true);
      if (po.status !== 'confirmed')
        throw invalidState(
          po.status === 'issued'
            ? t`발주를 먼저 확인(납기 확약)해 주세요.`
            : t`${PO_PORTAL_STATUS_LABELS[po.status]} 발주입니다.`,
        );
      if (input.shipDate > addDays(today(), 30) || input.shipDate < addDays(today(), -30))
        throw new DomainError('VALIDATION', t`출하일은 오늘 기준 앞뒤 30일 안이어야 합니다.`);
      if (input.eta && input.eta < input.shipDate)
        throw new DomainError('VALIDATION', t`도착 예정일이 출하일보다 빠릅니다.`);
      const lines = await this.lineRows(tx, po.id);
      const transit = await this.inTransit(
        tx,
        lines.map((l) => l.id),
      );
      const seen = new Set<number>();
      const values: Array<{ line: LineRow; qty: number; lotNo: string | null }> = [];
      for (const r of input.lines) {
        if (seen.has(r.lineNo))
          throw new DomainError('VALIDATION', t`라인 ${r.lineNo}이(가) 두 번 있습니다.`);
        seen.add(r.lineNo);
        const line = lines.find((l) => l.lineNo === r.lineNo);
        if (line?.status !== 'open') throw notFound(t`발주 라인`, String(r.lineNo));
        const shippable = r6(line.qty - line.receivedQty - (transit.get(line.id) ?? 0));
        if (r.qty > shippable + 1e-9)
          throw new DomainError(
            'VALIDATION',
            t`라인 ${r.lineNo}: 출하 수량 ${fmt(r.qty)}이(가) 출하 가능 수량 ${fmt(Math.max(0, shippable))}보다 많습니다.`,
          );
        values.push({ line, qty: r.qty, lotNo: r.lotNo ?? null });
      }
      const code = await nextNumber(tx, 'asn', {
        prefix: 'ASN',
        period: String(new Date().getFullYear()),
        pad: 5,
      });
      const [asn] = await tx
        .insert(asns)
        .values({
          code,
          poId: po.id,
          supplierId,
          shipDate: input.shipDate,
          eta: input.eta ?? null,
          carrier: input.carrier ?? null,
          trackingNo: input.trackingNo ?? null,
          note: input.note ?? null,
          createdBy: actor.userId,
        })
        .returning();
      await tx
        .insert(asnLines)
        .values(values.map((v) => ({ asnId: asn!.id, poLineId: v.line.id, qty: v.qty, lotNo: v.lotNo })));
      for (const v of values) {
        await tx
          .update(poLines)
          .set({ shippedQty: r6(v.line.shippedQty + v.qty) })
          .where(eq(poLines.id, v.line.id));
      }
      const supplier = await this.supplierById(tx, supplierId);
      const names = await this.itemNames(
        tx,
        values.map((v) => v.line.itemId),
      );
      await this.mailOwner(
        tx,
        po,
        () => t`[출하 통지] ${code} ${supplier.name} (${po.code})`,
        () =>
          t`${supplier.name}이(가) ${po.code}를 출하했습니다: ${code}\n출하 ${koDate(input.shipDate)}${input.eta ? t` · 도착 예정 ${koDate(input.eta)}` : ''}${
            input.carrier ? ` · ${input.carrier}` : ''
          }${input.trackingNo ? ` ${input.trackingNo}` : ''}\n${values
            .map(
              (v) =>
                `${v.line.lineNo}. ${names.get(v.line.itemId) ?? ''} ${fmt(v.qty)} ${v.line.uom}${v.lotNo ? ` (LOT ${v.lotNo})` : ''}`,
            )
            .join('\n')}`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'asn.create',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`출하 통지 ${code} (${po.code}): ${values.length}개 라인`,
      });
      return this.portalGet(po.id, actor, tx);
    });
  }

  async portalCancelAsn(asnId: string, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const [asn] = await tx.select().from(asns).where(eq(asns.id, asnId)).for('update');
      if (!asn || asn.supplierId !== supplierId) throw notFound(t`출하 통지`, asnId);
      if (asn.status !== 'shipped') throw invalidState(t`${ASN_STATUS_LABELS[asn.status]} 상태입니다.`);
      const rows = await tx.select().from(asnLines).where(eq(asnLines.asnId, asn.id));
      for (const r of rows) {
        await tx
          .update(poLines)
          .set({ shippedQty: sql`greatest(0, ${poLines.shippedQty} - ${r.qty})` })
          .where(eq(poLines.id, r.poLineId));
      }
      await tx
        .update(asns)
        .set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() })
        .where(eq(asns.id, asn.id));
      const po = await this.row(tx, asn.poId);
      await this.mailOwner(
        tx,
        po,
        () => t`[출하 통지 취소] ${asn.code} (${po.code})`,
        () => t`협력사가 ${asn.code} 출하 통지를 취소했습니다.`,
      );
      await appendAudit(tx, {
        ...actor.audit,
        action: 'asn.cancel',
        entityType: 'purchase_order',
        entityId: po.id,
        summary: t`출하 통지 취소 ${asn.code}`,
      });
      return this.portalGet(po.id, actor, tx);
    });
  }

  async portalUploadPacking(asnId: string, file: { data: Buffer; name: string }, actor: Actor) {
    const supplierId = requireSupplier(actor);
    return this.db.transaction(async (tx) => {
      const [asn] = await tx.select().from(asns).where(eq(asns.id, asnId)).for('update');
      if (!asn || asn.supplierId !== supplierId) throw notFound(t`출하 통지`, asnId);
      if (asn.status !== 'shipped') throw invalidState(t`${ASN_STATUS_LABELS[asn.status]} 상태입니다.`);
      const stored = await this.store.put(tx, {
        data: file.data,
        name: file.name,
        uploadedBy: actor.userId,
        allowed: PACKING_TYPES,
      });
      await tx
        .update(asns)
        .set({ packingFileId: stored.id, updatedAt: new Date() })
        .where(eq(asns.id, asn.id));
      await appendAudit(tx, {
        ...actor.audit,
        action: 'asn.packing.upload',
        entityType: 'purchase_order',
        entityId: asn.poId,
        summary: t`포장 명세서 업로드 ${asn.code}: ${stored.originalName}`,
      });
      return this.portalGet(asn.poId, actor, tx);
    });
  }

  async portalAsnList(actor: Actor) {
    const supplierId = requireSupplier(actor);
    const rows = await this.db
      .select()
      .from(asns)
      .where(eq(asns.supplierId, supplierId))
      .orderBy(desc(asns.createdAt))
      .limit(200);
    return this.asnViews(this.db, rows);
  }

  // ================================================================ internals

  private async newLine(tx: DbOrTx, supplierId: string, currency: string, l: PoNewLine) {
    const item = await this.itemRow(tx, l.item);
    if (item.status !== 'active')
      throw invalidState(t`${item.code} ${item.name}은(는) 사용 중인 품목이 아닙니다.`);
    const master = await this.masterPrice(tx, item.id, supplierId, currency, l.qty);
    const unitPrice = l.unitPrice ?? master?.unitPrice;
    if (unitPrice === undefined) {
      throw new DomainError(
        'VALIDATION',
        t`${item.code} ${item.name}: 단가 마스터에 이 협력사의 유효한 ${currency} 단가가 없습니다. unitPrice를 지정하세요.`,
      );
    }
    return {
      itemId: item.id,
      qty: l.qty,
      uom: master?.uom ?? item.uom,
      unitPrice,
      amount: r2(l.qty * unitPrice),
      needDate: l.needDate,
      note: l.note ?? null,
      priceRecordId: master && Math.abs(master.unitPrice - unitPrice) < 1e-9 ? master.id : null,
    };
  }

  /** Current price-master price for an order quantity (the highest tier the quantity reaches). */
  private async masterPrice(db: DbOrTx, itemId: string, supplierId: string, currency: string, qty: number) {
    const day = today();
    const [p] = await db
      .select()
      .from(priceRecords)
      .where(
        and(
          eq(priceRecords.itemId, itemId),
          eq(priceRecords.supplierId, supplierId),
          eq(priceRecords.currency, currency),
          eq(priceRecords.status, 'active'),
          lte(priceRecords.validFrom, day),
          or(isNull(priceRecords.validTo), gte(priceRecords.validTo, day))!,
          lte(priceRecords.minQty, qty),
        ),
      )
      .orderBy(desc(priceRecords.minQty), desc(priceRecords.validFrom))
      .limit(1);
    return p ?? null;
  }

  private async priceCheck(tx: DbOrTx, po: PoRow, lines: LineRow[]) {
    const names = await this.itemNames(
      tx,
      lines.map((l) => l.itemId),
    );
    const awards = lines.some((l) => l.rfxAwardId)
      ? await tx
          .select()
          .from(rfxAwards)
          .where(
            inArray(
              rfxAwards.id,
              lines.map((l) => l.rfxAwardId).filter((x): x is string => !!x),
            ),
          )
      : [];
    const ordered = await this.orderedByAward(
      tx,
      awards.map((a) => a.id),
      po.id,
    );
    let auctionPrices: Map<string, number> | null = null;
    if (po.source === 'auction' && po.auctionId) {
      const [a] = await tx.select().from(auctions).where(eq(auctions.id, po.auctionId));
      const [bid] = a?.awardSupplierId
        ? await tx
            .select()
            .from(auctionBids)
            .where(and(eq(auctionBids.auctionId, a.id), eq(auctionBids.supplierId, a.awardSupplierId)))
            .orderBy(asc(auctionBids.total))
            .limit(1)
        : [];
      const aLines = await tx.select().from(auctionLines).where(eq(auctionLines.auctionId, po.auctionId));
      auctionPrices = new Map(
        aLines.map((l) => [l.itemId, bid?.lines.find((b) => b.lineId === l.id)?.unitPrice ?? Number.NaN]),
      );
    }
    let covered = po.source !== 'manual';
    const out = [];
    for (const l of lines) {
      const master = await this.masterPrice(tx, l.itemId, po.supplierId, po.currency, l.qty);
      const award = awards.find((a) => a.id === l.rfxAwardId);
      if (po.source === 'rfx') {
        const sameSupplier = award?.supplierId === po.supplierId && award.status === 'awarded';
        const withinQty = award ? (ordered.get(award.id) ?? 0) + l.qty <= award.qty + 1e-9 : false;
        if (!award || !sameSupplier || !withinQty || l.unitPrice > award.unitPrice + 1e-9) covered = false;
      } else if (po.source === 'auction') {
        const p = auctionPrices?.get(l.itemId);
        if (p === undefined || Number.isNaN(p) || l.unitPrice > p + 1e-9) covered = false;
      }
      out.push({
        lineNo: l.lineNo,
        item: names.get(l.itemId) ?? '',
        qty: l.qty,
        uom: l.uom,
        unitPrice: l.unitPrice,
        amount: l.amount,
        needDate: l.needDate,
        masterPrice: master?.unitPrice ?? null,
        diffPct: master ? r2(((l.unitPrice - master.unitPrice) / (master.unitPrice || 1)) * 100) : null,
        awardPrice: award?.unitPrice ?? null,
      });
    }
    return { coveredByAward: covered, lines: out };
  }

  /** Quantity already on orders (not cancelled) per RFx award, optionally excluding one order. */
  private async orderedByAward(db: DbOrTx, awardIds: string[], exceptPoId?: string) {
    if (!awardIds.length) return new Map<string, number>();
    const rows = await db
      .select({ awardId: poLines.rfxAwardId, qty: sql<string>`sum(${poLines.qty})` })
      .from(poLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId))
      .where(
        and(
          inArray(poLines.rfxAwardId, awardIds),
          eq(poLines.status, 'open'),
          ne(purchaseOrders.status, 'cancelled'),
          ...(exceptPoId ? [ne(purchaseOrders.id, exceptPoId)] : []),
        ),
      )
      .groupBy(poLines.rfxAwardId);
    return new Map(rows.map((r) => [r.awardId!, Number(r.qty)]));
  }

  /** Applies validated changes, renumbering new lines, and bumps the revision. */
  private async applyChanges(tx: DbOrTx, po: PoRow, changes: PoChange[], initiator: Party, accepted = false) {
    const lines = await this.lineRows(tx, po.id);
    let no = Math.max(0, ...lines.map((l) => l.lineNo));
    for (const c of changes) {
      if (c.op === 'add') {
        const item = await this.itemRow(tx, c.itemId);
        await tx.insert(poLines).values({
          poId: po.id,
          lineNo: ++no,
          itemId: item.id,
          qty: c.qty,
          uom: item.uom,
          unitPrice: c.unitPrice,
          amount: r2(c.qty * c.unitPrice),
          needDate: c.needDate,
          promisedDate: accepted ? c.needDate : null,
          note: c.note ?? null,
        });
        continue;
      }
      const l = lines.find((x) => x.lineNo === c.lineNo)!;
      if (c.op === 'cancel') {
        await tx.update(poLines).set({ status: 'cancelled' }).where(eq(poLines.id, l.id));
      } else if (c.op === 'update') {
        const q = c.qty ?? l.qty;
        const p = c.unitPrice ?? l.unitPrice;
        // A buyer's new date accepted by the supplier is also the supplier's promise.
        const need = c.needDate ?? l.needDate;
        const promised =
          c.promisedDate ??
          (c.needDate && (accepted || initiator === 'supplier') ? c.needDate : l.promisedDate);
        await tx
          .update(poLines)
          .set({
            qty: q,
            unitPrice: p,
            amount: r2(q * p),
            needDate: need,
            promisedDate: promised,
            reminderStage: null,
            completedOn: l.receivedQty >= q - 1e-9 ? (l.completedOn ?? today()) : null,
            ...(c.unitPrice !== undefined && Math.abs(c.unitPrice - l.unitPrice) > 1e-9
              ? { priceRecordId: null }
              : {}),
          })
          .where(eq(poLines.id, l.id));
      } else {
        const [first, ...rest] = c.parts;
        const setDate = (d: string) =>
          initiator === 'supplier' ? { promisedDate: d } : { needDate: d, promisedDate: accepted ? d : null };
        await tx
          .update(poLines)
          .set({
            qty: first!.qty,
            amount: r2(first!.qty * l.unitPrice),
            reminderStage: null,
            ...setDate(first!.date),
          })
          .where(eq(poLines.id, l.id));
        for (const p of rest) {
          await tx.insert(poLines).values({
            poId: po.id,
            lineNo: ++no,
            itemId: l.itemId,
            qty: p.qty,
            uom: l.uom,
            unitPrice: l.unitPrice,
            amount: r2(p.qty * l.unitPrice),
            needDate: l.needDate,
            priceRecordId: l.priceRecordId,
            rfxAwardId: l.rfxAwardId,
            note: l.note ? t`${l.note} (라인 ${l.lineNo} 분할)` : t`라인 ${l.lineNo} 분할`,
            ...setDate(p.date),
          });
        }
      }
    }
    const total = await this.recomputeTotal(tx, po.id);
    await tx
      .update(purchaseOrders)
      .set({ totalAmount: total.amount, revision: po.revision + 1, updatedAt: new Date() })
      .where(eq(purchaseOrders.id, po.id));
    const after = (await this.lineRows(tx, po.id)).filter((l) => l.status === 'open');
    if (after.length && after.every((l) => l.completedOn)) {
      const now = new Date();
      await tx
        .update(purchaseOrders)
        .set({ status: 'closed', closedAt: now, updatedAt: now })
        .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, LIVE)));
    }
  }

  private async recomputeTotal(tx: DbOrTx, poId: string) {
    const lines = (await this.lineRows(tx, poId)).filter((l) => l.status === 'open');
    return { amount: r2(lines.reduce((a, l) => a + l.amount, 0)), lines: lines.length };
  }

  /** Readable lines for mails, audit and views. */
  private async describe(db: DbOrTx, lines: LineRow[], changes: PoChange[]) {
    const names = await this.itemNames(db, [
      ...lines.map((l) => l.itemId),
      ...changes.flatMap((c) => (c.op === 'add' ? [c.itemId] : [])),
    ]);
    // A function, so mail renders it in each recipient's language.
    return () => describeChanges(lines, changes, names);
  }

  private async closeOpenChanges(tx: DbOrTx, poId: string, why: string) {
    await tx
      .update(poChangeRequests)
      .set({ status: 'withdrawn', response: why, decidedAt: new Date() })
      .where(and(eq(poChangeRequests.poId, poId), eq(poChangeRequests.status, 'open')));
  }

  private async requireNoOpenChange(tx: DbOrTx, poId: string) {
    const [open] = await tx
      .select({ initiator: poChangeRequests.initiator })
      .from(poChangeRequests)
      .where(and(eq(poChangeRequests.poId, poId), eq(poChangeRequests.status, 'open')));
    if (open)
      throw invalidState(
        open.initiator === 'supplier'
          ? t`협력사 제안이 검토를 기다리고 있습니다. 먼저 수락하거나 거절하세요.`
          : t`발주사 변경 요청이 응답을 기다리고 있습니다.`,
      );
  }

  private async nextSeq(tx: DbOrTx, poId: string) {
    const [r] = await tx
      .select({ n: sql<number>`coalesce(max(${poChangeRequests.seq}), 0)` })
      .from(poChangeRequests)
      .where(eq(poChangeRequests.poId, poId));
    return Number(r?.n ?? 0) + 1;
  }

  /** Quantity on shipping notices still in transit, per order line. */
  private async inTransit(db: DbOrTx, lineIds: string[]) {
    if (!lineIds.length) return new Map<string, number>();
    const rows = await db
      .select({ lineId: asnLines.poLineId, qty: sql<string>`sum(${asnLines.qty})` })
      .from(asnLines)
      .innerJoin(asns, eq(asns.id, asnLines.asnId))
      .where(and(inArray(asnLines.poLineId, lineIds), eq(asns.status, 'shipped')))
      .groupBy(asnLines.poLineId);
    return new Map(rows.map((r) => [r.lineId, Number(r.qty)]));
  }

  private async summaries(db: DbOrTx, rows: PoRow[]): Promise<PoSummary[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [sups, lines, changes, owners] = await Promise.all([
      db
        .select()
        .from(suppliers)
        .where(inArray(suppliers.id, [...new Set(rows.map((r) => r.supplierId))])),
      db.select().from(poLines).where(inArray(poLines.poId, ids)),
      db
        .select()
        .from(poChangeRequests)
        .where(and(inArray(poChangeRequests.poId, ids), eq(poChangeRequests.status, 'open'))),
      db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(
          inArray(
            users.id,
            rows.map((r) => r.ownerId).filter((x): x is string => !!x),
          ),
        ),
    ]);
    const day = today();
    return rows.map((po) => {
      const s = sups.find((x) => x.id === po.supplierId)!;
      const ls = lines.filter((l) => l.poId === po.id && l.status === 'open');
      const pending = ls.filter((l) => !l.completedOn);
      const dues = pending.map((l) => l.promisedDate ?? l.needDate).sort();
      const value = ls.reduce((a, l) => a + l.amount, 0);
      const got = ls.reduce((a, l) => a + Math.min(l.receivedQty, l.qty) * l.unitPrice, 0);
      const ch = changes.find((c) => c.poId === po.id);
      return {
        id: po.id,
        code: po.code,
        supplier: { id: s.id, code: s.code, name: s.name },
        status: po.status,
        statusLabel: PO_STATUS_LABELS[po.status],
        source: po.source,
        sourceLabel: PO_SOURCE_LABELS[po.source],
        currency: po.currency,
        totalAmount: po.totalAmount,
        revision: po.revision,
        lineCount: ls.length,
        nextDue: LIVE.includes(po.status) ? (dues[0] ?? null) : null,
        overdueLines: LIVE.includes(po.status) ? dues.filter((d) => d < day).length : 0,
        progress: value > 0 ? Math.round((got / value) * 100) : 0,
        openChange: ch ? { id: ch.id, initiator: ch.initiator, kind: ch.kind } : null,
        ackDueDate: po.status === 'issued' ? po.ackDueDate : null,
        owner: owners.find((o) => o.id === po.ownerId)?.name ?? null,
        issuedAt: po.issuedAt?.toISOString() ?? null,
        updatedAt: po.updatedAt.toISOString(),
      };
    });
  }

  private async lineViews(db: DbOrTx, poId: string): Promise<PoLineView[]> {
    const rows = await db
      .select({ line: poLines, item: items })
      .from(poLines)
      .innerJoin(items, eq(items.id, poLines.itemId))
      .where(eq(poLines.poId, poId))
      .orderBy(asc(poLines.lineNo));
    const transit = await this.inTransit(
      db,
      rows.map((r) => r.line.id),
    );
    const day = today();
    return rows.map(({ line: l, item }) => {
      const dueDate = l.promisedDate ?? l.needDate;
      const inT = transit.get(l.id) ?? 0;
      const remaining = l.status === 'open' ? r6(Math.max(0, l.qty - l.receivedQty)) : 0;
      const state: PoLineView['state'] =
        l.status === 'cancelled'
          ? 'cancelled'
          : l.completedOn
            ? 'received'
            : l.receivedQty > 0
              ? 'partial'
              : 'open';
      const late = l.status === 'open' && !l.completedOn ? daysBetween(dueDate, day) : 0;
      return {
        id: l.id,
        lineNo: l.lineNo,
        item: { id: item.id, code: item.code, name: item.name, spec: item.spec },
        qty: l.qty,
        uom: l.uom,
        unitPrice: l.unitPrice,
        amount: l.amount,
        needDate: l.needDate,
        promisedDate: l.promisedDate,
        dueDate,
        late: !!l.promisedDate && l.promisedDate > l.needDate,
        status: l.status,
        state,
        stateLabel: { open: t`미입고`, partial: t`부분 입고`, received: t`입고 완료`, cancelled: t`취소` }[
          state
        ],
        receivedQty: l.receivedQty,
        rejectedQty: l.rejectedQty,
        inTransitQty: inT,
        remainingQty: remaining,
        shippableQty: r6(Math.max(0, remaining - inT)),
        completedOn: l.completedOn,
        overdueDays: late > 0 ? late : null,
        note: l.note,
      };
    });
  }

  private async detail(db: DbOrTx, po: PoRow): Promise<PoDetail> {
    const [summary] = await this.summaries(db, [po]);
    const lines = await this.lineViews(db, po.id);
    const lineRows = await this.lineRows(db, po.id);
    const changeRows = await db
      .select()
      .from(poChangeRequests)
      .where(eq(poChangeRequests.poId, po.id))
      .orderBy(desc(poChangeRequests.seq));
    const people = await this.userNames(db, [
      ...changeRows.map((c) => c.createdBy),
      ...changeRows.map((c) => c.decidedBy),
    ]);
    const names = await this.itemNames(db, [
      ...lineRows.map((l) => l.itemId),
      ...changeRows.flatMap((c) => c.changes.flatMap((x) => (x.op === 'add' ? [x.itemId] : []))),
    ]);
    const changes: PoChangeView[] = changeRows.map((c) => ({
      id: c.id,
      seq: c.seq,
      initiator: c.initiator,
      initiatorLabel: c.initiator === 'buyer' ? t`발주사` : t`협력사`,
      kind: c.kind,
      kindLabel: c.kind === 'confirmation' ? t`납기 확인 제안` : t`변경 요청`,
      status: c.status,
      statusLabel: PO_CHANGE_STATUS_LABELS[c.status],
      reason: c.reason,
      response: c.response,
      baseRevision: c.baseRevision,
      lines: describeChanges(
        lineRows,
        c.kind === 'confirmation'
          ? c.changes.filter((x) => !(x.op === 'update' && isPlainConfirm(x, lineRows)))
          : c.changes,
        names,
      ),
      changes: c.changes,
      createdBy: c.createdBy ? (people.get(c.createdBy) ?? null) : null,
      createdAt: c.createdAt.toISOString(),
      decidedBy: c.decidedBy ? (people.get(c.decidedBy) ?? null) : null,
      decidedAt: c.decidedAt?.toISOString() ?? null,
    }));
    const asnRows = await db.select().from(asns).where(eq(asns.poId, po.id)).orderBy(desc(asns.createdAt));
    const receipts = await this.receiptViews(db, po.id, lineRows, names);
    const [rfx] = po.rfxId
      ? await db
          .select({ id: rfxEvents.id, code: rfxEvents.code, title: rfxEvents.title })
          .from(rfxEvents)
          .where(eq(rfxEvents.id, po.rfxId))
      : [];
    const [auction] = po.auctionId
      ? await db
          .select({ id: auctions.id, code: auctions.code, title: auctions.title })
          .from(auctions)
          .where(eq(auctions.id, po.auctionId))
      : [];
    const open = changes.find((c) => c.status === 'open');
    const warnings: string[] = [];
    if (open?.initiator === 'supplier') warnings.push(t`협력사가 보낸 ${open.kindLabel}을 검토해 주세요.`);
    if (open?.initiator === 'buyer') warnings.push(t`보낸 변경 요청에 협력사 응답을 기다리고 있습니다.`);
    if (summary!.overdueLines) warnings.push(t`납기가 지난 라인이 ${summary!.overdueLines}개 있습니다.`);
    const lateLines = lines.filter((l) => l.late && l.status === 'open');
    if (lateLines.length)
      warnings.push(t`요청일보다 늦게 확약된 라인: ${lateLines.map((l) => l.lineNo).join(', ')}`);
    if (po.status === 'issued' && po.ackDueDate && po.ackDueDate < today())
      warnings.push(t`확인 기한(${po.ackDueDate})이 지났습니다.`);
    if (LIVE.includes(po.status)) {
      const held = await this.quality?.holdsClose(db, po.id);
      if (held) warnings.push(held);
    }
    const shipped = asnRows.some((a) => a.status === 'shipped');
    const anyReceived = lines.some((l) => l.receivedQty > 0 || l.rejectedQty > 0);
    return {
      ...summary!,
      paymentTerms: po.paymentTerms,
      deliveryTerms: po.deliveryTerms,
      shipTo: po.shipTo,
      note: po.note,
      rfx: rfx ?? null,
      auction: auction ?? null,
      approvalRequestId: po.approvalRequestId,
      confirmedAt: po.confirmedAt?.toISOString() ?? null,
      closedAt: po.closedAt?.toISOString() ?? null,
      closeReason: po.closeReason,
      cancelledAt: po.cancelledAt?.toISOString() ?? null,
      cancelReason: po.cancelReason,
      lines,
      changes,
      asns: await this.asnViews(db, asnRows),
      receipts,
      warnings,
      can: {
        edit: po.status === 'draft',
        submit: po.status === 'draft',
        cancel: ['draft', 'issued', 'confirmed'].includes(po.status) && !anyReceived && !shipped,
        close: LIVE.includes(po.status) && !shipped,
        propose: LIVE.includes(po.status) && (po.status === 'issued' || !open),
        decide: open?.initiator === 'supplier',
        receive: LIVE.includes(po.status) && lines.some((l) => l.remainingQty > 0),
      },
    };
  }

  private async asnViews(db: DbOrTx, rows: AsnRow[]): Promise<AsnView[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [lines, pos, sups, fs] = await Promise.all([
      db
        .select({ a: asnLines, l: poLines, item: items })
        .from(asnLines)
        .innerJoin(poLines, eq(poLines.id, asnLines.poLineId))
        .innerJoin(items, eq(items.id, poLines.itemId))
        .where(inArray(asnLines.asnId, ids))
        .orderBy(asc(poLines.lineNo)),
      db
        .select({ id: purchaseOrders.id, code: purchaseOrders.code })
        .from(purchaseOrders)
        .where(inArray(purchaseOrders.id, [...new Set(rows.map((r) => r.poId))])),
      db
        .select()
        .from(suppliers)
        .where(inArray(suppliers.id, [...new Set(rows.map((r) => r.supplierId))])),
      db
        .select({ id: files.id, name: files.originalName })
        .from(files)
        .where(
          inArray(
            files.id,
            rows.map((r) => r.packingFileId).filter((x): x is string => !!x),
          ),
        ),
    ]);
    return rows.map((a) => {
      const s = sups.find((x) => x.id === a.supplierId)!;
      const f = fs.find((x) => x.id === a.packingFileId);
      return {
        id: a.id,
        code: a.code,
        poId: a.poId,
        poCode: pos.find((p) => p.id === a.poId)?.code ?? '',
        supplier: { id: s.id, code: s.code, name: s.name },
        status: a.status,
        statusLabel: ASN_STATUS_LABELS[a.status],
        shipDate: a.shipDate,
        eta: a.eta,
        carrier: a.carrier,
        trackingNo: a.trackingNo,
        note: a.note,
        packingFile: f ? { id: f.id, name: f.name } : null,
        lines: lines
          .filter((x) => x.a.asnId === a.id)
          .map((x) => ({
            lineNo: x.l.lineNo,
            poLineId: x.l.id,
            item: `${x.item.code} ${x.item.name}`,
            qty: x.a.qty,
            uom: x.l.uom,
            lotNo: x.a.lotNo,
          })),
        createdAt: a.createdAt.toISOString(),
        receivedAt: a.receivedAt?.toISOString() ?? null,
      };
    });
  }

  private async receiptViews(db: DbOrTx, poId: string, lines: LineRow[], names: Map<string, string>) {
    const rows = await db
      .select({ gr: goodsReceipts, asnCode: asns.code, by: users.name })
      .from(goodsReceipts)
      .leftJoin(asns, eq(asns.id, goodsReceipts.asnId))
      .leftJoin(users, eq(users.id, goodsReceipts.receivedBy))
      .where(eq(goodsReceipts.poId, poId))
      .orderBy(desc(goodsReceipts.createdAt));
    if (!rows.length) return [];
    const rl = await db
      .select()
      .from(goodsReceiptLines)
      .where(
        inArray(
          goodsReceiptLines.receiptId,
          rows.map((r) => r.gr.id),
        ),
      );
    const inspections =
      (await this.quality?.receiptInspections(
        db,
        rl.map((x) => x.id),
      )) ?? new Map<string, ReceiptInspection>();
    return rows.map(({ gr, asnCode, by }) => ({
      id: gr.id,
      code: gr.code,
      asnCode: asnCode ?? null,
      receivedOn: gr.receivedOn,
      note: gr.note,
      receivedBy: by ?? null,
      lines: rl
        .filter((x) => x.receiptId === gr.id)
        .map((x) => {
          const l = lines.find((y) => y.id === x.poLineId);
          return {
            lineNo: l?.lineNo ?? 0,
            item: l ? (names.get(l.itemId) ?? '') : '',
            acceptedQty: x.acceptedQty,
            rejectedQty: x.rejectedQty,
            rejectReason: x.rejectReason,
            lotNo: x.lotNo,
            inspection: inspections.get(x.id) ?? null,
          };
        })
        .sort((a, b) => a.lineNo - b.lineNo),
    }));
  }

  private async lineRows(db: DbOrTx, poId: string) {
    return db.select().from(poLines).where(eq(poLines.poId, poId)).orderBy(asc(poLines.lineNo));
  }

  private async itemNames(db: DbOrTx, ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map<string, string>();
    const rows = await db
      .select({ id: items.id, code: items.code, name: items.name })
      .from(items)
      .where(inArray(items.id, uniq));
    return new Map(rows.map((r) => [r.id, `${r.code} ${r.name}`]));
  }

  private async userNames(db: DbOrTx, ids: Array<string | null>) {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    if (!uniq.length) return new Map<string, string>();
    const rows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, uniq));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async row(db: DbOrTx, id: string) {
    const [r] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).limit(1);
    if (!r) throw notFound(t`발주`, id);
    return r;
  }

  private async lock(db: DbOrTx, id: string) {
    const [r] = await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))
      .for('update')
      .limit(1);
    if (!r) throw notFound(t`발주`, id);
    return r;
  }

  private async portalRow(db: DbOrTx, id: string, supplierId: string, lock = false) {
    const q = db
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.supplierId, supplierId),
          inArray(purchaseOrders.status, SENT),
        ),
      )
      .limit(1);
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw notFound(t`발주`, id);
    return r;
  }

  private async changeRow(db: DbOrTx, id: string) {
    const [r] = await db.select().from(poChangeRequests).where(eq(poChangeRequests.id, id)).limit(1);
    if (!r) throw notFound(t`변경 요청`, id);
    return r;
  }

  private async supplierRow(db: DbOrTx, ref: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const [s] = await db
      .select()
      .from(suppliers)
      .where(isUuid ? eq(suppliers.id, ref) : eq(suppliers.code, ref.toUpperCase()))
      .limit(1);
    if (!s) throw notFound(t`협력사`, ref);
    return s;
  }

  private async supplierById(db: DbOrTx, id: string) {
    const [s] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!s) throw notFound(t`협력사`, id);
    return s;
  }

  private async itemRow(db: DbOrTx, ref: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    const [i] = await db
      .select()
      .from(items)
      .where(isUuid ? eq(items.id, ref) : eq(items.code, ref))
      .limit(1);
    if (!i) throw notFound(t`품목`, ref);
    return i;
  }

  private link(id: string) {
    return `${this.opts.portalUrl}/portal/?po=${id}`;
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

  private async mailSupplier(tx: DbOrTx, po: PoRow, subject: () => string, body: () => string) {
    for (const to of await this.supplierRecipients(tx, po.supplierId)) {
      await queueMail(tx, { to, subject, body, relatedType: 'purchase_order', relatedId: po.id });
    }
  }

  private async mailOwner(tx: DbOrTx, po: PoRow, subject: () => string, body: () => string) {
    if (!po.ownerId) return;
    const [owner] = await tx
      .select({ email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, po.ownerId));
    if (owner?.status !== 'active') return;
    await queueMail(tx, { to: owner.email, subject, body, relatedType: 'purchase_order', relatedId: po.id });
  }
}

/** A confirmation entry that only promises the requested date (nothing to review). */
function isPlainConfirm(c: Extract<PoChange, { op: 'update' }>, lines: LineRow[]) {
  const l = lines.find((x) => x.lineNo === c.lineNo);
  return (
    !!l &&
    c.qty === undefined &&
    c.unitPrice === undefined &&
    c.needDate === undefined &&
    (!c.promisedDate || c.promisedDate <= l.needDate)
  );
}

/** Checks changes against the current lines; throws a readable VALIDATION error. */
export function validateChanges(
  lines: LineRow[],
  transit: Map<string, number>,
  changes: PoChange[],
  by: Party,
) {
  const touched = new Set<number>();
  let cancelled = 0;
  for (const c of changes) {
    if (c.op === 'add') {
      if (by !== 'buyer') throw new DomainError('VALIDATION', t`라인 추가는 발주사만 할 수 있습니다.`);
      continue;
    }
    const l = lines.find((x) => x.lineNo === c.lineNo);
    if (!l) throw new DomainError('VALIDATION', t`라인 ${c.lineNo}이(가) 없습니다.`);
    if (l.status !== 'open')
      throw new DomainError('VALIDATION', t`라인 ${c.lineNo}은(는) 취소된 라인입니다.`);
    if (touched.has(c.lineNo))
      throw new DomainError('VALIDATION', t`라인 ${c.lineNo}에 변경이 두 번 있습니다.`);
    touched.add(c.lineNo);
    const moving = l.receivedQty + l.rejectedQty + (transit.get(l.id) ?? 0) > 0;
    if (c.op === 'cancel') {
      if (moving)
        throw new DomainError(
          'VALIDATION',
          t`라인 ${c.lineNo}은(는) 이미 출하·입고되어 취소할 수 없습니다. 수량을 줄이세요.`,
        );
      cancelled++;
    } else if (c.op === 'split') {
      if (moving)
        throw new DomainError('VALIDATION', t`라인 ${c.lineNo}은(는) 이미 출하·입고되어 분할할 수 없습니다.`);
      const sum = r6(c.parts.reduce((a, p) => a + p.qty, 0));
      if (Math.abs(sum - l.qty) > 1e-6)
        throw new DomainError(
          'VALIDATION',
          t`라인 ${c.lineNo} 분할 수량 합계 ${fmt(sum)}이(가) 발주 수량 ${fmt(l.qty)}과 다릅니다.`,
        );
    } else {
      if (c.qty !== undefined) {
        const floor = r6(l.receivedQty + (transit.get(l.id) ?? 0));
        if (c.qty < floor - 1e-9)
          throw new DomainError(
            'VALIDATION',
            t`라인 ${c.lineNo}: 수량은 입고·출하된 ${fmt(floor)}보다 적을 수 없습니다.`,
          );
      }
      if (by === 'supplier' && c.needDate !== undefined)
        throw new DomainError(
          'VALIDATION',
          t`요청 납기일은 발주사만 바꿀 수 있습니다. 확약일(promisedDate)을 제안하세요.`,
        );
      if (by === 'buyer' && c.promisedDate !== undefined)
        throw new DomainError('VALIDATION', t`확약일은 협력사가 정합니다. 요청 납기일(needDate)을 바꾸세요.`);
      if (
        c.qty === undefined &&
        c.unitPrice === undefined &&
        c.needDate === undefined &&
        c.promisedDate === undefined
      )
        throw new DomainError('VALIDATION', t`라인 ${c.lineNo}에 바꿀 내용이 없습니다.`);
    }
  }
  const open = lines.filter((l) => l.status === 'open').length;
  const added = changes.filter((c) => c.op === 'add').length;
  if (open - cancelled + added <= 0)
    throw new DomainError('VALIDATION', t`모든 라인을 취소할 수는 없습니다. 발주 취소(po_cancel)를 쓰세요.`);
}

export function describeChanges(lines: LineRow[], changes: PoChange[], names: Map<string, string>): string[] {
  return changes.map((c) => {
    if (c.op === 'add')
      return t`추가: ${names.get(c.itemId) ?? c.itemId} ${fmt(c.qty)} × ${fmt(c.unitPrice)} · 납기 ${c.needDate}`;
    const l = lines.find((x) => x.lineNo === c.lineNo);
    const head = t`라인 ${c.lineNo}${l ? ` ${names.get(l.itemId) ?? ''}` : ''}`;
    if (c.op === 'cancel') return t`${head}: 취소`;
    if (c.op === 'split')
      return t`${head}: 분할 ${c.parts.map((p) => `${fmt(p.qty)} @ ${p.date}`).join(' / ')}`;
    const parts: string[] = [];
    if (c.qty !== undefined) parts.push(t`수량 ${l ? fmt(l.qty) : '?'} → ${fmt(c.qty)}`);
    if (c.unitPrice !== undefined) parts.push(t`단가 ${l ? fmt(l.unitPrice) : '?'} → ${fmt(c.unitPrice)}`);
    if (c.needDate !== undefined) parts.push(t`납기 ${l?.needDate ?? '?'} → ${c.needDate}`);
    if (c.promisedDate !== undefined)
      parts.push(
        l && c.promisedDate !== l.needDate
          ? t`확약 ${c.promisedDate} (요청 ${l.needDate})`
          : t`확약 ${c.promisedDate}`,
      );
    return `${head}: ${parts.join(', ')}`;
  });
}

function requireSupplier(actor: Actor): string {
  if (!actor.supplierId) throw forbidden(t`협력사 사용자만 이용할 수 있습니다.`);
  return actor.supplierId;
}
