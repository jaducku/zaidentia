import {
  auctionBids,
  auctionLines,
  auctionSuppliers,
  auctions,
  type CostLine,
  costBreakdowns,
  priceRecords,
  rfxAwards,
  rfxEvents,
  rfxLines,
  rfxMessages,
  rfxQuoteLines,
  rfxQuotes,
  rfxRounds,
  rfxSuppliers,
} from '@zaidentia/db';
import { msg } from '@zaidentia/shared/i18n';
import { eq } from 'drizzle-orm';
import { t, tr } from '../i18n/content.js';
import { nextNumber } from '../platform/numbering.js';
import { DEMO_SOURCES } from './catalog.js';
import { addDays, at, type DemoContext, priceAt, roundAmount, roundPrice, roundQty, yearOf } from './util.js';

const RFX_PREFIX = { rfi: 'RFI', rfq: 'RFQ', rfp: 'RFP' } as const;

interface Bidder {
  sup: string;
  /** Quoted price as a factor of the incumbent's current price, per item or for all lines. */
  factor?: number | Record<string, number>;
  /** Improvement factor applied in the negotiation round. */
  round2?: number;
  decline?: string;
  viewedOnly?: boolean;
  note?: string;
  tooling?: number;
  lt?: number;
}

interface RfxSpec {
  type: 'rfq' | 'rfp' | 'rfi';
  title: string;
  description: string;
  /** Days before today the event was published. */
  daysAgo: number;
  buyer: string;
  currency: 'USD' | 'KRW' | 'JPY';
  costBreakdown?: 'none' | 'optional' | 'required';
  lines: Array<{ item: string; months: number; target: number; note?: string }>;
  bidders: Bidder[];
  /** Item → winning supplier. */
  winners?: Record<string, string>;
  state: 'awarded' | 'opened' | 'published' | 'draft' | 'cancelled';
  /** Days from publication to the quote deadline. */
  window?: number;
  round2Message?: string;
  qa?: { sup: string; q: string; a: string };
  cancelReason?: string;
}

/** Incumbent (largest share) source of an item. */
function incumbent(item: string) {
  return DEMO_SOURCES.filter((s) => s.item === item).sort((a, b) => b.share - a.share)[0]!;
}

const COST_SPLIT: Array<[CostLine['category'], string, number]> = [
  ['material', msg('원재료·구매 부품'), 0.52],
  ['process', msg('가공·조립 공수'), 0.24],
  ['overhead', msg('제조 간접비·감가상각'), 0.1],
  ['logistics', msg('포장·물류'), 0.05],
  ['profit', msg('일반관리비·이윤'), 0.09],
];

function costLines(unitPrice: number, currency: string, skew: number): CostLine[] {
  const lines = COST_SPLIT.map(([category, name, share], i) => ({
    category,
    name: tr(name),
    amount: roundAmount(
      unitPrice * (share + (i === 0 ? skew : i === 1 ? -skew : 0)),
      currency === 'KRW' ? 'KRW' : 'X',
    ),
  }));
  const diff = Math.round((unitPrice - lines.reduce((a, l) => a + l.amount, 0)) * 100) / 100;
  lines[lines.length - 1]!.amount = Math.round((lines[lines.length - 1]!.amount + diff) * 100) / 100;
  return lines;
}

/**
 * Applies an award to the price master: the winner's running price ends the day before, the
 * awarded price starts, and later scheduled revisions keep their relative change.
 */
async function applyAward(
  ctx: DemoContext,
  input: {
    item: string;
    sup: string;
    day: string;
    price: number;
    currency: string;
    lt: number;
    moq: number;
    source: 'rfx' | 'auction';
    rfxId?: string;
    awardId?: string;
    auctionId?: string;
    buyer: string;
    reason: string;
  },
) {
  const { db } = ctx;
  const key = `${input.item}|${input.sup}`;
  const steps = ctx.prices.get(key) ?? [];
  const current = [...steps].reverse().find((p) => p.from <= input.day);
  const later = steps.filter((p) => p.from > input.day);
  const sup = ctx.sup.get(input.sup)!;
  const item = ctx.item.get(input.item)!;
  if (current) {
    await db
      .update(priceRecords)
      .set({ validTo: addDays(input.day, -1), status: 'superseded' })
      .where(eq(priceRecords.id, current.recordId));
    const ratio = input.price / current.price;
    for (const p of later) {
      p.price = roundPrice(p.price * ratio, input.currency);
      await db.update(priceRecords).set({ unitPrice: p.price }).where(eq(priceRecords.id, p.recordId));
    }
  }
  const [row] = await db
    .insert(priceRecords)
    .values({
      itemId: item.id,
      supplierId: sup.id,
      currency: input.currency,
      unitPrice: input.price,
      uom: item.uom,
      minQty: 0,
      validFrom: input.day,
      validTo: later[0] ? addDays(later[0].from, -1) : null,
      leadTimeDays: input.lt,
      moq: input.moq,
      paymentTerms: sup.paymentTerms,
      deliveryTerms: sup.deliveryTerms,
      status: later[0] ? 'superseded' : 'active',
      source: input.source,
      rfxId: input.rfxId,
      rfxAwardId: input.awardId,
      auctionId: input.auctionId,
      reason: input.reason,
      createdBy: ctx.staff.get(input.buyer)!.id,
      createdAt: at(input.day, 16),
    })
    .returning({ id: priceRecords.id });
  const point = { from: input.day, price: input.price, recordId: row!.id, awardId: input.awardId ?? null };
  ctx.prices.set(
    key,
    [...steps.filter((p) => p.from <= input.day && p !== undefined), point, ...later].sort((a, b) =>
      a.from < b.from ? -1 : a.from > b.from ? 1 : 0,
    ),
  );
}

