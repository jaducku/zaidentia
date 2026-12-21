import {
  asnLines,
  asns,
  goodsReceiptLines,
  goodsReceipts,
  type InspectionCharacteristic,
  type InspectionResult,
  inspectionLots,
  inspectionPlans,
  ncrs,
  poChangeRequests,
  poLines,
  purchaseOrders,
  uuidv7,
} from '@zaidentia/db';
import { msg } from '@zaidentia/shared/i18n';
import { t, tr } from '../i18n/content.js';
import { aqlPlan, fixedPlan } from '../modules/quality/sampling.js';
import { nextNumber } from '../platform/numbering.js';
import { BUYER_OF, DEMO_SOURCES, type DemoSource } from './catalog.js';
import { nextMonth } from './master.js';
import {
  addDays,
  at,
  chunks,
  type DemoContext,
  diffDays,
  earlierOf,
  priceAt,
  roundAmount,
  roundQty,
  type SupplierRef,
  workday,
  yearOf,
} from './util.js';

const SEASON = [0.92, 0.86, 1.0, 1.0, 0.96, 1.04, 0.95, 1.0, 1.08, 1.14, 1.18, 1.04];
const CARRIERS = [
  'Maersk',
  'Evergreen',
  'HMM',
  'DHL Global Forwarding',
  'Kuehne+Nagel',
  'FedEx',
  msg('CJ대한통운'),
  msg('판토스'),
];
const SHIP_TO = msg('경기도 평택시 포승읍 평택항로 184 글로벌 통합물류센터 (GDC-1)');

interface Defect {
  key: string;
  title: string;
  type: (typeof ncrs.$inferInsert)['defectType'];
  detail: string;
}

/** Typical nonconformances by category (the characteristic that fails and how it reads). */
const DEFECTS: Record<string, Defect[]> = {
  'CP-MCH': [
    {
      key: 'A1',
      title: msg('아노다이징 이색·스크래치'),
      type: 'appearance',
      detail: msg('한도견본 대비 이색 및 모서리 스크래치가 샘플에서 다수 확인됨'),
    },
    {
      key: 'D1',
      title: msg('전장 치수 초과'),
      type: 'dimension',
      detail: msg('전장 치수가 상한 규격을 초과하여 조립 단차 발생 우려'),
    },
    {
      key: 'D2',
      title: msg('평탄도 불량 (휨)'),
      type: 'dimension',
      detail: msg('평탄도 0.3mm 초과로 LCD 모듈 조립 시 들뜸 발생'),
    },
  ],
  'CP-INJ': [
    {
      key: 'A1',
      title: msg('웰드라인·색차 불량'),
      type: 'appearance',
      detail: msg('카메라 홀 주변 웰드라인 및 색차 ΔE 1.0 초과'),
    },
    {
      key: 'F1',
      title: msg('후크 체결력 미달'),
      type: 'function',
      detail: msg('후크 파손·미체결로 조립 후 들뜸 발생'),
    },
  ],
  'CP-PWR': [
    {
      key: 'R1',
      title: msg('출력 리플 규격 초과'),
      type: 'function',
      detail: msg('전부하 조건에서 출력 리플이 150mVpp를 초과'),
    },
    {
      key: 'S1',
      title: msg('절연 내압 불량'),
      type: 'function',
      detail: msg('Hi-pot 3kVac 시험 중 누설 전류 초과 (안전 중요 특성)'),
    },
    {
      key: 'A1',
      title: msg('라벨 인쇄 불량'),
      type: 'labeling',
      detail: msg('정격 라벨의 인증 마크 인쇄 번짐'),
    },
  ],
  'CP-DSP': [
    {
      key: 'P1',
      title: msg('휘점 불량'),
      type: 'function',
      detail: msg('화이트 화면에서 휘점 2개 이상 검출 (Class I 기준 초과)'),
    },
    {
      key: 'U1',
      title: msg('빛샘 불량'),
      type: 'appearance',
      detail: msg('블랙 화면 하단부 빛샘이 한도견본 초과'),
    },
  ],
  'CP-THM': [
    {
      key: 'N1',
      title: msg('팬 소음 규격 초과'),
      type: 'function',
      detail: msg('최대 RPM에서 소음 39dBA 초과, 베어링 이음 동반'),
    },
    {
      key: 'T1',
      title: msg('열저항 미달'),
      type: 'function',
      detail: msg('열저항 0.48°C/W 초과: 히트파이프 접합부 솔더 보이드 추정'),
    },
  ],
  'CP-INP': [
    {
      key: 'F1',
      title: msg('키 입력 불량'),
      type: 'function',
      detail: msg('일부 키 미입력 및 백라이트 부분 미점등'),
    },
    {
      key: 'A1',
      title: msg('키캡 인쇄 불량'),
      type: 'appearance',
      detail: msg('한글 각인 위치 편차 및 인쇄 번짐'),
    },
  ],
  'CP-PCB': [
    {
      key: 'Z1',
      title: msg('임피던스 규격 이탈'),
      type: 'function',
      detail: msg('차동 임피던스가 85Ω±10% 범위를 이탈'),
    },
    {
      key: 'W1',
      title: msg('기판 휨 불량'),
      type: 'dimension',
      detail: msg('휨 0.75% 초과로 SMT 실장 불량 우려'),
    },
  ],
  PKG: [
    {
      key: 'A1',
      title: msg('인쇄·재단 불량'),
      type: 'packaging',
      detail: msg('박스 인쇄 핀트 불량 및 재단 치수 편차'),
    },
  ],
};

