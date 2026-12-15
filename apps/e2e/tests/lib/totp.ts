import { createHmac } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error(`invalid base32 character: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), what an authenticator app would show. */
export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

/**
 * A code the server will accept now: it allows the current step ±1 but never a step at or below
 * the last one used, so successive sign-ins take the next step instead of waiting 30 s.
 */
export async function nextTotp(secret: string, last: { step: number | null }): Promise<string> {
  for (;;) {
    const current = Math.floor(Date.now() / 30_000);
    for (const step of [current, current + 1]) {
      if (last.step === null || step > last.step) {
        last.step = step;
        return totp(secret, step * 30_000);
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
