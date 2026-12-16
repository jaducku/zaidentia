import {
  avlEntries,
  exchangeRates,
  inspectionPlans,
  itemCategories,
  items,
  priceRecords,
  roles,
  shouldCosts,
  supplierCategories,
  supplierContacts,
  supplierDocuments,
  suppliers,
  userRoles,
  users,
} from '@zaidentia/db';
import { ALL_PERMISSIONS, type Permission, SYSTEM_ROLES } from '@zaidentia/shared';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../modules/actor.js';
import { itemPrefix } from '../modules/masterdata/items.service.js';
import { FileStore } from '../platform/files.js';
import { nextNumber } from '../platform/numbering.js';
import {
  BUYER_OF,
  DEMO_BOMS,
  DEMO_CATEGORIES,
  DEMO_ITEMS,
  DEMO_SOURCES,
  DEMO_STAFF,
  DEMO_SUPPLIERS,
  type DemoSupplier,
  LEGACY_SUPPLIERS,
} from './catalog.js';
import {
  addDays,
  at,
  type DemoContext,
  type ItemRef,
  laterOf,
  type PricePoint,
  roundPrice,
  type SupplierRef,
  simplePdf,
} from './util.js';

const permsOf = (role: string) =>
  new Set<Permission>(SYSTEM_ROLES.find((r) => r.code === role)?.permissions ?? []);

const CERT_NAMES: Record<string, string> = {
  iso9001: 'ISO 9001:2015 Quality Management System',
  iso14001: 'ISO 14001:2015 Environmental Management System',
  iatf16949: 'IATF 16949:2016 Quality Management System',
  iso45001: 'ISO 45001:2018 Occupational Health and Safety',
};
const CERT_BODIES = ['SGS', 'TUV Rheinland', 'Bureau Veritas', 'DNV', 'BSI', 'KSA'];

export async function seedCategories(ctx: DemoContext) {
  const { db } = ctx;
  for (const c of DEMO_CATEGORIES) {
    const parentId = c.parent
      ? (
          await db
            .select({ id: itemCategories.id })
            .from(itemCategories)
            .where(eq(itemCategories.code, c.parent))
        )[0]?.id
      : undefined;
    await db
      .insert(itemCategories)
      .values({ code: c.code, name: c.name, parentId, level: c.parent ? 2 : 1 })
      .onConflictDoNothing();
  }
  for (const c of await db.select({ id: itemCategories.id, code: itemCategories.code }).from(itemCategories))
    ctx.cat.set(c.code, c.id);
}