function rfxSpecs(y: number): RfxSpec[] {
  return [
    // ---- last year
    {
      type: 'rfq',
      title: t`${y - 1}년 하반기 배터리 팩 54Wh 물량 배정`,
      description: tr(
        '4셀 54Wh 배터리 팩 하반기 물량에 대한 견적 요청입니다. 2원화 유지, 물량 배분은 견적 결과에 따릅니다.',
      ),
      daysAgo: 560,
      buyer: 'buyerMech',
      currency: 'USD',
      lines: [{ item: 'BAT54', months: 6, target: 0.97 }],
      bidders: [
        { sup: 'sunrise', factor: 0.965, note: tr('셀 단가 인하분 반영') },
        { sup: 'nuri', factor: 1.03, note: tr('국내 생산, 리드타임 4주') },
      ],
      winners: { BAT54: 'sunrise' },
      state: 'awarded',
    },
    {
      type: 'rfq',
      title: tr('카메라·스피커 모듈 연간 단가 견적'),
      description: tr('FHD IR 카메라 모듈과 스피커 모듈의 차년도 연간 물량 견적입니다.'),
      daysAgo: 440,
      buyer: 'buyerEms',
      currency: 'USD',
      lines: [
        { item: 'CAM', months: 12, target: 0.95 },
        { item: 'SPK', months: 12, target: 0.96 },
      ],
      bidders: [
        { sup: 'lumens', factor: { CAM: 0.96, SPK: 0.97 }, round2: 0.985 },
        {
          sup: 'keytron',
          factor: { CAM: 1.02, SPK: 0.99 },
          round2: 0.99,
          note: tr('카메라 모듈은 외주 조달'),
        },
      ],
      round2Message: tr('최저가 대비 2% 이상 개선된 최종 견적을 요청드립니다.'),
      winners: { CAM: 'lumens', SPK: 'lumens' },
      state: 'awarded',
    },
    // ---- this year
    {
      type: 'rfq',
      title: t`${y}년 USB-C 어댑터 65W/100W 연간 물량`,
      description: tr('GaN 어댑터 2종의 연간 물량 견적입니다. DoE Level VI, 안전 인증(KC/UL/CE) 유지 조건.'),
      daysAgo: 300,
      buyer: 'buyerMech',
      currency: 'USD',
      lines: [
        { item: 'ADP65', months: 12, target: 0.95 },
        { item: 'ADP100', months: 12, target: 0.95 },
      ],
      bidders: [
        {
          sup: 'taoyuan',
          factor: { ADP65: 0.955, ADP100: 0.95 },
          round2: 0.985,
          note: tr('태국 공장 생산분 포함'),
        },
        { sup: 'bright', factor: { ADP65: 0.94, ADP100: 0.99 }, round2: 0.995 },
        { sup: 'nuri', decline: tr('어댑터 생산 라인 미보유') },
      ],
      round2Message: tr('65W는 목표가 대비 여유가 있습니다. 최종 견적을 제출해 주세요.'),
      winners: { ADP65: 'taoyuan', ADP100: 'taoyuan' },
      state: 'awarded',
      qa: {
        sup: 'bright',
        q: tr('AC 플러그 타입별 물량 비중을 알 수 있을까요?'),
        a: tr('KR 35%, US 40%, EU 20%, 기타 5% 수준이며 분기별 포캐스트로 확정합니다.'),
      },
    },
    {
      type: 'rfq',
      title: tr('노트북 14형 기구 커버 (A/C/D) 원가절감 견적'),
      description: tr('ZB-7450 A/C/D 커버의 VE 제안 포함 견적입니다. 원가 구성 제출 필수.'),
      daysAgo: 235,
      buyer: 'buyerMech',
      currency: 'USD',
      costBreakdown: 'required',
      lines: [
        { item: 'ACOV14', months: 12, target: 0.95 },
        { item: 'CCOV14', months: 12, target: 0.95 },
        { item: 'DCOV14', months: 12, target: 0.95 },
      ],
      bidders: [
        {
          sup: 'everwin',
          factor: { ACOV14: 0.955, CCOV14: 0.96, DCOV14: 0.95 },
          tooling: 0,
          note: tr('CNC 사이클타임 단축 VE 반영'),
        },
        {
          sup: 'taihu',
          factor: { ACOV14: 1.04, CCOV14: 1.08, DCOV14: 0.99 },
          tooling: 48000,
          note: tr('신규 금형·지그 필요'),
        },
        { sup: 'jarl', decline: tr('대형 외장 부품 생산 설비 없음') },
      ],
      winners: { ACOV14: 'everwin', CCOV14: 'everwin', DCOV14: 'everwin' },
      state: 'awarded',
    },
    {
      type: 'rfq',
      title: tr('14/16형 FHD+ 패널 하반기 물량 배정'),
      description: tr('IPS FHD+ 패널 2종의 하반기 물량 견적입니다. 불량 화소 기준은 ISO 9241-307 Class I.'),
      daysAgo: 190,
      buyer: 'buyerEms',
      currency: 'USD',
      lines: [
        { item: 'PNL14', months: 6, target: 0.96 },
        { item: 'PNL16', months: 6, target: 0.96 },
      ],
      bidders: [
        { sup: 'hefei', factor: { PNL14: 0.95, PNL16: 0.975 }, round2: 0.99 },
        {
          sup: 'saehan',
          factor: { PNL14: 1.01, PNL16: 0.955 },
          round2: 0.985,
          note: tr('16형은 8.6세대 라인 전환으로 단가 인하 가능'),
        },
      ],
      round2Message: tr('물량 배분은 라인별 최저가 기준입니다. 최종 견적을 제출해 주세요.'),
      winners: { PNL14: 'hefei', PNL16: 'saehan' },
      state: 'awarded',
    },
    {
      type: 'rfq',
      title: tr('열모듈·서버 팬 연간 단가 견적'),
      description: tr('노트북 열모듈 2종과 서버 핫스왑 팬의 연간 단가 견적입니다.'),
      daysAgo: 130,
      buyer: 'buyerMech',
      currency: 'USD',
      lines: [
        { item: 'THM14', months: 12, target: 0.96 },
        { item: 'THM16', months: 12, target: 0.96 },
        { item: 'FAN60', months: 12, target: 0.97 },
      ],
      bidders: [
        { sup: 'thermal', factor: { THM14: 0.965, THM16: 0.96, FAN60: 0.97 } },
        {
          sup: 'taoyuan',
          factor: { THM14: 1.06, THM16: 1.09, FAN60: 0.985 },
          note: tr('팬은 자사 생산, 열모듈은 외주'),
        },
      ],
      winners: { THM14: 'thermal', THM16: 'thermal', FAN60: 'thermal' },
      state: 'awarded',
    },
    {
      type: 'rfq',
      title: tr('키보드·터치패드 차년도 단가 견적'),
      description: tr('백라이트 키보드 3종과 글래스 터치패드의 차년도 단가 견적입니다.'),
      daysAgo: 95,
      buyer: 'buyerEms',
      currency: 'USD',
      lines: [
        { item: 'KBD-KR', months: 12, target: 0.96 },
        { item: 'KBD-US', months: 12, target: 0.96 },
        { item: 'KBD16', months: 12, target: 0.96 },
        { item: 'TPAD', months: 12, target: 0.96 },
      ],
      bidders: [
        { sup: 'keytron', factor: 0.96, note: tr('태국 공장 생산분 관세 절감 반영') },
        { sup: 'lumens', decline: tr('키보드 생산 품목 아님') },
        { sup: 'formosa', factor: 1.05, note: tr('ODM 턴키 조달 기준') },
      ],
      winners: { 'KBD-KR': 'keytron', 'KBD-US': 'keytron', KBD16: 'keytron', TPAD: 'keytron' },
      state: 'awarded',
    },
    {
      type: 'rfp',
      title: tr('서버 L10 통합·검사 용역 (ZR-760/660) 재계약'),
      description: tr(
        '서버 시스템 조립, 펌웨어 적재, 24시간 번인, 구성 검증을 포함한 L10 용역 제안 요청입니다. 멕시코·말레이시아 등 중국 외 생산 옵션을 함께 제안해 주세요.',
      ),
      daysAgo: 62,
      buyer: 'buyerEms',
      currency: 'USD',
      costBreakdown: 'required',
      lines: [{ item: 'SVC-SV', months: 12, target: 0.95, note: tr('번인 24h 포함, 불량 재작업 포함 단가') }],
      bidders: [
        {
          sup: 'taihu',
          factor: 0.95,
          round2: 0.985,
          note: tr('쿤산 기준. 과달라하라 공장은 2027년 2분기부터 +6%'),
        },
        { sup: 'formosa', factor: 1.02, round2: 0.97, note: tr('충칭 서버 라인 신설') },
        { sup: 'penang', factor: 1.08, note: tr('페낭 생산, 관세 영향 없음') },
      ],
      round2Message: tr('번인 공정 자동화율과 재작업 비용 포함 여부를 명확히 한 최종 제안을 요청드립니다.'),
      winners: { 'SVC-SV': 'taihu' },
      state: 'awarded',
      qa: {
        sup: 'penang',
        q: tr('번인 테스트 시 전력 비용은 단가에 포함해야 합니까?'),
        a: tr(
          '네, 전력·설비 상각을 모두 포함한 단가로 제출해 주세요. 원가 구성에 별도 항목으로 표시 바랍니다.',
        ),
      },
    },
    // ---- in progress
    {
      type: 'rfq',
      title: tr('노트북 힌지 2원화 소싱 (14/16형)'),
      description: tr(
        '단독 공급원인 힌지의 2원화를 위한 견적입니다. MIM 공법, 토크 사양 및 30,000회 내구 시험 성적 제출 필수.',
      ),
      daysAgo: 16,
      buyer: 'buyerMech',
      currency: 'USD',
      costBreakdown: 'optional',
      lines: [
        { item: 'HINGE14', months: 12, target: 0.97 },
        { item: 'HINGE16', months: 12, target: 0.97 },
      ],
      bidders: [
        { sup: 'jarl', factor: { HINGE14: 0.975, HINGE16: 0.98 }, note: tr('현 양산 단가 대비 인하') },
        {
          sup: 'everwin',
          factor: { HINGE14: 0.95, HINGE16: 0.985 },
          tooling: 22000,
          lt: 45,
          note: tr('MIM 금형 신규 제작 6주'),
        },
        { sup: 'taihu', factor: { HINGE14: 1.04, HINGE16: 1.02 }, tooling: 31000, lt: 50 },
      ],
      state: 'opened',
      window: 12,
      qa: {
        sup: 'everwin',
        q: tr('토크 사양의 측정 조건(개폐 각도, 온도)을 알려 주십시오.'),
        a: tr('상온 23±2℃, 개폐각 90°에서 측정하며 상세 조건은 도면 주기 5항을 참조하세요.'),
      },
    },
    {
      type: 'rfq',
      title: tr('LCD 베젤 14형 국내 2원화 견적'),
      description: tr('LCD 베젤(B 커버)의 국내 2원화 견적입니다. 색차 ΔE 1.0 이내, 웰드라인 한도견본 기준.'),
      daysAgo: 21,
      buyer: 'buyerMech',
      currency: 'USD',
      lines: [{ item: 'BEZEL14', months: 12, target: 1.0 }],
      bidders: [
        { sup: 'saigon', factor: 0.99 },
        {
          sup: 'sejin',
          factor: 1.035,
          tooling: 15000,
          lt: 21,
          note: tr('국내 생산, 납기 3주. 금형 이관 가능'),
        },
      ],
      state: 'opened',
      window: 12,
    },
    {
      type: 'rfq',
      title: t`${y + 1}년 1분기 DDR5 메모리 물량 배정`,
      description: tr(
        'SO-DIMM 16GB, RDIMM 32/64GB의 1분기 물량 배정 견적입니다. 분기 고정 단가로 제출해 주세요.',
      ),
      daysAgo: 4,
      buyer: 'buyerSemi',
      currency: 'USD',
      lines: [
        { item: 'SODIMM16', months: 3, target: 1.03 },
        { item: 'RDIMM32', months: 3, target: 1.04 },
        { item: 'RDIMM64', months: 3, target: 1.04 },
      ],
      bidders: [
        { sup: 'hanul', factor: 1.045 },
        { sup: 'cascade', viewedOnly: true },
      ],
      state: 'published',
      window: 10,
    },
    {
      type: 'rfi',
      title: tr('인도 생산 PBA·완제품 조립 역량 조사 (RFI)'),
      description: tr(
        '인도 내 PBA/완제품 조립 역량, PLI 인센티브 적용 여부, 현지 부품 조달 비중에 대한 정보 요청입니다.',
      ),
      daysAgo: 6,
      buyer: 'buyerEms',
      currency: 'USD',
      lines: [
        { item: 'SVC-PBA', months: 12, target: 1.0, note: tr('참고 물량') },
        { item: 'SVC-NB', months: 12, target: 1.0, note: tr('참고 물량') },
      ],
      bidders: [
        { sup: 'formosa', factor: 1.06, note: tr('첸나이 공장 2027년 1분기 가동 예정') },
        { sup: 'penang', viewedOnly: true },
      ],
      state: 'published',
      window: 14,
    },
    {
      type: 'rfq',
      title: tr('Wi-Fi 7 모듈 2원화 견적'),
      description: tr('Wi-Fi 7 + BT 5.4 M.2 2230 모듈 2원화 검토용 견적입니다. (작성 중)'),
      daysAgo: 1,
      buyer: 'buyerSemi',
      currency: 'USD',
      lines: [{ item: 'WIFI7', months: 12, target: 0.95 }],
      bidders: [{ sup: 'nordlink' }, { sup: 'hsinchu' }],
      state: 'draft',
    },
    {
      type: 'rfq',
      title: tr('엔터프라이즈 HDD 12TB 스팟 물량'),
      description: tr('프로젝트성 추가 물량 3,000대 견적.'),
      daysAgo: 150,
      buyer: 'buyerSemi',
      currency: 'USD',
      lines: [{ item: 'HDD12', months: 2, target: 0.98 }],
      bidders: [
        { sup: 'pacific', factor: 1.01 },
        { sup: 'cascade', decline: tr('HDD 미취급') },
      ],
      state: 'cancelled',
      cancelReason: tr('고객 프로젝트 보류로 추가 물량 취소'),
    },
  ];
}

