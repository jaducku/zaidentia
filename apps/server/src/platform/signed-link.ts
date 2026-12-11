import { createHmac } from 'node:crypto';
import { safeEqual } from './crypto.js';

/**
 * Short-lived signed links, for opening a file from an MCP App view (which cannot send our
 * session cookie). The link names one file and expires; possession is the authorisation.
 */
export function signFileLink(key: Buffer, baseUrl: string, fileId: string, ttlSeconds = 300): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${baseUrl}/files/${fileId}?exp=${exp}&sig=${sign(key, fileId, exp)}`;
}

export function verifyFileLink(key: Buffer, fileId: string, exp: string, sig: string): boolean {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(sign(key, fileId, expNum), sig);
}

function sign(key: Buffer, fileId: string, exp: number) {
  return createHmac('sha256', key).update(`file:${fileId}:${exp}`).digest('base64url');
}

/** Signed link to any GET path served by this server (e.g. a generated spreadsheet). */
export function signPathLink(key: Buffer, baseUrl: string, path: string, ttlSeconds = 600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = createHmac('sha256', key).update(`path:${path}:${exp}`).digest('base64url');
  return `${baseUrl}${path}?exp=${exp}&sig=${sig}`;
}

export function verifyPathLink(key: Buffer, path: string, exp: string | undefined, sig: string | undefined) {
  const expNum = Number(exp);
  if (!sig || !Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(createHmac('sha256', key).update(`path:${path}:${expNum}`).digest('base64url'), sig);
}
