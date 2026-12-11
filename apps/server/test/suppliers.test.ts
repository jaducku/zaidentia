import { auditEvents, itemCategories } from '@zaidentia/db';
import { supplierCreateInput, supplierSelfProfileInput } from '@zaidentia/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SupplierService } from '../src/modules/masterdata/suppliers.service.js';
import { verifyAuditChain } from '../src/platform/audit.js';
import { DomainError } from '../src/platform/errors.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

describeDb('SupplierService', () => {
  let svc: SupplierService;
  let db: Awaited<ReturnType<typeof testDb>>['db'];

  beforeAll(async () => {
    db = (await testDb()).db;
    svc = new SupplierService(db);
  });
  afterAll(async () => (await testDb()).close());

  it('creates a supplier with a sequential code, contacts and categories', async () => {
    const actor = await makeActor(db);
    const [cat] = await db.select().from(itemCategories).limit(1);
    const created = await svc.create(
      supplierCreateInput.parse({
        name: '한빛금속(주)',
        bizRegNo: bizRegNo(101),
        categoryIds: [cat!.id],
        contacts: [{ name: '이담당', email: 'lee@hanbit.example', isPrimary: true }],
      }),
      actor,
    );
    expect(created.code).toMatch(/^SUP-\d{6}$/);
    expect(created.status).toBe('prospect');
    expect(created.contacts).toHaveLength(1);
    expect(created.categories.map((c) => c.id)).toEqual([cat!.id]);

    const events = await db.select().from(auditEvents).where(eq(auditEvents.entityId, created.id));
    expect(events.map((e) => e.action)).toContain('supplier.create');
  });

  it('rejects a duplicate business registration number with CONFLICT', async () => {
    const actor = await makeActor(db);
    const no = bizRegNo(202);
    await svc.create(supplierCreateInput.parse({ name: '동해기공', bizRegNo: no }), actor);
    const dashed = `${no.slice(0, 3)}-${no.slice(3, 5)}-${no.slice(5)}`;
    await expect(
      svc.create(supplierCreateInput.parse({ name: '동해기공2', bizRegNo: dashed }), actor),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('finds suppliers by fuzzy name, spacing variants and business number digits', async () => {
    const actor = await makeActor(db);
    const no = bizRegNo(303);
    await svc.create(supplierCreateInput.parse({ name: '서울정밀공업(주)', bizRegNo: no }), actor);
    const bySpacing = await svc.search({ query: '서울 정밀', page: 1, pageSize: 20 });
    expect(bySpacing.items.some((s) => s.name === '서울정밀공업(주)')).toBe(true);
    const byNumber = await svc.search({ query: no.slice(0, 5), page: 1, pageSize: 20 });
    expect(byNumber.items.some((s) => s.name === '서울정밀공업(주)')).toBe(true);
  });

  it('enforces the status lifecycle', async () => {
    const actor = await makeActor(db);
    const s = await svc.create(
      supplierCreateInput.parse({ name: '라이프사이클', bizRegNo: bizRegNo(404) }),
      actor,
    );
    await expect(svc.changeStatus(s.id, 'approved', '바로 승인', actor)).rejects.toBeInstanceOf(DomainError);
    expect((await svc.changeStatus(s.id, 'pending', '심사 요청', actor)).status).toBe('pending');
    expect((await svc.changeStatus(s.id, 'approved', '심사 통과', actor)).status).toBe('approved');
    expect((await svc.changeStatus(s.id, 'suspended', '품질 이슈', actor)).status).toBe('suspended');
  });

  it('lets a supplier user edit only its own company profile', async () => {
    const buyer = await makeActor(db);
    const own = await svc.create(supplierCreateInput.parse({ name: '자사', bizRegNo: bizRegNo(505) }), buyer);
    const other = await svc.create(
      supplierCreateInput.parse({ name: '타사', bizRegNo: bizRegNo(606) }),
      buyer,
    );
    const supplierUser = await makeActor(db, {
      permissions: ['portal:access'],
      supplierId: own.id,
      channel: 'portal',
    });

    const updated = await svc.updateOwnProfile(
      supplierSelfProfileInput.parse({
        phone: '02-000-0000',
        contacts: [{ name: '영업담당', isPrimary: true }],
      }),
      supplierUser,
    );
    expect(updated.id).toBe(own.id);
    expect(updated.phone).toBe('02-000-0000');
    expect((await svc.get(other.id)).phone).toBeNull();

    const internal = await makeActor(db);
    await expect(svc.updateOwnProfile({ phone: 'x' }, internal)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(() =>
      supplierSelfProfileInput.parse({
        contacts: [
          { name: 'a', isPrimary: true },
          { name: 'b', isPrimary: true },
        ],
      }),
    ).toThrow();
  });

  it('keeps the audit hash chain intact across concurrent writes', async () => {
    const actor = await makeActor(db);
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        svc.create(supplierCreateInput.parse({ name: `동시성${i}`, bizRegNo: bizRegNo(700 + i) }), actor),
      ),
    );
    const result = await verifyAuditChain(db);
    expect(result.ok).toBe(true);
    expect(result.checked).toBeGreaterThan(8);
  });
});