/** Internal demo staff. They are not created at the identity provider, so they cannot sign in. */
export async function seedStaff(ctx: DemoContext) {
  const { db } = ctx;
  const [admin] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(sql`${users.userType} = 'internal' and ${roles.code} = 'system_admin'`)
    .orderBy(users.createdAt)
    .limit(1);
  const domain = admin?.email.split('@')[1] ?? 'srm-demo.example';
  const roleIds = new Map(
    (await db.select({ id: roles.id, code: roles.code }).from(roles)).map((r) => [r.code, r.id]),
  );
  const actorOf = (id: string, name: string, permissions: ReadonlySet<Permission>): Actor => ({
    userId: id,
    name,
    permissions,
    supplierId: null,
    audit: { channel: 'mcp', actorType: 'user', actorUserId: id },
  });
  for (const st of DEMO_STAFF) {
    const email = `${st.local}@${domain}`;
    let [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
    if (!u) {
      [u] = await db
        .insert(users)
        .values({
          email,
          name: st.name,
          userType: 'internal',
          department: st.department,
          createdAt: at(addDays(ctx.start, -200)),
          lastLoginAt: at(addDays(ctx.today, -ctx.rng.int(0, 3)), ctx.rng.int(8, 18)),
        })
        .returning();
      await db
        .insert(userRoles)
        .values({ userId: u!.id, roleId: roleIds.get(st.role)! })
        .onConflictDoNothing();
    }
    ctx.staff.set(st.key, { id: u!.id, name: st.name, actor: actorOf(u!.id, st.name, permsOf(st.role)) });
  }
  if (admin) {
    ctx.staff.set('admin', {
      id: admin.id,
      name: admin.name,
      actor: actorOf(admin.id, admin.name, new Set(ALL_PERMISSIONS)),
    });
  } else {
    ctx.staff.set('admin', ctx.staff.get('buyerEms')!);
  }
}

export async function seedSuppliers(ctx: DemoContext) {
  const { db, rng } = ctx;
  const supplierRole = (
    await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'supplier_user'))
  )[0]!.id;
  const files = new FileStore(ctx.svc.options.files);
  const qa = ctx.staff.get('qa1')!.id;

  const addPeople = async (ref: SupplierRef, contact: DemoSupplier['contact'], withUser: boolean) => {
    const email = `${contact.local}@${ref.domain}`;
    await db.insert(supplierContacts).values({
      supplierId: ref.id,
      name: contact.name,
      title: contact.title,
      email,
      phone: ref.phone,
      isPrimary: true,
    });
    if (!withUser) return;
    const [u] = await db
      .insert(users)
      .values({
        email,
        name: contact.name,
        userType: 'supplier',
        supplierId: ref.id,
        locale: ref.country === 'KR' ? 'ko' : 'en',
        lastLoginAt: at(addDays(ctx.today, -rng.int(0, 9)), rng.int(8, 19)),
      })
      .onConflictDoNothing()
      .returning();
    if (u) {
      await db.insert(userRoles).values({ userId: u.id, roleId: supplierRole }).onConflictDoNothing();
      ref.userId = u.id;
    }
  };

  const addDocs = async (ref: SupplierRef) => {
    const registered = addDays(ctx.start, -rng.int(200, 900));
    const put = async (title: string, lines: string[], name: string) =>
      (await files.put(db, { data: simplePdf([title, ...lines]), name, uploadedBy: ref.userId })).id;
    const base = {
      supplierId: ref.id,
      status: 'verified' as const,
      reviewedBy: qa,
      uploadedBy: ref.userId,
    };
    await db.insert(supplierDocuments).values({
      ...base,
      docType: 'business_license',
      title: ref.country === 'KR' ? '사업자등록증' : 'Certificate of Incorporation',
      certNo: ref.bizRegNo,
      issuedOn: registered,
      fileId: await put(
        'Certificate of Incorporation',
        [ref.name, `Registration No. ${ref.bizRegNo}`],
        'registration.pdf',
      ),
      reviewedAt: at(addDays(registered, 5)),
      createdAt: at(registered),
    });
    for (const [i, cert] of ref.certs.entries()) {
      // Most certificates run for years; a few are about to lapse, and one already has.
      let expiresOn = addDays(ctx.today, rng.int(150, 900));
      if (ref.key === 'bright' && cert === 'iso9001') expiresOn = addDays(ctx.today, -18);
      if (ref.key === 'everwin' && cert === 'iso14001') expiresOn = addDays(ctx.today, 24);
      if (ref.key === 'hefei' && cert === 'iso9001') expiresOn = addDays(ctx.today, 52);
      if (ref.key === 'lumens' && cert === 'iso14001') expiresOn = addDays(ctx.today, 6);
      const issuedOn = addDays(expiresOn, -1095);
      const issuer = CERT_BODIES[(ref.name.length + i) % CERT_BODIES.length]!;
      const certNo = `${cert.toUpperCase().replace('ISO', 'Q').replace('IATF', 'T')}-${ref.country}-${String(
        100000 + ((ref.name.length * 7919 + i * 104729) % 899999),
      )}`;
      await db.insert(supplierDocuments).values({
        ...base,
        docType: cert,
        title: CERT_NAMES[cert],
        certNo,
        issuer,
        issuedOn,
        expiresOn,
        fileId: await put(
          CERT_NAMES[cert]!,
          [ref.name, `Certificate No. ${certNo}`, `Issued by ${issuer}`, `Valid ${issuedOn} to ${expiresOn}`],
          `${cert}.pdf`,
        ),
        reviewedAt: at(addDays(laterOf(issuedOn, ctx.start), 3)),
        createdAt: at(laterOf(issuedOn, addDays(ctx.start, -400))),
      });
    }
  };

  for (const s of DEMO_SUPPLIERS) {
    const email = `${s.contact.local}@${s.domain}`;
    const onboardedDaysAgo = s.status === 'approved' ? rng.int(500, 2200) : rng.int(5, 40);
    const [row] = await db
      .insert(suppliers)
      .values({
        code: await nextNumber(db, 'supplier', { prefix: 'SUP' }),
        name: s.name,
        bizRegNo: s.bizRegNo,
        ceoName: s.ceo,
        country: s.country,
        address: s.address,
        phone: s.phone,
        email,
        website: `https://www.${s.domain}`,
        currency: s.currency,
        status: s.status,
        memo: s.memo,
        createdAt: at(addDays(ctx.today, -onboardedDaysAgo)),
      })
      .returning({ id: suppliers.id, code: suppliers.code });
    const ref: SupplierRef = { ...s, id: row!.id, code: row!.code, userId: null, legacy: false };
    for (const c of s.cats)
      await db
        .insert(supplierCategories)
        .values({ supplierId: ref.id, categoryId: ctx.cat.get(c)! })
        .onConflictDoNothing();
    await addPeople(ref, s.contact, s.status === 'approved' || s.status === 'pending');
    if (s.status === 'approved') await addDocs(ref);
    ctx.sup.set(s.key, ref);
  }

  for (const [key, l] of Object.entries(LEGACY_SUPPLIERS)) {
    const [row] = await db.select().from(suppliers).where(eq(suppliers.name, l.name));
    if (!row) continue;
    await db
      .update(suppliers)
      .set({
        address: row.address ?? l.address,
        phone: row.phone ?? l.phone,
        email: row.email ?? `${l.contact.local}@${l.domain}`,
        website: row.website ?? `https://www.${l.domain}`,
        memo: row.memo ?? l.memo,
      })
      .where(eq(suppliers.id, row.id));
    const ref: SupplierRef = {
      key,
      name: row.name,
      bizRegNo: row.bizRegNo,
      ceo: row.ceoName ?? '',
      country: row.country,
      address: l.address,
      phone: l.phone,
      domain: l.domain,
      currency: 'KRW',
      status: row.status,
      cats: [],
      contact: l.contact,
      otd: l.otd,
      lotReject: l.lotReject,
      certs: l.certs,
      fin: l.fin,
      revenue: l.revenue,
      esg: l.esg,
      rating: l.rating,
      paymentTerms: 'NET60',
      deliveryTerms: '당사 지정 장소 도착도',
      id: row.id,
      code: row.code,
      userId: null,
      legacy: true,
    };
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.supplierId, row.id))
      .limit(1);
    if (existingUser) ref.userId = existingUser.id;
    else await addPeople(ref, l.contact, true);
    const [anyDoc] = await db
      .select({ id: supplierDocuments.id })
      .from(supplierDocuments)
      .where(eq(supplierDocuments.supplierId, row.id))
      .limit(1);
    if (!anyDoc && row.status === 'approved') await addDocs(ref);
    ctx.sup.set(key, ref);
  }
}

