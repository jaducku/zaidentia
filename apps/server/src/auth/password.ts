import { randomBytes, randomInt, type ScryptOptions, scrypt, timingSafeEqual } from 'node:crypto';
import { t } from '@zaidentia/shared/i18n';

/**
 * Password hashing with scrypt (node:crypto, no native add-ons).
 * Format: `scrypt$<N>$<r>$<p>$<salt>$<hash>` (base64url), so parameters can be raised later
 * without invalidating stored hashes.
 */
const DEFAULTS = { N: 2 ** 15, r: 8, p: 1 };
const KEY_LEN = 32;

function scryptAsync(password: string, salt: Buffer, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LEN, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

const maxmem = (N: number, r: number) => 256 * N * r;

export async function hashPassword(password: string, params = DEFAULTS): Promise<string> {
  const salt = randomBytes(16);
  const { N, r, p } = params;
  const key = await scryptAsync(password, salt, { N, r, p, maxmem: maxmem(N, r) });
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !n || !r || !p || !salt || !hash) return false;
  const N = Number(n);
  const R = Number(r);
  const expected = Buffer.from(hash, 'base64url');
  const key = await scryptAsync(password, Buffer.from(salt, 'base64url'), {
    N,
    r: R,
    p: Number(p),
    maxmem: maxmem(N, R),
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A real hash of a random value, used to keep timing equal when the login ID is unknown. */
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
  await verifyPassword(password, await dummyHash);
}

export const PASSWORD_MIN_LENGTH = 12;

/** Returns a Korean message describing the first violated rule, or null if acceptable. */
export function passwordPolicyViolation(password: string, loginId?: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return t`비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다.`;
  if (password.length > 128) return t`비밀번호는 128자 이하여야 합니다.`;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 3) return t`영문 대문자, 소문자, 숫자, 특수문자 중 3종류 이상을 포함해야 합니다.`;
  if (/(.)\1\1\1/.test(password)) return t`같은 문자를 4번 이상 연속으로 사용할 수 없습니다.`;
  const local = loginId?.toLowerCase().split('@')[0];
  if (local && local.length >= 4 && password.toLowerCase().includes(local))
    return t`비밀번호에 로그인 ID를 포함할 수 없습니다.`;
  return null;
}

/** One-time temporary password: unambiguous alphabet, always satisfies the policy. */
export function generateTemporaryPassword(): string {
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const all = lower + upper + digits;
  const pick = (set: string) => set[randomInt(set.length)]!;
  const chars = [pick(lower), pick(upper), pick(digits), ...Array.from({ length: 13 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  const out = chars.join('');
  // Re-roll the rare case of 4 identical characters in a row.
  return /(.)\1\1\1/.test(out) ? generateTemporaryPassword() : `${out.slice(0, 8)}-${out.slice(8)}`;
}