export async function seedSourcingHistory(ctx: DemoContext) {
  const { db, rng } = ctx;
  const y = Number(yearOf(ctx.today));
  const specs = rfxSpecs(y).sort((a, b) => b.daysAgo - a.daysAgo);
  for (const spec of specs) {
    const published = addDays(ctx.today, -spec.daysAgo);
    if (published < ctx.start) continue;
    const window = spec.window ?? 10;
    const due1 = addDays(published, window);
    const twoRounds = spec.bidders.some((b) => b.round2) && spec.state === 'awarded';
    const due2 = addDays(due1, 8);
    const lastDue = twoRounds ? due2 : due1;
    const opened = addDays(lastDue, 1);
    const awardedOn = addDays(opened, 6);
    const buyer = ctx.staff.get(spec.buyer)!;
    const isDraft = spec.state === 'draft';
    const cancelled = spec.state === 'cancelled';
    const code = await nextNumber(db, `rfx:${spec.type}`, {
      prefix: RFX_PREFIX[spec.type],
      period: yearOf(published),
      pad: 5,
    });
    const status = spec.state === 'opened' ? 'opened' : spec.state;
    const anyBidder = ctx.sup.get(spec.bidders[0]!.sup)!;
    const [rfx] = await db
      .insert(rfxEvents)
      .values({
        code,
        rfxType: spec.type,
        title: spec.title,
        description: spec.description,
        status,
        currency: spec.currency,
        paymentTerms: anyBidder.paymentTerms,
        deliveryTerms: tr('DAP 당사 지정 창고'),
        sealed: true,
        costBreakdown: spec.costBreakdown ?? 'none',
        currentRound: twoRounds ? 2 : 1,
        ownerId: buyer.id,
        publishedAt: isDraft ? null : at(published, 10),
        awardedAt: spec.state === 'awarded' ? at(awardedOn, 15) : null,
        cancelReason: cancelled ? spec.cancelReason : null,
        createdAt: at(addDays(published, isDraft ? 0 : -3), 9),
        updatedAt: at(
          spec.state === 'awarded'
            ? awardedOn
            : isDraft
              ? published
              : opened > ctx.today
                ? published
                : opened,
        ),
      })
      .returning({ id: rfxEvents.id });
    const rfxId = rfx!.id;

    // Lines, with the incumbent's running price as the reference.
    const lineRows: Array<{ id: string; item: string; qty: number; ref: number; moq: number; lt: number }> =
      [];
    for (const [i, l] of spec.lines.entries()) {
      const inc = incumbent(l.item);
      const ref = priceAt(ctx, l.item, inc.sup, published).price;
      const total = DEMO_SOURCES.filter((s) => s.item === l.item).reduce((a, s) => a + s.monthly, 0);
      const qty = roundQty(total * l.months, inc.moq);
      const item = ctx.item.get(l.item)!;
      const [row] = await db
        .insert(rfxLines)
        .values({
          rfxId,
          lineNo: (i + 1) * 10,
          itemId: item.id,
          qty,
          uom: item.uom,
          needBy: addDays(published, 60),
          targetPrice: roundPrice(ref * l.target, spec.currency),
          note: l.note,
        })
        .returning({ id: rfxLines.id });
      lineRows.push({ id: row!.id, item: l.item, qty, ref, moq: inc.moq, lt: inc.lt });
    }

    // Rounds.
    const closedNow = lastDue < ctx.today;
    if (!isDraft) {
      await db.insert(rfxRounds).values({
        rfxId,
        round: 1,
        dueAt: at(due1, 17),
        startedAt: at(published, 10),
        closedAt: due1 < ctx.today || cancelled ? at(cancelled ? addDays(published, 5) : due1, 17) : null,
        openedAt: !cancelled && due1 < ctx.today ? at(addDays(due1, 1), 9, 30) : null,
        openedBy: !cancelled && due1 < ctx.today ? buyer.id : null,
      });
      if (twoRounds)
        await db.insert(rfxRounds).values({
          rfxId,
          round: 2,
          dueAt: at(due2, 17),
          message: spec.round2Message,
          startedAt: at(addDays(due1, 2), 11),
          closedAt: at(due2, 17),
          openedAt: at(opened, 9, 30),
          openedBy: buyer.id,
        });
    } else {
      await db.insert(rfxRounds).values({ rfxId, round: 1, dueAt: at(addDays(ctx.today, 14), 17) });
    }

    // Invitations and quotes.
    const quoteLineOf = new Map<string, { id: string; price: number; lt: number }>();
    for (const b of spec.bidders) {
      const sup = ctx.sup.get(b.sup);
      if (!sup) continue;
      const quoted = !isDraft && !b.decline && !b.viewedOnly && b.factor !== undefined;
      await db.insert(rfxSuppliers).values({
        rfxId,
        supplierId: sup.id,
        activeRound: twoRounds && b.round2 ? 2 : 1,
        status: isDraft ? 'invited' : b.decline ? 'declined' : quoted ? 'quoted' : 'viewed',
        source: DEMO_SOURCES.some((s) => s.sup === b.sup && spec.lines.some((l) => l.item === s.item))
          ? 'avl'
          : 'manual',
        viewedAt: isDraft ? null : at(addDays(published, rng.int(0, 1)), rng.int(11, 17)),
        declineReason: b.decline,
        createdAt: at(published, 10),
      });
      if (!quoted) continue;
      const rounds = twoRounds && b.round2 ? [1, 2] : [1];
      for (const round of rounds) {
        const improve = round === 2 ? b.round2! : 1;
        const due = round === 1 ? due1 : due2;
        const submitted = at(
          addDays(due, -rng.int(0, Math.min(2, window - 1))),
          rng.int(9, 16),
          rng.int(0, 59),
        );
        const prices = lineRows.map((l) => {
          const f = typeof b.factor === 'number' ? b.factor : (b.factor![l.item] ?? 1);
          return roundPrice(l.ref * f * improve, spec.currency);
        });
        const [quote] = await db
          .insert(rfxQuotes)
          .values({
            rfxId,
            supplierId: sup.id,
            round,
            status: 'submitted',
            revision: rng.chance(0.3) ? 2 : 1,
            currency: spec.currency,
            validUntil: addDays(due, 90),
            paymentTerms: sup.paymentTerms,
            note: b.note,
            totalAmount: roundAmount(
              lineRows.reduce((a, l, i) => a + l.qty * prices[i]!, 0),
              spec.currency,
            ),
            submittedBy: sup.userId,
            submittedAt: submitted > new Date() ? new Date(Date.now() - 3_600_000) : submitted,
          })
          .returning({ id: rfxQuotes.id });
        for (const [i, l] of lineRows.entries()) {
          const lt = b.lt ?? l.lt + (b.sup === incumbent(l.item).sup ? 0 : 7);
          const [ql] = await db
            .insert(rfxQuoteLines)
            .values({
              quoteId: quote!.id,
              rfxLineId: l.id,
              unitPrice: prices[i],
              leadTimeDays: lt,
              moq: l.moq,
              toolingCost: b.tooling && i === 0 ? b.tooling : null,
              remark: b.tooling && i === 0 ? tr('금형·지그 일시불 (1회)') : null,
            })
            .returning({ id: rfxQuoteLines.id });
          if (spec.costBreakdown && spec.costBreakdown !== 'none') {
            const lines = costLines(prices[i]!, spec.currency, (rng.next() - 0.5) * 0.08);
            const totals: Record<string, number> = {};
            for (const c of lines) totals[c.category] = c.amount;
            await db.insert(costBreakdowns).values({
              quoteLineId: ql!.id,
              currency: spec.currency,
              total: prices[i]!,
              totals,
              lines,
              createdAt: submitted,
            });
          }
          if (round === rounds[rounds.length - 1])
            quoteLineOf.set(`${l.item}|${b.sup}`, { id: ql!.id, price: prices[i]!, lt });
        }
      }
    }

    // Q&A.
    if (spec.qa && !isDraft) {
      const sup = ctx.sup.get(spec.qa.sup);
      if (sup) {
        const [q] = await db
          .insert(rfxMessages)
          .values({
            rfxId,
            supplierId: sup.id,
            authorType: 'supplier',
            authorUserId: sup.userId,
            body: spec.qa.q,
            createdAt: at(addDays(published, 2), 14, 20),
          })
          .returning({ id: rfxMessages.id });
        await db.insert(rfxMessages).values({
          rfxId,
          supplierId: sup.id,
          parentId: q!.id,
          authorType: 'buyer',
          authorUserId: buyer.id,
          body: spec.qa.a,
          isPublic: true,
          createdAt: at(addDays(published, 3), 10, 5),
        });
      }
    }

    // Awards and their prices.
    if (spec.state === 'awarded' && spec.winners && closedNow) {
      for (const l of lineRows) {
        const winner = spec.winners[l.item];
        const q = winner ? quoteLineOf.get(`${l.item}|${winner}`) : undefined;
        if (!winner || !q) continue;
        const sup = ctx.sup.get(winner)!;
        const [award] = await db
          .insert(rfxAwards)
          .values({
            rfxId,
            rfxLineId: l.id,
            supplierId: sup.id,
            quoteLineId: q.id,
            qty: l.qty,
            unitPrice: q.price,
            currency: spec.currency,
            leadTimeDays: q.lt,
            status: 'awarded',
            createdAt: at(awardedOn, 15),
          })
          .returning({ id: rfxAwards.id });
        await applyAward(ctx, {
          item: l.item,
          sup: winner,
          day: addDays(awardedOn, 1),
          price: q.price,
          currency: spec.currency,
          lt: q.lt,
          moq: l.moq,
          source: 'rfx',
          rfxId,
          awardId: award!.id,
          buyer: spec.buyer,
          reason: t`${code} 낙찰`,
        });
      }
    }
  }
  await seedAuctions(ctx, y);
}