export async function seedItems(ctx: DemoContext) {
  const { db } = ctx;
  for (const i of DEMO_ITEMS) {
    if (i.existing) {
      const [row] = await db
        .select({ id: items.id, code: items.code })
        .from(items)
        .where(eq(items.name, i.existing));
      if (row) {
        ctx.item.set(i.key, { ...i, ...row });
        continue;
      }
    }
    const [row] = await db
      .insert(items)
      .values({
        code: await nextNumber(db, `item:${i.type}`, { prefix: itemPrefix(i.type), pad: 7 }),
        name: i.name,
        spec: i.spec,
        itemType: i.type,
        categoryId: ctx.cat.get(i.cat),
        uom: i.uom,
        drawingNo: i.drawingNo,
        makerName: i.maker,
        makerPartNo: i.mpn,
        createdAt: at(addDays(ctx.start, -120)),
      })
      .returning({ id: items.id, code: items.code });
    ctx.item.set(i.key, { ...i, ...row! } as ItemRef);
  }
}

export async function seedBoms(ctx: DemoContext) {
  const actor: Actor = { ...ctx.staff.get('eng')!.actor, permissions: new Set(ALL_PERMISSIONS) };
  const released = new Map<string, string>();
  for (const b of DEMO_BOMS) {
    const bom = await ctx.svc.bom.create(
      {
        itemId: ctx.item.get(b.item)!.id,
        bomType: 'manufacturing',
        revision: b.revision,
        baseQty: 1,
        description: b.description,
        lines: b.lines.map((l) => ({
          itemId: ctx.item.get(l.item)!.id,
          qty: l.qty,
          scrapPct: l.scrap ?? 0,
          procurement: l.procurement ?? 'buy',
          position: l.position,
          remark: l.remark,
        })),
      },
      actor,
    );
    await ctx.svc.bom.release(bom.header.id, '양산 승인 (MP)', actor);
    released.set(b.item, bom.header.id);
  }
  // An open engineering change: the OLED option and a second keyboard layout.
  const lcm = await ctx.svc.bom.revise(
    {
      fromBomId: released.get('NB14-LCM')!,
      revision: 'B',
      ecoNo: `ECO-${ctx.today.slice(0, 4)}-0142`,
      changeReason: '2.8K OLED 패널 옵션 추가 및 eDP 케이블 손실률 조정',
    },
    actor,
  );
  await ctx.svc.bom.editLines(
    {
      bomId: lcm.header.id,
      edits: [
        { op: 'remove', lineNo: 20 },
        {
          op: 'add',
          line: {
            lineNo: 20,
            itemId: ctx.item.get('PNL14O')!.id,
            qty: 1,
            scrapPct: 1.2,
            procurement: 'buy',
            remark: 'OLED 옵션 (단독 공급원)',
          },
        },
        { op: 'update', lineNo: 60, scrapPct: 1 },
      ],
    },
    actor,
  );
}

