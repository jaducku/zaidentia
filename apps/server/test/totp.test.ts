import { describe, expect, it } from 'vitest';
import {
  generateTemporaryPassword,
  hashPassword,
  passwordPolicyViolation,
  verifyPassword,
} from '../src/auth/password.js';
import { base32Decode, base32Encode, hotp, otpauthUri, timeStep, verifyTotp } from '../src/auth/totp.js';

const RFC_KEY = Buffer.from('12345678901234567890');

describe('TOTP / HOTP', () => {
  it('matches RFC 4226 HOTP vectors', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583'];
    expected.forEach((code, counter) => {
      expect(hotp(RFC_KEY, counter)).toBe(code);
    });
  });

  it('matches RFC 6238 TOTP (SHA1) vectors', () => {
    const vectors: Array<[number, string]> = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [t, code] of vectors) expect(hotp(RFC_KEY, timeStep(t * 1000), 8)).toBe(code);
  });

  it('round-trips base32', () => {
    expect(base32Encode(RFC_KEY)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode('gezd gnbv-gy3tqojqgezdgnbvgy3tqojq')).toEqual(RFC_KEY);
  });

  it('accepts ±1 step and rejects replays', () => {
    const secret = base32Encode(RFC_KEY);
    const now = 1_700_000_000_000;
    const step = timeStep(now);
    const prev = hotp(RFC_KEY, step - 1);
    expect(verifyTotp(secret, prev, { now })).toBe(step - 1);
    expect(verifyTotp(secret, hotp(RFC_KEY, step - 2), { now })).toBeNull();
    expect(verifyTotp(secret, prev, { now, lastStep: step - 1 })).toBeNull();
    expect(verifyTotp(secret, 'abcdef', { now })).toBeNull();
  });

  it('builds an otpauth URI authenticator apps understand', () => {
    const uri = otpauthUri('ABC', 'vendor@x.com', 'Zaidentia SRM');
    expect(uri).toMatch(
      /^otpauth:\/\/totp\/Zaidentia%20SRM%3Avendor%40x\.com\?secret=ABC&issuer=Zaidentia\+SRM/,
    );
  });
});

describe('passwords', () => {
  it('hashes and verifies with scrypt', async () => {
    const hash = await hashPassword('Correct-Horse-9');
    expect(hash.startsWith('scrypt$32768$8$1$')).toBe(true);
    expect(await verifyPassword('Correct-Horse-9', hash)).toBe(true);
    expect(await verifyPassword('Correct-Horse-8', hash)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  it('enforces the policy', () => {
    expect(passwordPolicyViolation('Short1!')).toMatch(/12자/);
    expect(passwordPolicyViolation('alllowercase1')).toMatch(/3종류/);
    expect(passwordPolicyViolation('Aaaaa1bbbbbbb')).toMatch(/연속/);
    expect(passwordPolicyViolation('Vendor-kim-2026', 'kim.vendor@x.com')).toBeNull();
    expect(passwordPolicyViolation('my-kimvendor-26A', 'kimvendor@x.com')).toMatch(/로그인 ID/);
    expect(passwordPolicyViolation('Good-Password-42')).toBeNull();
  });

  it('generates temporary passwords that satisfy the policy', () => {
    for (let i = 0; i < 200; i++) expect(passwordPolicyViolation(generateTemporaryPassword())).toBeNull();
  });
});