/** Suppliers whose performance changes over the history (months before today → multiplier). */
function drift(sup: string, monthsBack: number): { otd: number; reject: number } {
  if (sup === 'bright')
    return monthsBack <= 4
      ? { otd: 0.62, reject: 2.4 }
      : monthsBack <= 9
        ? { otd: 0.95, reject: 1.2 }
        : { otd: 1.18, reject: 0.35 };
  if (sup === 'vertex') return monthsBack <= 9 ? { otd: 0.7, reject: 1 } : { otd: 1.1, reject: 1 };
  if (sup === 'saigon')
    return monthsBack <= 3
      ? { otd: 1.08, reject: 0.6 }
      : monthsBack <= 10
        ? { otd: 0.92, reject: 1.3 }
        : { otd: 1.05, reject: 0.8 };
  if (sup === 'everwin')
    return monthsBack >= 8 && monthsBack <= 11 ? { otd: 0.9, reject: 2.2 } : { otd: 1.03, reject: 0.7 };
  if (sup === 'pacific')
    return monthsBack === 13 || monthsBack === 14 ? { otd: 0.4, reject: 1 } : { otd: 1.03, reject: 1 };
  return { otd: 1, reject: 1 };
}

function measured(c: InspectionCharacteristic, rng: DemoContext['rng'], fail: boolean): number[] {
  const lsl = c.lsl ?? 0;
  const usl = c.usl ?? (c.nominal ?? 1) * 1.2;
  const nominal = c.nominal ?? (lsl + usl) / 2;
  const spread = (usl - lsl) * 0.16;
  const digits = Math.abs(usl) < 5 ? 3 : Math.abs(usl) < 100 ? 2 : 1;
  const round = (v: number) => Number(v.toFixed(digits));
  const values = Array.from({ length: 5 }, () => round(nominal + (rng.next() - 0.5) * 2 * spread));
  if (fail) {
    values[1] = round(usl + (usl - lsl) * rng.between(0.04, 0.2));
    values[3] = round(usl + (usl - lsl) * rng.between(0.02, 0.12));
  }
  return values;
}

/**
 * Two years of purchase orders with their confirmations, shipping notices, receipts, incoming
 * inspections and nonconformance reports, written directly so every document carries its own
 * date. Recent orders are left in every open state the screens show.
 */