export async function seedAvl(ctx: DemoContext) {
  const { db } = ctx;
  const mgr = ctx.staff.get('mgr')!.id;
  const rows: Array<typeof avlEntries.$inferInsert> = [];
  const byItem = new Map<string, typeof DEMO_SOURCES>();
  for (const s of DEMO_SOURCES) byItem.set(s.item, [...(byItem.get(s.item) ?? []), s]);
  for (const [itemKey, sources] of byItem) {
    const item = ctx.item.get(itemKey)!;
    const ranked = [...sources].sort((a, b) => b.share - a.share);
    for (const [i, s] of ranked.entries()) {
      const sup = ctx.sup.get(s.sup);
      if (!sup) continue;
      const conditional = s.sup === 'bright' || s.sup === 'saigon';
      rows.push({
        supplierId: sup.id,
        itemId: item.id,
        status: conditional ? 'conditional' : 'approved',
        priority: i + 1,
        sharePct: s.share,
        leadTimeDays: s.lt,
        moq: s.moq,
        supplierPartNo: item.mpn ?? null,
        validFrom: ctx.start,
        statusReason: conditional
          ? s.sup === 'bright'
            ? '품질 불량 다발로 조건부 승인: 시정조치 완료 시까지 물량 30% 이내, 전수 출하검사 성적서 첨부'
            : '베트남 이관 초기 품질 안정화 기간: PPAP 재승인 전까지 조건부'
          : '양산 승인',
        approvedAt: at(addDays(ctx.start, -30)),
        approvedBy: mgr,
        createdAt: at(addDays(ctx.start, -45)),
      });
    }
  }
  // Second sources under qualification.
  const candidate = (sup: string, item: string, note: string, lt: number) => {
    const s = ctx.sup.get(sup);
    if (!s) return;
    rows.push({
      supplierId: s.id,
      itemId: ctx.item.get(item)!.id,
      status: 'candidate',
      priority: 2,
      leadTimeDays: lt,
      note,
      createdAt: at(addDays(ctx.today, -20)),
    });
  };
  candidate('hanoi', 'HINGE14', '힌지 2원화 후보 — 협력사 등록 심사 및 PPAP 진행 예정', 35);
  candidate('hanoi', 'HINGE16', '힌지 2원화 후보 — 협력사 등록 심사 및 PPAP 진행 예정', 35);
  candidate('bengaluru', 'SVC-PBA', '인도 생산 거점 후보 — 등록 심사 중', 28);
  candidate('sejin', 'BEZEL14', 'LCD 베젤 국내 2원화 후보 — PPAP 요청', 21);
  candidate('taihu', 'HINGE14', '견적 참여 (RFQ) — 승인 이력 없음', 35);
  for (const r of rows) await db.insert(avlEntries).values(r).onConflictDoNothing();
}

