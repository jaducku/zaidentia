import { itemCreateInput, supplierCreateInput } from '@zaidentia/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { seedDemo } from '../src/bootstrap.js';
import { createLogger } from '../src/logger.js';
import { createServices } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

describeDb('demo seed', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  beforeAll(async () => {
    db = (await testDb()).db;
    // Start from an install with no business data and untouched number sequences.
    await db.execute(sql`truncate suppliers, items cascade`);
    await db.execute(sql`delete from number_sequences`);
  });
  afterAll(async () => (await testDb()).close());

  it('allocates document numbers from the sequences so later registrations do not collide', async () => {
    await seedDemo(db, createLogger('silent', false));
    const services = createServices(db);
    const actor = await makeActor(db);
    const s = await services.suppliers.create(
      supplierCreateInput.parse({ name: '시드이후등록', bizRegNo: bizRegNo(9001) }),
      actor,
    );
    expect(s.code).toMatch(/^SUP-\d{6}$/);
    const item = await services.items.create(
      itemCreateInput.parse({ name: '시드이후품목', itemType: 'component', uom: 'EA' }),
      actor,
    );
    expect(item.code).toMatch(/^CP-\d{7}$/);
  });
});