async function seedAuctions(ctx: DemoContext, y: number) {
  const { db, rng } = ctx;
  const buyer = ctx.staff.get('buyerSemi')!;

  // ---- an awarded reverse auction over the main PCBs
  {
    const day = addDays(ctx.today, -48);
    const starts = at(day, 14);
    const planned = at(day, 14, 30);
    const lines = [
      { item: 'PCB-NB', months: 12 },
      { item: 'PCB-SV', months: 12 },
    ].map((l) => {
      const inc = incumbent(l.item);
      return {
        ...l,
        inc,
        ref: priceAt(ctx, l.item, inc.sup, day).price,
        qty: roundQty(inc.monthly * l.months, inc.moq),
      };
    });
    const baseline = lines.reduce((a, l) => a + l.ref * l.qty, 0);
    const [auction] = await db
      .insert(auctions)
      .values({
        code: await nextNumber(db, 'auction', { prefix: 'AUC', period: yearOf(day), pad: 5 }),
        title: t`${y + 1}년 메인 PCB 연간 물량 역경매`,
        description: tr(
          '노트북 10층 HDI, 서버 16층 PCB 연간 물량. 총액 기준 순위 공개, 마감 3분 전 입찰 시 자동 연장.',
        ),
        status: 'awarded',
        currency: 'KRW',
        visibility: 'rank',
        startsAt: starts,
        endsAt: new Date(planned.getTime() + 2 * 3 * 60_000),
        plannedEndsAt: planned,
        extensionMinutes: 3,
        maxExtensions: 10,
        extensionCount: 2,
        decrementType: 'percent',
        decrementValue: 0.5,
        ceilingTotal: Math.round(baseline * 1.0),
        baselineTotal: Math.round(baseline),
        paymentTerms: 'NET60',
        deliveryTerms: tr('당사 지정 장소 도착도'),
        ownerId: buyer.id,
        publishedAt: at(addDays(day, -7), 10),
        closedAt: new Date(planned.getTime() + 6 * 60_000),
        awardedAt: at(addDays(day, 5), 16),
        createdAt: at(addDays(day, -9), 15),
        updatedAt: at(addDays(day, 5), 16),
      })
      .returning({ id: auctions.id, code: auctions.code });
    const lineIds: string[] = [];
    for (const [i, l] of lines.entries()) {
      const item = ctx.item.get(l.item)!;
      const [row] = await db
        .insert(auctionLines)
        .values({
          auctionId: auction!.id,
          lineNo: (i + 1) * 10,
          itemId: item.id,
          qty: l.qty,
          uom: item.uom,
          targetPrice: roundPrice(l.ref * 0.95, 'KRW'),
        })
        .returning({ id: auctionLines.id });
      lineIds.push(row!.id);
    }
    const bidders = ['daesung', 'penang', 'formosa'].map((k) => ctx.sup.get(k)!);
    for (const s of bidders)
      await db.insert(auctionSuppliers).values({
        auctionId: auction!.id,
        supplierId: s.id,
        acceptedAt: at(addDays(day, -rng.int(1, 4)), 11),
        acceptedBy: s.userId,
        viewedAt: at(addDays(day, -5), 15),
        createdAt: at(addDays(day, -7), 10),
      });
    // Bids fall in turns; the incumbent wins after two extensions.
    const script: Array<[number, number, number]> = [
      [1, 2, 0.995],
      [2, 4, 0.992],
      [0, 6, 0.985],
      [1, 9, 0.978],
      [2, 12, 0.974],
      [0, 15, 0.968],
      [1, 19, 0.962],
      [0, 22, 0.957],
      [2, 25, 0.955],
      [1, 28.5, 0.949],
      [0, 31, 0.944],
      [1, 33.5, 0.941],
      [0, 35, 0.936],
    ];
    let winning: number[] = [];
    for (const [who, minute, factor] of script) {
      const unit = lines.map((l) => roundPrice(l.ref * factor, 'KRW'));
      const total = unit.reduce((a, p, i) => a + p * lines[i]!.qty, 0);
      await db.insert(auctionBids).values({
        auctionId: auction!.id,
        supplierId: bidders[who]!.id,
        userId: bidders[who]!.userId,
        total,
        lines: unit.map((unitPrice, i) => ({ lineId: lineIds[i]!, unitPrice })),
        createdAt: new Date(starts.getTime() + minute * 60_000),
      });
      if (who === 0) winning = unit;
    }
    const awardTotal = winning.reduce((a, p, i) => a + p * lines[i]!.qty, 0);
    await db
      .update(auctions)
      .set({ awardSupplierId: bidders[0]!.id, awardTotal })
      .where(eq(auctions.id, auction!.id));
    for (const [i, l] of lines.entries())
      await applyAward(ctx, {
        item: l.item,
        sup: 'daesung',
        day: addDays(day, 6),
        price: winning[i]!,
        currency: 'KRW',
        lt: l.inc.lt,
        moq: l.inc.moq,
        source: 'auction',
        auctionId: auction!.id,
        buyer: 'buyerSemi',
        reason: t`${auction!.code} 낙찰`,
      });
  }

  // ---- one scheduled for later this week
  {
    const mech = ctx.staff.get('buyerMech')!;
    const starts = at(addDays(ctx.today, 2), 14);
    const lines = [
      { item: 'PKG-NB', months: 12 },
      { item: 'BOX-NB', months: 12 },
      { item: 'PKG-SV', months: 12 },
    ].map((l) => {
      const inc = incumbent(l.item);
      return {
        ...l,
        inc,
        ref: priceAt(ctx, l.item, inc.sup, ctx.today).price,
        qty: roundQty(inc.monthly * l.months, inc.moq),
      };
    });
    const baseline = lines.reduce((a, l) => a + l.ref * l.qty, 0);
    const [auction] = await db
      .insert(auctions)
      .values({
        code: await nextNumber(db, 'auction', { prefix: 'AUC', period: yearOf(ctx.today), pad: 5 }),
        title: t`${y + 1}년 포장재 연간 물량 역경매`,
        description: tr('펄프몰드 완충재·박스 3종 연간 물량. 재생 소재 100%, FSC 인증 조건.'),
        status: 'scheduled',
        currency: 'KRW',
        visibility: 'rank',
        startsAt: starts,
        endsAt: new Date(starts.getTime() + 30 * 60_000),
        plannedEndsAt: new Date(starts.getTime() + 30 * 60_000),
        decrementType: 'percent',
        decrementValue: 0.5,
        ceilingTotal: Math.round(baseline),
        baselineTotal: Math.round(baseline),
        paymentTerms: 'NET30',
        deliveryTerms: tr('당사 지정 장소 도착도'),
        ownerId: mech.id,
        publishedAt: at(addDays(ctx.today, -3), 11),
        createdAt: at(addDays(ctx.today, -5), 16),
      })
      .returning({ id: auctions.id });
    for (const [i, l] of lines.entries()) {
      const item = ctx.item.get(l.item)!;
      await db.insert(auctionLines).values({
        auctionId: auction!.id,
        lineNo: (i + 1) * 10,
        itemId: item.id,
        qty: l.qty,
        uom: item.uom,
        targetPrice: roundPrice(l.ref * 0.96, 'KRW'),
      });
    }
    for (const [k, accepted] of [
      ['greenpack', true],
      ['sejin', true],
      ['daehan', false],
    ] as const) {
      const s = ctx.sup.get(k);
      if (!s) continue;
      await db.insert(auctionSuppliers).values({
        auctionId: auction!.id,
        supplierId: s.id,
        acceptedAt: accepted ? at(addDays(ctx.today, -1), 13) : null,
        acceptedBy: accepted ? s.userId : null,
        viewedAt: at(addDays(ctx.today, -2), 10),
        createdAt: at(addDays(ctx.today, -3), 11),
      });
    }
  }
}