/** Monthly won rates of the currencies the demo trades in. */
export async function seedFxRates(ctx: DemoContext) {
  const { db, rng } = ctx;
  const buyer = ctx.staff.get('buyerSemi')!.id;
  const series: Array<[string, number, number]> = [
    ['USD', 1452, 9],
    ['JPY', 9.42, 0.09],
    ['EUR', 1518, 10],
    ['CNY', 199.4, 1.2],
  ];
  for (const [currency, base, step] of series) {
    let rate = base;
    for (let day = ctx.start; day <= ctx.today; day = nextMonth(day)) {
      rate = Math.max(base * 0.93, Math.min(base * 1.04, rate + (rng.next() - 0.56) * step * 2));
      await db
        .insert(exchangeRates)
        .values({
          currency,
          validFrom: day,
          rate:
            currency === 'JPY' || currency === 'CNY'
              ? Math.round(rate * 100) / 100
              : Math.round(rate * 10) / 10,
          source: '서울외국환중개 월초 매매기준율',
          createdBy: buyer,
          createdAt: at(day, 9),
        })
        .onConflictDoNothing();
    }
  }
}

export function nextMonth(day: string): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

/**
 * The price master before any sourcing event: the opening price of each source and its periodic
 * revisions (memory follows the market quarterly, everything else is renegotiated once a year).
 */
