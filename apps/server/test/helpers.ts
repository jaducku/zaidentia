import { createDb, type Db, users } from '@zaidentia/db';
import { ALL_PERMISSIONS, type Permission } from '@zaidentia/shared';
import { bootstrap } from '../src/bootstrap.js';
import { createLogger } from '../src/logger.js';
import type { Actor } from '../src/modules/actor.js';

export const TEST_DB_URL = process.env.TEST_DATABASE_URL;
export const describeDb = TEST_DB_URL
  ? (await import('vitest')).describe
  : (await import('vitest')).describe.skip;

let shared: { db: Db; close: () => Promise<void> } | undefined;

export async function testDb() {
  if (!shared) {
    const { db, client } = createDb({ url: TEST_DB_URL!, max: 4 });
    await bootstrap(
      db,
      { INITIAL_ADMIN_EMAIL: undefined, INITIAL_ADMIN_NAME: '관리자' },
      createLogger('silent', false),
    );
    shared = { db, close: () => client.end() };
  }
  return shared;
}

/** Inserts a real user row so audit foreign keys hold, and returns an actor for it. */
export async function makeActor(
  db: Db,
  opts: { permissions?: Permission[]; supplierId?: string; channel?: 'mcp' | 'console' | 'portal' } = {},
): Promise<Actor> {
  const [u] = await db
    .insert(users)
    .values({
      email: `u${Math.random().toString(36).slice(2)}@test.example`,
      name: '테스트 사용자',
      userType: opts.supplierId ? 'supplier' : 'internal',
      supplierId: opts.supplierId ?? null,
    })
    .returning();
  return {
    userId: u!.id,
    name: u!.name,
    permissions: new Set(opts.permissions ?? ALL_PERMISSIONS),
    supplierId: opts.supplierId ?? null,
    audit: {
      channel: opts.channel ?? 'mcp',
      actorType: opts.supplierId ? 'supplier' : 'user',
      actorUserId: u!.id,
    },
  };
}

/** Generates a checksum-valid Korean business registration number. */
export function bizRegNo(seed: number): string {
  const digits = String(1_000_000_00 + (seed % 900_000_000))
    .slice(0, 9)
    .split('')
    .map(Number);
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = digits.reduce((acc, d, i) => acc + d * w[i]!, 0);
  sum += Math.floor((digits[8]! * 5) / 10);
  return `${digits.join('')}${(10 - (sum % 10)) % 10}`;
}