export async function seedOrderHistory(ctx: DemoContext) {
  const { db, rng } = ctx;
  const qa2 = ctx.staff.get('qa2')!.id;
  const qa1 = ctx.staff.get('qa1')!.id;

  const plans = await db.select().from(inspectionPlans);
  const planOf = (itemId: string, supplierId: string) =>
    plans.find((p) => p.itemId === itemId && p.supplierId === supplierId) ??
    plans.find((p) => p.itemId === itemId && p.supplierId === null);

  const bySupplier = new Map<string, DemoSource[]>();
  for (const s of DEMO_SOURCES) bySupplier.set(s.sup, [...(bySupplier.get(s.sup) ?? []), s]);

  // Recent rejections that the open-work screens rely on (supplier, item, receipt age in days).
  const scenarios: Array<{ sup: string; item: string; min: number; max: number; used?: boolean }> = [
    { sup: 'bright', item: 'ADP65', min: 3, max: 30 },
    { sup: 'bright', item: 'ADP65', min: 31, max: 75 },
    { sup: 'saigon', item: 'BEZEL14', min: 4, max: 40 },
    { sup: 'hefei', item: 'PNL14', min: 3, max: 34 },
    { sup: 'everwin', item: 'CCOV14', min: 3, max: 34 },
    { sup: 'sunrise', item: 'BAT54', min: 8, max: 50 },
    { sup: 'keytron', item: 'KBD-KR', min: 5, max: 45 },
    { sup: 'sejin', item: 'SVBEZEL', min: 5, max: 90 },
  ];
  const forced = (sup: string, item: string, age: number) => {
    const hit = scenarios.find(
      (x) => !x.used && x.sup === sup && x.item === item && age >= x.min && age <= x.max,
    );
    if (hit) hit.used = true;
    return Boolean(hit);
  };

  // Plan every order first so numbers are issued in date order.
  interface Planned {
    sup: SupplierRef;
    issue: string;
    sources: DemoSource[];
    monthsBack: number;
    monthIndex: number;
    growth: number;
  }
  const planned: Planned[] = [];
  const months: string[] = [];
  for (let m = ctx.start; m <= ctx.today; m = nextMonth(m)) months.push(m);
  for (const [idx, month] of months.entries()) {
    const monthsBack = months.length - 1 - idx;
    const growth = idx >= 12 ? 1.08 : 1;
    for (const [key, sources] of bySupplier) {
      const sup = ctx.sup.get(key);
      if (sup?.status !== 'approved') continue;
      // Big accounts order twice a month; small local ones every other month.
      const big = ['ridge', 'hanul', 'cascade'].includes(key);
      const small = ['greenpack', 'sejin', 'dongyang', 'daehan'].includes(key);
      if (small && idx % 2 === 1 && key !== 'greenpack') continue;
      const groups = big
        ? [sources.filter((_, i) => i % 2 === 0), sources.filter((_, i) => i % 2 === 1)]
        : [sources];
      for (const [g, group] of groups.entries()) {
        if (!group.length) continue;
        const issue = workday(addDays(month, g === 0 ? rng.int(1, 6) : rng.int(13, 19)));
        // History is acknowledged (three days or older): the open, unacknowledged orders are the
        // hand-made ones in live.ts, and an order issued today could carry a time still ahead.
        if (diffDays(issue, ctx.today) < 3) continue;
        planned.push({
          sup,
          issue,
          sources: group,
          monthsBack,
          monthIndex: Number(month.slice(5, 7)) - 1,
          growth: growth * (small && key !== 'greenpack' ? 2 : 1),
        });
      }
    }
  }
  planned.sort((a, b) => (a.issue < b.issue ? -1 : a.issue > b.issue ? 1 : a.sup.key < b.sup.key ? -1 : 1));

  const poRows: Array<typeof purchaseOrders.$inferInsert> = [];
  const lineRows: Array<typeof poLines.$inferInsert> = [];
  const asnRows: Array<typeof asns.$inferInsert> = [];
  const asnLineRows: Array<typeof asnLines.$inferInsert> = [];
  const grRows: Array<typeof goodsReceipts.$inferInsert> = [];
  const grLineRows: Array<typeof goodsReceiptLines.$inferInsert> = [];
  const lotRows: Array<typeof inspectionLots.$inferInsert> = [];
  const ncrRows: Array<typeof ncrs.$inferInsert> = [];
  const changeRows: Array<typeof poChangeRequests.$inferInsert> = [];
  let lotSeq = 0;

  for (const p of planned) {
    const { sup } = p;
    const d = drift(sup.key, p.monthsBack);
    const raw = Math.min(0.995, sup.otd * d.otd);
    // Dependable suppliers slip less often than a per-line draw over several lines would suggest.
    const otd = raw >= 0.9 ? 1 - (1 - raw) * 0.5 : raw;
    const reject = sup.lotReject * d.reject * 1.8;
    const buyer = ctx.staff.get(BUYER_OF[sup.key] ?? 'buyerMech')!;
    const poId = uuidv7();
    const code = await nextNumber(db, 'po', { prefix: 'PO', period: yearOf(p.issue), pad: 5 });
    const age = diffDays(p.issue, ctx.today);
    const acknowledged = age >= 3;
    const poLate = !rng.chance(otd);
    const poDelay = poLate ? rng.int(3, 14) : -rng.int(0, 3);
    // Long-lead suppliers sometimes confirm a later date than requested.
    const pushOut = acknowledged && rng.chance(sup.otd < 0.9 ? 0.22 : 0.06) ? rng.int(3, 8) : 0;

    let total = 0;
    let lineNo = 0;
    const receiptsByDay = new Map<
      string,
      Array<{ lineId: string; qty: number; itemKey: string; itemId: string }>
    >();
    const transit =
      sup.country === 'KR' ? rng.int(1, 2) : sup.country === 'US' ? rng.int(5, 9) : rng.int(4, 12);
    const shippedOpen: Array<{ lineId: string; qty: number; eta: string }> = [];
    const lineState = new Map<
      string,
      { received: number; rejected: number; completedOn: string | null; shipped: number; qty: number }
    >();
    let anyOpen = false;
    let lastReceipt: string | null = null;

    for (const s of p.sources) {
      const item = ctx.item.get(s.item)!;
      const qty = roundQty(s.monthly * SEASON[p.monthIndex]! * p.growth * rng.between(0.9, 1.1), s.moq);
      const price = priceAt(ctx, s.item, s.sup, p.issue);
      // Split larger lines into two deliveries a fortnight apart.
      const parts =
        qty >= s.moq * 4 && rng.chance(0.35) ? [Math.round(qty * 0.5), qty - Math.round(qty * 0.5)] : [qty];
      for (const [pi, partQty] of parts.entries()) {
        lineNo += 10;
        const lineId = uuidv7();
        const need = workday(addDays(p.issue, s.lt + rng.int(0, 4) + pi * 14));
        const promised = acknowledged ? addDays(need, pushOut) : null;
        const due = promised ?? need;
        const own = rng.chance(0.55) ? poDelay : rng.chance(otd) ? -rng.int(0, 3) : rng.int(3, 12);
        const actual = addDays(due, own);
        const amount = roundAmount(partQty * price.price, sup.currency);
        total += amount;
        const state = {
          received: 0,
          rejected: 0,
          completedOn: null as string | null,
          shipped: 0,
          qty: partQty,
        };
        lineState.set(lineId, state);
        if (acknowledged && actual <= ctx.today) {
          const list = receiptsByDay.get(actual) ?? [];
          list.push({ lineId, qty: partQty, itemKey: s.item, itemId: item.id });
          receiptsByDay.set(actual, list);
          state.completedOn = actual;
          state.shipped = partQty;
          if (!lastReceipt || actual > lastReceipt) lastReceipt = actual;
        } else {
          anyOpen = true;
          if (acknowledged && addDays(actual, -transit) <= ctx.today) {
            shippedOpen.push({ lineId, qty: partQty, eta: actual });
            state.shipped = partQty;
          }
        }
        lineRows.push({
          id: lineId,
          poId,
          lineNo,
          itemId: item.id,
          qty: partQty,
          uom: item.uom,
          unitPrice: price.price,
          amount,
          needDate: need,
          promisedDate: promised,
          status: 'open',
          priceRecordId: rng.chance(0.93) ? price.recordId : null,
          rfxAwardId: price.awardId,
        });
      }
    }

    // Shipping notices and receipts, one per arrival day.
    for (const [day, lines] of [...receiptsByDay].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const asnId = uuidv7();
      const grId = uuidv7();
      const ship = addDays(day, -transit);
      const lotBase = `${sup.code.slice(-3)}${day.slice(2).replaceAll('-', '')}`;
      asnRows.push({
        id: asnId,
        code: await nextNumber(db, 'asn', { prefix: 'ASN', period: yearOf(ship), pad: 5 }),
        poId,
        supplierId: sup.id,
        status: 'received',
        shipDate: ship,
        eta: addDays(day, rng.int(-1, 1)),
        carrier: tr(sup.country === 'KR' ? rng.pick(CARRIERS.slice(6)) : rng.pick(CARRIERS.slice(0, 6))),
        trackingNo: `${rng.pick(['MAEU', 'EGLV', 'HDMU', 'DHL', 'KNKX', 'FDX'])}${rng.int(100000000, 999999999)}`,
        createdBy: sup.userId,
        receivedAt: at(day, 14),
        createdAt: at(ship, 16),
        updatedAt: at(day, 14),
      });
      grRows.push({
        id: grId,
        code: await nextNumber(db, 'gr', { prefix: 'GR', period: yearOf(day), pad: 5 }),
        poId,
        supplierId: sup.id,
        asnId,
        receivedOn: day,
        receivedBy: qa2,
        createdAt: at(day, 14),
      });
      for (const [i, l] of lines.entries()) {
        const grLineId = uuidv7();
        const lotNo = `${lotBase}-${String(i + 1).padStart(2, '0')}`;
        asnLineRows.push({ asnId, poLineId: l.lineId, qty: l.qty, lotNo });
        const state = lineState.get(l.lineId)!;
        let accepted = l.qty;
        let rejectedQty = 0;
        const item = ctx.item.get(l.itemKey)!;
        const plan = planOf(l.itemId, sup.id);
        if (plan && plan.mode !== 'skip') {
          const pending = diffDays(day, ctx.today) <= 2;
          const rejectedLot =
            !pending && (forced(sup.key, l.itemKey, diffDays(day, ctx.today)) || rng.chance(reject));
          const sampling =
            plan.mode === 'fixed'
              ? fixedPlan(l.qty, plan.sampleSize ?? 8, plan.acceptNo ?? 0)
              : aqlPlan(l.qty, plan.aql ?? 0.65);
          const defect = rejectedLot ? rng.pick(DEFECTS[item.cat] ?? DEFECTS['CP-MCH']!) : null;
          const failing = defect
            ? (plan.characteristics.find((c) => c.key === defect.key) ?? plan.characteristics[0]!)
            : null;
          const found = rejectedLot
            ? failing?.critical
              ? rng.int(1, 2)
              : sampling.reject + rng.int(0, 3)
            : 0;
          const results: InspectionResult[] = pending
            ? []
            : plan.characteristics.map((c) => ({
                key: c.key,
                inspected: sampling.sampleSize,
                defects:
                  c.key === failing?.key
                    ? found
                    : !rejectedLot && c.kind === 'attribute' && rng.chance(0.04) && sampling.accept > 0
                      ? 1
                      : 0,
                values: c.kind === 'measure' ? measured(c, rng, c.key === failing?.key) : [],
                note: c.key === failing?.key ? tr(defect!.detail) : null,
              }));
          const lotId = uuidv7();
          const inspectedOn = addDays(day, rng.int(0, 1));
          lotSeq += 1;
          let ncrId: string | null = null;
          if (rejectedLot && defect) {
            ncrId = uuidv7();
            const ageDays = diffDays(day, ctx.today);
            const severity = failing?.critical ? 'critical' : found > sampling.reject + 1 ? 'major' : 'minor';
            const drawn = rng.pick([
              'sort',
              'sort',
              'sort',
              'sort',
              'return',
              'rework',
              'rework',
              'use_as_is',
              'use_as_is',
            ] as const);
            // Whole lots go back only when they are small and the supplier is a habitual offender.
            const disposition = drawn === 'return' && (l.qty > 600 || sup.lotReject < 0.02) ? 'sort' : drawn;
            const moved =
              disposition === 'return'
                ? l.qty
                : disposition === 'sort'
                  ? Math.max(1, Math.round(l.qty * rng.between(0.002, 0.012)))
                  : disposition === 'rework'
                    ? Math.max(1, Math.round(l.qty * rng.between(0.002, 0.008)))
                    : 0;
            const dispositioned = ageDays >= 3;
            const issued = ageDays >= 4;
            const acked = ageDays >= 8;
            const closed = ageDays >= 35;
            if (dispositioned) {
              rejectedQty = moved;
              accepted = l.qty - moved;
            }
            const unit = lineRows.find((x) => x.id === l.lineId)!.unitPrice as number;
            const claim =
              dispositioned && (disposition === 'sort' || disposition === 'rework')
                ? roundAmount(
                    moved * unit + (sup.currency === 'KRW' ? 350_000 : sup.currency === 'JPY' ? 40_000 : 280),
                    sup.currency,
                  )
                : null;
            ncrRows.push({
              id: ncrId,
              code: await nextNumber(db, 'ncr', { prefix: 'NCR', period: yearOf(inspectedOn), pad: 5 }),
              source: 'incoming',
              status: closed ? 'closed' : issued ? 'issued' : 'open',
              title: `${tr(item.name)} ${tr(defect.title)}`,
              description: t`수입검사 로트 불합격 (${lotNo}). ${tr(defect.detail)}. 샘플 ${sampling.sampleSize}개 중 ${found}개 부적합 (합격 판정 개수 ${sampling.accept}).`,
              defectType: defect.type,
              severity,
              supplierId: sup.id,
              itemId: l.itemId,
              poId,
              inspectionLotId: lotId,
              lotNo,
              affectedQty: l.qty,
              defectQty: found,
              disposition: dispositioned ? disposition : null,
              rejectedQty: dispositioned ? moved : null,
              dispositionNote: dispositioned
                ? disposition === 'return'
                  ? tr('전량 반품, 대체품 긴급 납품 요청')
                  : disposition === 'sort'
                    ? tr('라인 투입 일정상 전수 선별 후 양품 사용, 선별 비용 청구')
                    : disposition === 'rework'
                      ? tr('협력사 상주 인원 재작업 후 재검사 합격')
                      : tr('기능 영향 없음 확인, 설계·품질 합의로 특채 (1회 한정)')
                : null,
              dispositionedAt: dispositioned ? at(addDays(inspectedOn, 2), 15) : null,
              dispositionedBy: dispositioned ? qa1 : null,
              claimAmount: claim,
              claimCurrency: claim ? sup.currency : null,
              claimNote: claim ? tr('선별·재작업 공수 및 불량 자재 비용') : null,
              ownerId: qa1,
              issuedAt: issued ? at(addDays(inspectedOn, 3), 11) : null,
              ackAt: acked ? at(addDays(inspectedOn, rng.int(4, 7)), 10) : null,
              ackBy: acked ? sup.userId : null,
              ackComment: acked ? tr('불량 내용 확인하였으며 원인 분석 후 대책서를 회신하겠습니다.') : null,
              disputed: false,
              closedAt: closed ? at(addDays(inspectedOn, rng.int(18, 32)), 16) : null,
              closeComment: closed ? tr('대책 유효성 확인 (후속 3로트 합격), 종결') : null,
              createdAt: at(inspectedOn, 16),
              updatedAt: at(closed ? addDays(inspectedOn, 20) : inspectedOn, 16),
            });
          }
          lotRows.push({
            id: lotId,
            code: `IL-${yearOf(day)}-`,
            receiptId: grId,
            receiptLineId: grLineId,
            poId,
            poLineId: l.lineId,
            itemId: l.itemId,
            supplierId: sup.id,
            planId: plan.id,
            planRevision: plan.revision,
            lotNo,
            lotQty: l.qty,
            receivedOn: day,
            sampling,
            characteristics: plan.characteristics,
            status: pending ? 'pending' : rejectedLot ? 'rejected' : 'accepted',
            results,
            defects: pending ? null : results.reduce((a, r) => a + r.defects, 0),
            note: rejectedLot ? tr(defect!.title) : null,
            inspectedBy: pending ? null : qa2,
            inspectedAt: pending ? null : at(inspectedOn, 15, rng.int(0, 50)),
            ncrId,
            createdAt: at(day, 14, 5),
            updatedAt: at(pending ? day : inspectedOn, 15),
          });
        }
        grLineRows.push({
          id: grLineId,
          receiptId: grId,
          poLineId: l.lineId,
          acceptedQty: accepted,
          rejectedQty,
          rejectReason: rejectedQty ? tr('수입검사 부적합 처분') : null,
          lotNo,
        });
        state.received += accepted;
        state.rejected += rejectedQty;
      }
    }

    // Goods on the water.
    if (shippedOpen.length) {
      const eta = shippedOpen.map((x) => x.eta).sort()[0]!;
      const ship = earlierOf(addDays(eta, -transit), ctx.today);
      const asnId = uuidv7();
      asnRows.push({
        id: asnId,
        code: await nextNumber(db, 'asn', { prefix: 'ASN', period: yearOf(ship), pad: 5 }),
        poId,
        supplierId: sup.id,
        status: 'shipped',
        shipDate: ship,
        eta,
        carrier: tr(sup.country === 'KR' ? rng.pick(CARRIERS.slice(6)) : rng.pick(CARRIERS.slice(0, 6))),
        trackingNo: `${rng.pick(['MAEU', 'EGLV', 'HDMU', 'DHL', 'KNKX', 'FDX'])}${rng.int(100000000, 999999999)}`,
        note: eta < ctx.today ? tr('통관 지연으로 도착 예정일이 늦어지고 있습니다.') : null,
        createdBy: sup.userId,
        createdAt: at(ship, 16),
        updatedAt: at(ship, 16),
      });
      for (const [i, l] of shippedOpen.entries())
        asnLineRows.push({
          asnId,
          poLineId: l.lineId,
          qty: l.qty,
          lotNo: `${sup.code.slice(-3)}${ship.slice(2).replaceAll('-', '')}-${String(i + 1).padStart(2, '0')}`,
        });
    }

    for (const row of lineRows) {
      const st = lineState.get(row.id!);
      if (!st || row.poId !== poId) continue;
      row.receivedQty = st.received;
      row.rejectedQty = st.rejected;
      row.shippedQty = st.shipped;
      row.completedOn = st.completedOn;
    }

    const closed = !anyOpen && lastReceipt !== null && diffDays(lastReceipt, ctx.today) > 1;
    const confirmedOn = addDays(p.issue, rng.int(0, 2));
    poRows.push({
      id: poId,
      code,
      supplierId: sup.id,
      status: closed ? 'closed' : acknowledged ? 'confirmed' : 'issued',
      currency: sup.currency,
      paymentTerms: sup.paymentTerms,
      deliveryTerms: tr(sup.deliveryTerms),
      shipTo: tr(SHIP_TO),
      note: pushOut
        ? null
        : rng.chance(0.08)
          ? tr('분할 납품 시 납품서에 발주 라인 번호를 기재해 주세요.')
          : null,
      source: lineRows.some((r) => r.poId === poId && r.rfxAwardId) ? 'rfx' : 'manual',
      ownerId: buyer.id,
      revision: pushOut ? 1 : 0,
      totalAmount: roundAmount(total, sup.currency),
      ackDueDate: workday(addDays(p.issue, 3)),
      issuedAt: at(p.issue, rng.int(9, 16), rng.int(0, 59)),
      confirmedAt: acknowledged ? at(earlierOf(confirmedOn, ctx.today), rng.int(9, 17)) : null,
      closedAt: closed ? at(lastReceipt!, 17) : null,
      closeReason: closed ? tr('전량 입고로 발주 완료') : null,
      createdAt: at(addDays(p.issue, -1), 15),
      updatedAt: at(closed ? lastReceipt! : acknowledged ? confirmedOn : p.issue, 17),
    });
    if (pushOut) {
      changeRows.push({
        poId,
        seq: 1,
        initiator: 'supplier',
        kind: 'confirmation',
        status: 'accepted',
        reason: rng.pick([
          tr('생산 캐파 부족으로 요청 납기 대응 불가'),
          tr('원자재 입고 지연'),
          tr('선적 스케줄(선복) 부족'),
          tr('춘절 연휴 생산 공백'),
        ]),
        changes: lineRows
          .filter((r) => r.poId === poId)
          .map((r) => ({ op: 'update' as const, lineNo: r.lineNo, promisedDate: r.promisedDate as string })),
        baseRevision: 0,
        response: tr('생산 계획 조정으로 수용합니다.'),
        createdBy: sup.userId,
        decidedBy: buyer.id,
        decidedAt: at(addDays(p.issue, 3), 11),
        createdAt: at(addDays(p.issue, 2), 15),
      });
    }
  }

  // Inspection lot numbers in receipt order.
  lotRows.sort((a, b) => (a.receivedOn! < b.receivedOn! ? -1 : a.receivedOn! > b.receivedOn! ? 1 : 0));
  for (const lot of lotRows)
    lot.code = await nextNumber(db, 'inspection_lot', {
      prefix: 'IL',
      period: yearOf(lot.receivedOn as string),
      pad: 5,
    });

  for (const c of chunks(poRows)) await db.insert(purchaseOrders).values(c);
  for (const c of chunks(lineRows, 300)) await db.insert(poLines).values(c);
  for (const c of chunks(changeRows)) await db.insert(poChangeRequests).values(c);
  for (const c of chunks(asnRows)) await db.insert(asns).values(c);
  for (const c of chunks(asnLineRows, 1000)) await db.insert(asnLines).values(c);
  for (const c of chunks(grRows)) await db.insert(goodsReceipts).values(c);
  for (const c of chunks(grLineRows, 1000)) await db.insert(goodsReceiptLines).values(c);
  // Lots and NCRs reference each other; insert lots without the link, then the reports.
  for (const c of chunks(lotRows, 150)) await db.insert(inspectionLots).values(c);
  for (const c of chunks(ncrRows, 200)) await db.insert(ncrs).values(c);
  ctx.logger.info(
    {
      orders: poRows.length,
      lines: lineRows.length,
      receipts: grRows.length,
      lots: lotRows.length,
      ncrs: ncrRows.length,
      lotSeq,
    },
    'demo order history generated',
  );
}
