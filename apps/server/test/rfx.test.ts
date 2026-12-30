import { outboundMessages, rfxAwards, roles, suppliers, userRoles } from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import { rfxTools } from '../src/mcp/tools/rfx.js';
import type { Actor } from '../src/modules/actor.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

describeDb('RFx and approvals', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let manager: Actor;
  let executive: Actor;
  const run = Date.now() % 1e6;
  const item: Record<string, { id: string; code: string }> = {};
  const sup: Record<string, { id: string; name: string }> = {};
  const portal: Record<string, Actor> = {};

  async function withRole(actor: Actor, code: string) {
    const [role] = await db.select().from(roles).where(eq(roles.code, code));
    await db.insert(userRoles).values({ userId: actor.userId!, roleId: role!.id });
    return actor;
  }

  async function supplier(key: string, status: 'approved' | 'pending', seed: number) {
    const s = await svc.suppliers.create(
      {
        name: `${key}-${run}`,
        bizRegNo: bizRegNo(run * 10 + seed + 500),
        contacts: [],
        categoryIds: [],
      } as never,
      buyer,
    );
    await db.update(suppliers).set({ status }).where(eq(suppliers.id, s.id));
    sup[key] = { id: s.id, name: s.name };
    portal[key] = await makeActor(db, {
      supplierId: s.id,
      permissions: ['portal:access'],
      channel: 'portal',
    });
  }

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db);
    manager = await withRole(
      await makeActor(db, { permissions: ['rfx:read', 'approval:act'] }),
      'purchasing_manager',
    );
    executive = await withRole(
      await makeActor(db, { permissions: ['rfx:read', 'approval:act'] }),
      'executive',
    );
    for (const key of ['BRK', 'GSK']) {
      const it = await svc.items.create(
        { name: `${key}-${run}`, itemType: 'component', uom: 'EA', attributes: {} } as never,
        buyer,
      );
      item[key] = { id: it.id, code: it.code };
    }
    await supplier('S1', 'approved', 1);
    await supplier('S2', 'approved', 2);
    await supplier('S3', 'approved', 3);
    await supplier('S4', 'pending', 4);
    for (const key of ['S1', 'S2']) {
      const e = await svc.avl.upsert({ supplierId: sup[key]!.id, itemId: item.BRK!.id } as never, buyer);
      await svc.avl.changeStatus(e.id, 'approved', '심사 통과', buyer);
    }
  });

  it('runs a sealed RFQ through Q&A, rounds, split award and approval', async () => {
    await expect(
      svc.rfx.create(
        {
          rfxType: 'rfq',
          title: '브래킷 견적',
          dueAt: inHours(-1),
          currency: 'KRW',
          lines: [{ itemId: item.BRK!.id, qty: 100 }],
          supplierIds: [],
          supplierCodes: [],
          inviteAvl: true,
        } as never,
        buyer,
      ),
    ).rejects.toThrow(/지금 이후/);
    await expect(
      svc.rfx.create(
        {
          rfxType: 'rfq',
          title: '브래킷 견적',
          dueAt: inHours(24),
          currency: 'KRW',
          lines: [{ itemId: item.BRK!.id, qty: 100 }],
          supplierIds: [sup.S4!.id],
          supplierCodes: [],
          inviteAvl: false,
        } as never,
        buyer,
      ),
    ).rejects.toThrow(/승인된/);

    const draft = await svc.rfx.create(
      {
        rfxType: 'rfq',
        title: '브래킷·가스켓 견적',
        dueAt: inHours(24),
        currency: 'KRW',
        lines: [
          { itemId: item.BRK!.id, qty: 100, targetPrice: 1000, note: 'SPCC t2.0' },
          { itemCode: item.GSK!.code, qty: 500 },
        ],
        supplierIds: [sup.S3!.id],
        supplierCodes: [],
        inviteAvl: true,
      } as never,
      buyer,
    );
    expect(draft.code).toMatch(/^RFQ-/);
    expect(draft.sealed).toBe(true);
    expect(draft.suppliers.map((s) => s.supplier.id).sort()).toEqual(
      [sup.S1!.id, sup.S2!.id, sup.S3!.id].sort(),
    );
    expect(draft.suppliers.find((s) => s.supplier.id === sup.S1!.id)?.source).toBe('avl');
    const [brk, gsk] = draft.lines;

    // Drafts are invisible to suppliers.
    await expect(svc.rfx.portalGet(draft.id, portal.S1!)).rejects.toThrow();
    const rfx = await svc.rfx.publish(draft.id, buyer);
    expect(rfx.status).toBe('published');
    const invites = await db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedId, rfx.id)));
    expect(invites.length).toBeGreaterThanOrEqual(3);
    await expect(svc.rfx.update({ rfxId: rfx.id, title: '변경' } as never, buyer)).rejects.toThrow(/작성중/);

    // Portal: not invited → not found; invited → sees the lines but never the target price.
    await expect(svc.rfx.portalGet(rfx.id, portal.S4!)).rejects.toThrow(/찾을 수 없|없습니다/);
    const seen = await svc.rfx.portalGet(rfx.id, portal.S1!);
    expect(seen.myStatus).toBe('viewed');
    expect(JSON.stringify(seen)).not.toContain('targetPrice');
    expect((await svc.rfx.portalList(portal.S1!)).find((r) => r.id === rfx.id)?.canQuote).toBe(true);

    // Q&A: a public answer reaches everyone without naming who asked.
    await svc.rfx.portalAsk(rfx.id, '도금 사양이 있나요?', portal.S1!);
    const withQ = await svc.rfx.detail(rfx.id, buyer);
    expect(withQ.unansweredQuestions).toBe(1);
    // rfx_answer takes the question's id, and some hosts hand the model nothing but the text.
    const shown = await rfxTools
      .find((tool) => tool.name === 'rfx_get')!
      .handler({ rfxId: rfx.id } as never, { services: svc, actor: buyer } as never);
    expect(shown.text).toContain(`questionId=${withQ.messages[0]!.id}`);
    await svc.rfx.answer(
      { rfxId: rfx.id, questionId: withQ.messages[0]!.id, body: '아연 도금입니다.', public: true },
      buyer,
    );
    const s2view = await svc.rfx.portalGet(rfx.id, portal.S2!);
    expect(s2view.messages.map((m) => m.from)).toEqual(['other', 'buyer']);
    expect(JSON.stringify(s2view.messages)).not.toContain(sup.S1!.name);

    // Quotes: resubmission bumps the revision; prices stay sealed.
    const quote = (unitPrice: number, extra: Record<string, unknown> = {}) => ({
      lines: [
        { lineId: brk!.id, noBid: false, unitPrice, leadTimeDays: 14, ...extra },
        { lineId: gsk!.id, noBid: false, unitPrice: 50, leadTimeDays: 7 },
      ],
    });
    await expect(
      svc.rfx.portalSubmitQuote(
        rfx.id,
        { lines: [{ lineId: brk!.id, noBid: false, unitPrice: 1 }] } as never,
        portal.S1!,
      ),
    ).rejects.toThrow(/모든 라인/);
    await svc.rfx.portalSubmitQuote(rfx.id, quote(1200) as never, portal.S1!);
    const again = await svc.rfx.portalSubmitQuote(rfx.id, quote(1100) as never, portal.S1!);
    expect(again.myQuotes[0]).toMatchObject({ revision: 2, totalAmount: 1100 * 100 + 50 * 500 });
    await svc.rfx.portalSubmitQuote(
      rfx.id,
      {
        lines: [
          { lineId: brk!.id, noBid: false, unitPrice: 900, leadTimeDays: 30, moq: 200, toolingCost: 5000 },
          { lineId: gsk!.id, noBid: true },
        ],
      } as never,
      portal.S2!,
    );
    const sealed = await svc.rfx.detail(rfx.id, buyer);
    expect(sealed.sealedNow).toBe(true);
    expect(sealed.suppliers.every((s) => s.quote === null || s.quote.totalAmount === null)).toBe(true);
    await expect(svc.rfx.compare(rfx.id, buyer)).rejects.toThrow(/개찰 전/);
    await expect(svc.rfx.open(rfx.id, buyer)).rejects.toThrow(/마감 전/);

    // Everyone answered → early opening is allowed.
    await svc.rfx.portalDecline(rfx.id, '생산 능력 부족', portal.S3!);
    await expect(svc.rfx.open(rfx.id, { ...buyer, permissions: new Set(['rfx:read']) })).rejects.toThrow();
    const opened = await svc.rfx.open(rfx.id, buyer);
    expect(opened.status).toBe('opened');
    await expect(svc.rfx.portalSubmitQuote(rfx.id, quote(1000) as never, portal.S1!)).rejects.toThrow();

    const cmp = await svc.rfx.compare(rfx.id, buyer);
    const brkLine = cmp.lines.find((l) => l.lineId === brk!.id)!;
    const cell = (s: string) => brkLine.cells.find((c) => c.supplierId === sup[s]!.id)!;
    // S2: 900 × max(100, MOQ 200) + 5000 = 185,000 vs S1: 1100 × 100 = 110,000
    expect(cell('S2').tco).toBe(185_000);
    expect(cell('S1')).toMatchObject({ tco: 110_000, rank: 1, vsTargetPct: 10 });
    expect(cmp.recommendation.singleSupplier?.supplierId).toBe(sup.S1!.id);

    // Round 2 with S1 and S2 only.
    await expect(
      svc.rfx.newRound(
        { rfxId: rfx.id, supplierIds: [sup.S3!.id], dueAt: inHours(48), message: '재견적 부탁드립니다' },
        buyer,
      ),
    ).rejects.toThrow(/불참/);
    const r2 = await svc.rfx.newRound(
      {
        rfxId: rfx.id,
        supplierIds: [sup.S1!.id, sup.S2!.id],
        dueAt: inHours(48),
        message: 'MOQ 없이 재견적 부탁드립니다',
      },
      buyer,
    );
    expect(r2).toMatchObject({ status: 'published', currentRound: 2 });
    expect((await svc.rfx.portalGet(rfx.id, portal.S3!)).canQuote).toBe(false);
    await svc.rfx.portalSubmitQuote(rfx.id, quote(1000) as never, portal.S1!);
    await svc.rfx.portalSubmitQuote(rfx.id, quote(950) as never, portal.S2!);
    expect((await svc.rfx.closeDue(new Date(Date.now() + 49 * 3600_000))).closed).toBeGreaterThanOrEqual(1);
    expect((await svc.rfx.detail(rfx.id, buyer)).status).toBe('closed');
    await svc.rfx.open(rfx.id, buyer);
    const cmp2 = await svc.rfx.compare(rfx.id, buyer);
    const l2 = cmp2.lines.find((l) => l.lineId === brk!.id)!;
    expect(l2.cells.find((c) => c.supplierId === sup.S1!.id)).toMatchObject({
      round: 2,
      unitPrice: 1000,
      prevRoundPrice: 1100,
    });

    // Split award: BRK 60/40, GSK to S1. Over-allocation is refused.
    await expect(
      svc.rfx.proposeAward(
        {
          rfxId: rfx.id,
          awards: [
            { lineId: brk!.id, supplierId: sup.S1!.id, qty: 80 },
            { lineId: brk!.id, supplierId: sup.S2!.id, qty: 40 },
          ],
          reason: '분할',
        },
        buyer,
      ),
    ).rejects.toThrow(/넘습니다/);
    const awards = [
      { lineId: brk!.id, supplierId: sup.S1!.id, qty: 60 },
      { lineId: brk!.id, supplierId: sup.S2!.id, qty: 40 },
      { lineId: gsk!.id, supplierId: sup.S1!.id },
    ];
    const proposed = await svc.rfx.proposeAward(
      { rfxId: rfx.id, awards, reason: '공급 안정성을 위한 이원화' },
      buyer,
    );
    expect(proposed.status).toBe('awarding');
    const req = proposed.approval!;
    const view = await svc.approvals.get(req.id, manager);
    expect(view.steps.map((s) => s.roleCode)).toEqual(['purchasing_manager']);
    expect(view.amount).toBe(60 * 1000 + 40 * 950 + 500 * 50);
    expect(view.canDecide).toBe(true);
    expect(
      (await svc.approvals.list({ box: 'inbox', page: 1, pageSize: 50 } as never, manager)).items.map(
        (a) => a.id,
      ),
    ).toContain(req.id);
    // Separation of duties: the requester cannot approve; a rejection needs a reason.
    await expect(svc.approvals.decide({ requestId: req.id, decision: 'approve' }, buyer)).rejects.toThrow(
      /본인/,
    );
    await expect(
      svc.approvals.decide({ requestId: req.id, decision: 'approve' }, executive),
    ).rejects.toThrow();
    await expect(svc.approvals.decide({ requestId: req.id, decision: 'reject' }, manager)).rejects.toThrow(
      /사유/,
    );
    await svc.approvals.decide(
      { requestId: req.id, decision: 'reject', comment: '단가 재협상 필요' },
      manager,
    );
    expect((await svc.rfx.detail(rfx.id, buyer)).status).toBe('opened');

    const again2 = await svc.rfx.proposeAward({ rfxId: rfx.id, awards, reason: '재협상 반영' }, buyer);
    const done = await svc.approvals.decide(
      { requestId: again2.approval!.id, decision: 'approve', comment: '승인' },
      manager,
    );
    expect(done.status).toBe('approved');
    const final = await svc.rfx.detail(rfx.id, buyer);
    expect(final.status).toBe('awarded');
    expect(final.awards).toHaveLength(3);
    expect(final.awards.map((a) => [a.supplier.id, a.qty, a.status])).toEqual(
      expect.arrayContaining([
        [sup.S1!.id, 60, 'awarded'],
        [sup.S2!.id, 40, 'awarded'],
        [sup.S1!.id, 500, 'awarded'],
      ]),
    );
    const rows = await db.select().from(rfxAwards).where(eq(rfxAwards.rfxId, rfx.id));
    expect(rows.filter((r) => r.status === 'awarded')).toHaveLength(3);
    expect(rows.filter((r) => r.status === 'rejected')).toHaveLength(0);
    expect((await svc.rfx.portalGet(rfx.id, portal.S2!)).result).toMatchObject({
      awarded: true,
      lines: [{ qty: 40, unitPrice: 950 }],
    });
    expect((await svc.rfx.portalGet(rfx.id, portal.S3!)).result?.awarded).toBe(false);
  });

  it('routes large awards through two approval steps and supports withdrawal', async () => {
    const rfx = await svc.rfx.create(
      {
        rfxType: 'rfq',
        title: '대량 브래킷',
        dueAt: inHours(2),
        currency: 'KRW',
        sealed: false,
        lines: [{ itemId: item.BRK!.id, qty: 1_000_000 }],
        supplierIds: [sup.S1!.id],
        supplierCodes: [],
        inviteAvl: false,
      } as never,
      buyer,
    );
    await svc.rfx.publish(rfx.id, buyer);
    const line = rfx.lines[0]!;
    await svc.rfx.portalSubmitQuote(
      rfx.id,
      { lines: [{ lineId: line.id, noBid: false, unitPrice: 200 }] } as never,
      portal.S1!,
    );
    await svc.rfx.open(rfx.id, buyer);
    const awards = [{ lineId: line.id, supplierId: sup.S1!.id }];

    const p1 = await svc.rfx.proposeAward({ rfxId: rfx.id, awards, reason: '단독 응찰, 목표가 이내' }, buyer);
    const first = await svc.approvals.get(p1.approval!.id, buyer);
    expect(first.steps.map((s) => s.roleCode)).toEqual(['purchasing_manager', 'executive']);
    expect(first.canWithdraw).toBe(true);
    await svc.approvals.decide({ requestId: first.id, decision: 'approve' }, manager);
    expect((await svc.approvals.get(first.id, buyer)).currentStep).toBe(2);
    await expect(
      svc.approvals.decide({ requestId: first.id, decision: 'approve' }, manager),
    ).rejects.toThrow();
    await svc.approvals.withdraw(first.id, buyer);
    expect((await svc.rfx.detail(rfx.id, buyer)).status).toBe('opened');

    const p2 = await svc.rfx.proposeAward({ rfxId: rfx.id, awards, reason: '재상신' }, buyer);
    await svc.approvals.decide({ requestId: p2.approval!.id, decision: 'approve' }, manager);
    const fin = await svc.approvals.decide({ requestId: p2.approval!.id, decision: 'approve' }, executive);
    expect(fin.status).toBe('approved');
    expect((await svc.rfx.detail(rfx.id, buyer)).status).toBe('awarded');
    await expect(svc.rfx.cancel({ rfxId: rfx.id, reason: '취소' }, buyer)).rejects.toThrow(/이미/);
  });

  it('builds lines from a BOM and lets an RFI go out to prospects', async () => {
    const parent = await svc.items.create(
      { name: `ASSY-${run}`, itemType: 'semi', uom: 'EA', attributes: {} } as never,
      buyer,
    );
    const bom = await svc.bom.create(
      {
        itemId: parent.id,
        bomType: 'manufacturing',
        revision: 'A',
        baseQty: 1,
        lines: [
          { itemId: item.BRK!.id, qty: 2, scrapPct: 0, procurement: 'buy' },
          { itemId: item.GSK!.id, qty: 1, scrapPct: 0, procurement: 'consigned' },
        ],
      } as never,
      buyer,
    );
    await svc.bom.release(bom.header.id, '확정', buyer);
    const rfi = await svc.rfx.create(
      {
        rfxType: 'rfi',
        title: '신규 공급처 정보요청',
        dueAt: inHours(24),
        currency: 'KRW',
        lines: [],
        fromBom: { itemCode: parent.code, qty: 50 },
        supplierIds: [sup.S4!.id],
        supplierCodes: [],
        inviteAvl: false,
      } as never,
      buyer,
    );
    expect(rfi.sealed).toBe(false);
    expect(rfi.lines.map((l) => [l.item.code, l.qty])).toEqual([[item.BRK!.code, 100]]);
    expect(rfi.sourceBom?.id).toBe(bom.header.id);
    await svc.rfx.publish(rfi.id, buyer);
    // RFI answers may omit prices.
    const answered = await svc.rfx.portalSubmitQuote(
      rfi.id,
      {
        lines: [{ lineId: rfi.lines[0]!.id, noBid: false, leadTimeDays: 20, remark: '월 5만개 생산 가능' }],
      } as never,
      portal.S4!,
    );
    expect(answered.myStatus).toBe('quoted');
    // Not sealed: visible before opening, but an RFI cannot be awarded.
    expect((await svc.rfx.compare(rfi.id, buyer)).suppliers).toHaveLength(1);
    await svc.rfx.open(rfi.id, buyer);
    await expect(
      svc.rfx.proposeAward(
        { rfxId: rfi.id, awards: [{ lineId: rfi.lines[0]!.id, supplierId: sup.S4!.id }], reason: '정보' },
        buyer,
      ),
    ).rejects.toThrow(/RFI/);
    await svc.rfx.cancel({ rfxId: rfi.id, reason: '정보 수집 완료' }, buyer);
  });
});