export async function seedPrices(ctx: DemoContext) {
  const { db } = ctx;
  for (const s of DEMO_SOURCES) {
    const sup = ctx.sup.get(s.sup);
    const item = ctx.item.get(s.item);
    if (!sup || !item) continue;
    const quarterly = item.cat === 'CP-MEM' && s.sup !== 'pacific';
    const steps: Array<{ from: string; price: number; reason: string }> = [
      { from: ctx.start, price: s.price, reason: '기준 단가 (연간 단가 계약)' },
    ];
    const drift = s.drift ?? 0;
    if (quarterly) {
      let price = s.price;
      let day = ctx.start;
      for (let q = 1; q < 8; q++) {
        day = nextMonth(nextMonth(nextMonth(day)));
        if (day > ctx.today) break;
        price = price * (1 + drift / 4);
        steps.push({ from: day, price, reason: '분기 단가 연동 (D램/낸드 고정거래가 반영)' });
      }
    } else if (drift !== 0) {
      const second = `${Number(ctx.start.slice(0, 4)) + 1}-01-01`;
      if (second <= ctx.today)
        steps.push({
          from: second,
          price: s.price * (1 + drift),
          reason: drift < 0 ? '연간 단가 협상 (원가절감 반영)' : '연간 단가 협상 (원자재·환율 인상분 반영)',
        });
    }
    const points: PricePoint[] = [];
    for (const [i, st] of steps.entries()) {
      const next = steps[i + 1];
      const [row] = await db
        .insert(priceRecords)
        .values({
          itemId: item.id,
          supplierId: sup.id,
          currency: sup.currency,
          unitPrice: roundPrice(st.price, sup.currency),
          uom: item.uom,
          minQty: 0,
          validFrom: st.from,
          validTo: next ? addDays(next.from, -1) : null,
          leadTimeDays: s.lt,
          moq: s.moq,
          paymentTerms: sup.paymentTerms,
          deliveryTerms: sup.deliveryTerms,
          status: next ? 'superseded' : 'active',
          source: 'manual',
          reason: st.reason,
          createdBy: ctx.staff.get(BUYER_OF[s.sup] ?? 'buyerMech')!.id,
          createdAt: at(addDays(st.from, -6), 14),
        })
        .returning({ id: priceRecords.id });
      points.push({
        from: st.from,
        price: roundPrice(st.price, sup.currency),
        recordId: row!.id,
        awardId: null,
      });
    }
    ctx.prices.set(`${s.item}|${s.sup}`, points);
  }
}

/** Should-cost models of a few parts, to judge quotes against. */
export async function seedShouldCosts(ctx: DemoContext) {
  const { db } = ctx;
  const eng = ctx.staff.get('eng')!.id;
  const models: Array<{
    item: string;
    currency: string;
    basis: string;
    lines: Array<[string, string, number, string?]>;
  }> = [
    {
      item: 'ADP65',
      currency: 'USD',
      basis: '티어다운 분석 + GaN FET·트랜스 시세 기준',
      lines: [
        ['material', 'GaN FET + 컨트롤러 IC', 2.35],
        ['material', '트랜스·인덕터·커패시터', 2.1],
        ['material', 'PCB + 케이스 + AC 핀', 1.45],
        ['process', 'SMT·조립·에이징', 1.2],
        ['overhead', '제조 간접비', 0.55],
        ['logistics', '포장·물류', 0.3],
        ['profit', '이윤 (8%)', 0.65],
      ],
    },
    {
      item: 'CCOV14',
      currency: 'USD',
      basis: 'Mg-Al 잉곳 LME 시세 + 다이캐스팅 사이클타임 38초 기준',
      lines: [
        ['material', 'AZ91D 잉곳 (0.21kg, 수율 72%)', 3.9],
        ['process', '다이캐스팅 (650t)', 3.4],
        ['process', 'CNC 2차 가공', 2.6],
        ['process', '화성피막·도장', 2.9],
        ['overhead', '금형 상각·간접비', 1.3],
        ['logistics', '포장·물류', 0.4],
        ['profit', '이윤 (7%)', 1.0],
      ],
    },
    {
      item: 'THM14',
      currency: 'USD',
      basis: '구리 시세 + 히트파이프 2본·팬 1개 구성',
      lines: [
        ['material', '히트파이프 Ø6 x2', 2.8],
        ['material', '구리 베이스·핀', 2.2],
        ['material', '팬 (FDB)', 3.1],
        ['process', '솔더링·조립·성능 검사', 1.6],
        ['overhead', '제조 간접비', 0.7],
        ['profit', '이윤 (8%)', 0.85],
      ],
    },
    {
      item: 'CHS2U',
      currency: 'USD',
      basis: 'SGCC 1.0t 판재 + 터렛펀칭·절곡 공수 기준',
      lines: [
        ['material', 'SGCC 1.0t (14.2kg, 수율 78%)', 27.5],
        ['process', '터렛 펀칭·레이저', 14.0],
        ['process', '절곡·리벳·스폿 용접', 19.5],
        ['process', '세척·검사', 4.0],
        ['overhead', '제조 간접비', 8.5],
        ['logistics', '포장·물류', 3.5],
        ['profit', '이윤 (7%)', 5.5],
      ],
    },
    {
      item: 'SVC-SV',
      currency: 'USD',
      basis: '표준 공수 3.4h + 번인 24h 설비 상각',
      lines: [
        ['process', '시스템 조립 (1.6h)', 44],
        ['process', '펌웨어·구성 검증 (0.8h)', 22],
        ['process', '번인 24h (전력·설비)', 31],
        ['process', '최종 검사·포장 (1.0h)', 24],
        ['overhead', '간접비', 9],
        ['profit', '이윤 (6%)', 8],
      ],
    },
  ];
  for (const m of models) {
    const lines = m.lines.map(([category, name, amount]) => ({
      category: category as 'material',
      name,
      amount,
    }));
    const totals: Record<string, number> = {};
    for (const l of lines)
      totals[l.category] = Math.round(((totals[l.category] ?? 0) + l.amount) * 100) / 100;
    await db.insert(shouldCosts).values({
      itemId: ctx.item.get(m.item)!.id,
      currency: m.currency,
      total: Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100,
      totals,
      lines,
      basis: m.basis,
      createdBy: eng,
      createdAt: at(addDays(ctx.today, -ctx.rng.int(60, 200))),
    });
  }
}

