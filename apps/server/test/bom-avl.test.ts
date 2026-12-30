import { itemCategories, suppliers } from '@zaidentia/db';
import { eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

describeDb('BOM and AVL', () => {
  let svc: Services;
  let actor: Actor;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  const run = Date.now() % 1e6;
  const it_ = {} as Record<string, { id: string; code: string }>;

  async function item(
    key: string,
    itemType: 'finished' | 'semi' | 'component' | 'raw',
    cat?: string,
    uom = 'EA',
  ) {
    const categoryId = cat
      ? (await db.select().from(itemCategories).where(eq(itemCategories.code, cat)))[0]!.id
      : undefined;
    const created = await svc.items.create(
      {
        name: `${key}-${run}`,
        itemType,
        uom,
        ...(categoryId ? { categoryId } : {}),
        attributes: {},
      } as never,
      actor,
    );
    it_[key] = { id: created.id, code: created.code };
    return created;
  }

  async function supplier(name: string, status: 'approved' | 'pending', seed: number) {
    const s = await svc.suppliers.create(
      { name: `${name}-${run}`, bizRegNo: bizRegNo(run * 10 + seed), contacts: [], categoryIds: [] } as never,
      actor,
    );
    if (status === 'approved') await db.update(suppliers).set({ status }).where(eq(suppliers.id, s.id));
    return s;
  }

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    actor = await makeActor(db);
    await item('FG', 'finished');
    await item('SA', 'semi');
    await item('BRK', 'component', 'CP-MCH');
    // Own fastener category: the demo seed (another test file) adds sources to CP-FST concurrently.
    await db.insert(itemCategories).values({ code: `T-FST-${run}`, name: '테스트 체결부품' });
    await item('BOLT', 'component', `T-FST-${run}`);
    await item('PCB', 'component', 'CP-PCB');
    await item('STEEL', 'raw', 'RM-STL', 'KG');
  });

  it('creates, releases, explodes multi-level with scrap and base quantity', async () => {
    const sa = await svc.bom.create(
      {
        itemId: it_.SA!.id,
        bomType: 'manufacturing',
        revision: 'A',
        baseQty: 2,
        lines: [
          { itemCode: it_.BRK!.code, qty: 2, scrapPct: 0, procurement: 'buy' },
          { itemId: it_.STEEL!.id, qty: 1, scrapPct: 10, procurement: 'consigned' },
        ],
      } as never,
      actor,
    );
    expect(sa.lines.map((l) => l.lineNo)).toEqual([10, 20]);
    expect(sa.lines[1]!.uom).toBe('KG');
    await svc.bom.release(sa.header.id, '초도 확정', actor);

    const fg = await svc.bom.create(
      {
        itemId: it_.FG!.id,
        bomType: 'manufacturing',
        revision: 'A',
        baseQty: 1,
        lines: [
          { itemId: it_.SA!.id, qty: 2, scrapPct: 0, procurement: 'make' },
          { itemId: it_.BOLT!.id, qty: 4, scrapPct: 5, procurement: 'buy' },
          { itemId: it_.PCB!.id, qty: 1, scrapPct: 0, procurement: 'buy' },
        ],
      } as never,
      actor,
    );
    expect(fg.lines.find((l) => l.component.id === it_.SA!.id)?.hasBom).toBe(true);
    await svc.bom.release(fg.header.id, '초도 확정', actor);

    const ex = await svc.bom.explode({
      itemId: it_.FG!.id,
      bomType: 'manufacturing',
      qty: 10,
      maxDepth: 10,
    } as never);

    // The levels below come with the BOM, so the view opens a line without another request.
    const subs = await svc.bom.subBoms(await svc.bom.detail(fg.header.id));
    expect(Object.keys(subs)).toEqual([it_.SA!.id]);
    expect(subs[it_.SA!.id]).toMatchObject({ revision: 'A', baseQty: 2 });
    expect(subs[it_.SA!.id]!.lines.map((l) => l.component.code)).toContain(it_.BRK!.code);
    const row = (code: string) => ex.rows.find((r) => r.component.code === code)!;
    expect(row(it_.SA!.code)).toMatchObject({ depth: 1, expanded: true, leaf: false, extendedQty: 20 });
    // 10 FG × 2 SA × (2 BRK / base 2)
    expect(row(it_.BRK!.code)).toMatchObject({ depth: 2, extendedQty: 20, leaf: true });
    // 10 × 2 × (1 / 2) × 1.1 scrap
    expect(row(it_.STEEL!.code).extendedQty).toBeCloseTo(11);
    expect(row(it_.BOLT!.code).extendedQty).toBeCloseTo(42);
    expect(ex.materials.map((m) => m.component.code).sort()).toEqual(
      [it_.BRK!.code, it_.STEEL!.code, it_.BOLT!.code, it_.PCB!.code].sort(),
    );
  });

  it('rejects cycles and self references', async () => {
    await expect(
      svc.bom.create(
        {
          itemId: it_.SA!.id,
          bomType: 'manufacturing',
          revision: 'Z',
          baseQty: 1,
          lines: [{ itemId: it_.SA!.id, qty: 1, scrapPct: 0, procurement: 'buy' }],
        } as never,
        actor,
      ),
    ).rejects.toThrow(/자기 자신/);
    // BRK → FG would close FG → SA → BRK → FG.
    await expect(
      svc.bom.create(
        {
          itemId: it_.BRK!.id,
          bomType: 'manufacturing',
          revision: 'A',
          baseQty: 1,
          lines: [{ itemId: it_.FG!.id, qty: 1, scrapPct: 0, procurement: 'make' }],
        } as never,
        actor,
      ),
    ).rejects.toThrow(/순환/);
  });

  it('revises, locks released revisions, compares and supersedes on release', async () => {
    const current = await svc.bom.get({ itemId: it_.FG!.id, bomType: 'manufacturing' } as never);
    expect(current.header.status).toBe('released');
    await expect(
      svc.bom.editLines({ bomId: current.header.id, edits: [{ op: 'remove', lineNo: 30 }] }, actor),
    ).rejects.toThrow(/수정할 수 없습니다/);

    const b = await svc.bom.revise(
      { fromBomId: current.header.id, revision: 'B', ecoNo: 'ECO-1', changeReason: '볼트 수량 변경' },
      actor,
    );
    expect(b.header.status).toBe('draft');
    await expect(
      svc.bom.revise({ fromBomId: current.header.id, revision: 'C', changeReason: '중복 작성' }, actor),
    ).rejects.toThrow(/작성중인 리비전/);
    const edited = await svc.bom.editLines(
      {
        bomId: b.header.id,
        edits: [
          { op: 'update', lineNo: 20, qty: 6 },
          { op: 'remove', lineNo: 30 },
          { op: 'add', line: { itemId: it_.BRK!.id, qty: 1, scrapPct: 0, procurement: 'buy' } as never },
        ],
      },
      actor,
    );
    expect(edited.lines.map((l) => l.lineNo)).toEqual([10, 20, 30]);

    const diff = await svc.bom.compare(current.header.id, b.header.id);
    expect(diff.added.map((l) => l.component.id)).toEqual([it_.BRK!.id]);
    expect(diff.removed.map((l) => l.component.id)).toEqual([it_.PCB!.id]);
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0]).toMatchObject({ fields: ['qty'], before: { qty: 4 }, after: { qty: 6 } });

    const released = await svc.bom.release(b.header.id, 'ECO-1 적용', actor);
    expect(released.header.status).toBe('released');
    expect(released.revisions.find((r) => r.revision === 'A')?.status).toBe('obsolete');
    // Default resolution now returns revision B.
    expect(
      (await svc.bom.get({ itemId: it_.FG!.id, bomType: 'manufacturing' } as never)).header.revision,
    ).toBe('B');
  });

  it('finds where-used across levels', async () => {
    const wu = await svc.bom.whereUsed({ itemId: it_.BRK!.id });
    const parents = wu.usages.map((u) => `${u.depth}:${u.parent.code}:${u.revision}`);
    expect(parents).toContain(`1:${it_.SA!.code}:A`);
    expect(parents).toContain(`1:${it_.FG!.code}:B`);
    expect(parents).toContain(`2:${it_.FG!.code}:B`);
    expect(parents.some((p) => p.endsWith(':A') && p.includes(it_.FG!.code))).toBe(false);
  });

  it('maintains the AVL with category inheritance, approvals and share limits', async () => {
    const a = await supplier('정밀A', 'approved', 1);
    const b = await supplier('정밀B', 'approved', 2);
    const p = await supplier('심사중C', 'pending', 3);
    const fst = (
      await db
        .select()
        .from(itemCategories)
        .where(eq(itemCategories.code, `T-FST-${run}`))
    )[0]!;

    const ea = await svc.avl.upsert(
      { supplierId: a.id, itemId: it_.BRK!.id, priority: 1, sharePct: 70 } as never,
      actor,
    );
    expect(ea.status).toBe('candidate');
    expect(ea.usable).toBe(false);
    await svc.avl.changeStatus(ea.id, 'approved', '품질 심사 통과', actor);
    const eb = await svc.avl.upsert(
      { supplierId: b.id, itemCode: it_.BRK!.code, priority: 2, sharePct: 40 } as never,
      actor,
    );
    await expect(svc.avl.changeStatus(eb.id, 'conditional', '초도품 조건', actor)).rejects.toThrow(/100%/);
    await svc.avl.upsert({ supplierId: b.id, itemId: it_.BRK!.id, sharePct: 30 } as never, actor);
    expect((await svc.avl.changeStatus(eb.id, 'conditional', '초도품 조건', actor)).usable).toBe(true);

    const ep = await svc.avl.upsert({ supplierId: p.id, itemId: it_.PCB!.id } as never, actor);
    await expect(svc.avl.changeStatus(ep.id, 'approved', '승인', actor)).rejects.toThrow(/협력사.*승인 상태/);

    // Category-level entry applies to every fastener.
    const ec = await svc.avl.upsert({ supplierId: a.id, categoryId: fst.id } as never, actor);
    await svc.avl.changeStatus(ec.id, 'approved', '체결부품 일괄', actor);
    const boltAvl = await svc.avl.list({ itemId: it_.BOLT!.id, page: 1, pageSize: 20 } as never);
    expect(boltAvl.entries).toHaveLength(1);
    expect(boltAvl.entries[0]).toMatchObject({ scope: 'category', usable: true });
    // One page of the item's AVL, with what holds for all of it beside the page.
    expect(boltAvl).toMatchObject({ page: 1, pageSize: 20, total: 1, summary: { usable: 1, sharePct: 0 } });
    const pastTheEnd = await svc.avl.list({ itemId: it_.BOLT!.id, page: 2, pageSize: 20 } as never);
    expect(pastTheEnd).toMatchObject({ entries: [], total: 1, summary: { usable: 1 } });

    // With no item, category or supplier: every entry, searchable and paged.
    const all = await svc.avl.list({ page: 1, pageSize: 2 } as never);
    expect(all.target).toEqual({ kind: 'all' });
    expect(all.entries).toHaveLength(2);
    expect(all.total).toBeGreaterThanOrEqual(4);
    const byItem = await svc.avl.list({ q: it_.PCB!.code, page: 1, pageSize: 20 } as never);
    expect(byItem.entries.map((e) => e.id)).toEqual([ep.id]);

    // A buyer without supplier:approve may not approve.
    const buyer = await makeActor(db, { permissions: ['supplier:read', 'supplier:write'] });
    await expect(svc.avl.changeStatus(ep.id, 'approved', 'x', buyer)).rejects.toThrow(/권한/);

    const cov = await svc.avl.coverage([it_.BRK!.id, it_.BOLT!.id, it_.PCB!.id, it_.STEEL!.id]);
    expect(cov.get(it_.BRK!.id)).toMatchObject({ usableCount: 2, risk: 'multi' });
    expect(cov.get(it_.BOLT!.id)).toMatchObject({ usableCount: 1, risk: 'single' });
    expect(cov.get(it_.PCB!.id)).toMatchObject({ usableCount: 0, candidateCount: 1, risk: 'none' });
    expect(cov.get(it_.STEEL!.id)).toMatchObject({ usableCount: 0, risk: 'none' });

    // Suspending the supplier master makes its AVL entries unusable.
    await db.update(suppliers).set({ status: 'suspended' }).where(eq(suppliers.id, b.id));
    expect((await svc.avl.coverage([it_.BRK!.id])).get(it_.BRK!.id)?.risk).toBe('single');
  });
});