type Characteristic = (typeof inspectionPlans.$inferInsert)['characteristics'] extends infer T
  ? T extends Array<infer C>
    ? C
    : never
  : never;

const CHARACTERISTICS: Record<string, Characteristic[]> = {
  'CP-MCH': [
    { key: 'A1', name: '외관 (스크래치·찍힘·이색)', kind: 'attribute', method: '한도견본 대조, 600lx' },
    {
      key: 'D1',
      name: '주요 치수 (전장)',
      kind: 'measure',
      nominal: 312.6,
      lsl: 312.45,
      usl: 312.75,
      unit: 'mm',
      method: '3차원 측정기',
    },
    {
      key: 'D2',
      name: '평탄도',
      kind: 'measure',
      nominal: 0.15,
      lsl: 0,
      usl: 0.3,
      unit: 'mm',
      method: '정반 + 틈새 게이지',
    },
    {
      key: 'C1',
      name: '색차 ΔE',
      kind: 'measure',
      nominal: 0.5,
      lsl: 0,
      usl: 1.0,
      unit: 'ΔE',
      method: '분광 색차계',
    },
  ],
  'CP-INJ': [
    { key: 'A1', name: '외관 (웰드라인·수축·이색)', kind: 'attribute', method: '한도견본 대조' },
    {
      key: 'D1',
      name: '주요 치수 (전장)',
      kind: 'measure',
      nominal: 314.2,
      lsl: 314.0,
      usl: 314.4,
      unit: 'mm',
      method: '버니어·지그',
    },
    { key: 'F1', name: '후크 체결력', kind: 'attribute', critical: true, method: '조립 지그' },
  ],
  'CP-PWR': [
    { key: 'S1', name: '절연 내압 (3kVac, 1분)', kind: 'attribute', critical: true, method: 'Hi-pot 테스터' },
    {
      key: 'V1',
      name: '출력 전압 (무부하)',
      kind: 'measure',
      nominal: 20.0,
      lsl: 19.5,
      usl: 20.5,
      unit: 'V',
      method: '전자 부하기',
    },
    {
      key: 'R1',
      name: '출력 리플 (전부하)',
      kind: 'measure',
      nominal: 80,
      lsl: 0,
      usl: 150,
      unit: 'mVpp',
      method: '오실로스코프 20MHz',
    },
    { key: 'A1', name: '외관·라벨', kind: 'attribute', method: '육안' },
  ],
  'CP-DSP': [
    {
      key: 'P1',
      name: '휘점·암점',
      kind: 'attribute',
      critical: true,
      method: '점등 검사 (화이트/블랙/RGB)',
    },
    {
      key: 'L1',
      name: '중심 휘도',
      kind: 'measure',
      nominal: 320,
      lsl: 285,
      usl: 400,
      unit: 'nit',
      method: '휘도계',
    },
    { key: 'U1', name: '빛샘 (블랙 화면)', kind: 'attribute', method: '암실 한도견본 대조' },
  ],
  'CP-THM': [
    {
      key: 'T1',
      name: '열저항',
      kind: 'measure',
      nominal: 0.42,
      lsl: 0,
      usl: 0.48,
      unit: '°C/W',
      method: '더미 히터 지그',
    },
    {
      key: 'N1',
      name: '팬 소음 (최대 RPM)',
      kind: 'measure',
      nominal: 36,
      lsl: 0,
      usl: 39,
      unit: 'dBA',
      method: '무향 박스',
    },
    { key: 'A1', name: '외관 (핀 휨·납땜)', kind: 'attribute', method: '육안' },
  ],
  'CP-INP': [
    { key: 'F1', name: '기능 (전 키·백라이트 점등)', kind: 'attribute', critical: true, method: '기능 지그' },
    {
      key: 'K1',
      name: '키 작동력',
      kind: 'measure',
      nominal: 60,
      lsl: 50,
      usl: 70,
      unit: 'gf',
      method: '하중 측정기',
    },
    { key: 'A1', name: '외관 (인쇄·이색)', kind: 'attribute', method: '육안' },
  ],
  'CP-PCB': [
    {
      key: 'Z1',
      name: '차동 임피던스',
      kind: 'measure',
      nominal: 85,
      lsl: 76.5,
      usl: 93.5,
      unit: 'Ω',
      method: 'TDR 쿠폰',
    },
    {
      key: 'W1',
      name: '휨·뒤틀림',
      kind: 'measure',
      nominal: 0.4,
      lsl: 0,
      usl: 0.75,
      unit: '%',
      method: '정반 측정',
    },
    { key: 'A1', name: '외관 (솔더마스크·실크·도금)', kind: 'attribute', method: 'AOI 성적서 + 육안' },
  ],
  PKG: [
    { key: 'A1', name: '외관·인쇄', kind: 'attribute', method: '육안' },
    {
      key: 'D1',
      name: '내치수 (장변)',
      kind: 'measure',
      nominal: 365,
      lsl: 363,
      usl: 367,
      unit: 'mm',
      method: '줄자·지그',
    },
  ],
};

export async function seedInspectionPlans(ctx: DemoContext) {
  const { db } = ctx;
  const qa = ctx.staff.get('qa1')!.id;
  for (const item of ctx.item.values()) {
    if (item.type !== 'component') continue;
    const characteristics = CHARACTERISTICS[item.cat];
    if (!characteristics) continue;
    await db
      .insert(inspectionPlans)
      .values({
        itemId: item.id,
        mode: 'aql',
        aql: item.cat === 'PKG' ? 1.5 : item.cat === 'CP-DSP' || item.cat === 'CP-PWR' ? 0.4 : 0.65,
        characteristics,
        note: 'KS Q ISO 2859-1 보통 검사 수준 II',
        updatedBy: qa,
        createdAt: at(addDays(ctx.start, -60)),
      })
      .onConflictDoNothing();
  }
  // Dock-to-stock for a supplier with a clean record.
  for (const key of ['HS2U', 'FAN60']) {
    await db
      .insert(inspectionPlans)
      .values({
        itemId: ctx.item.get(key)!.id,
        supplierId: ctx.sup.get('thermal')!.id,
        mode: 'fixed',
        sampleSize: 8,
        acceptNo: 0,
        characteristics: CHARACTERISTICS['CP-THM']!,
        note: '축소 검사: 최근 12개월 로트 합격률 99% 이상',
        updatedBy: qa,
        createdAt: at(addDays(ctx.today, -120)),
      })
      .onConflictDoNothing();
  }
}
