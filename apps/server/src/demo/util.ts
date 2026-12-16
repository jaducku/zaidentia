import { type Db, numberSequences } from '@zaidentia/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Logger } from '../logger.js';
import type { Actor } from '../modules/actor.js';
import type { Services } from '../services.js';
import type { DemoItem, DemoSupplier } from './catalog.js';

/** Deterministic pseudo-random numbers (mulberry32), so every install gets the same story. */
export function createRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** Integer in [min, max]. */
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    chance: (p: number) => next() < p,
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    between: (min: number, max: number) => min + next() * (max - min),
  };
}
export type Rng = ReturnType<typeof createRng>;

const DAY = 86_400_000;

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const diffDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** A moment on a Seoul calendar day (default 10:00 KST). */
export const at = (day: string, hour = 10, minute = 0) =>
  new Date(Date.parse(`${day}T00:00:00+09:00`) + (hour * 60 + minute) * 60_000);

/** Later and earlier of two ISO days. */
export const laterOf = (a: string, b: string) => (a > b ? a : b);
export const earlierOf = (a: string, b: string) => (a < b ? a : b);

export const yearOf = (day: string) => day.slice(0, 4);

/** Moves a Saturday or Sunday to the following Monday. */
export function workday(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow === 6 ? addDays(day, 2) : dow === 0 ? addDays(day, 1) : day;
}

/** Rounds a unit price the way it is quoted in the currency. */
export function roundPrice(value: number, currency: string): number {
  if (currency === 'KRW') return value >= 1000 ? Math.round(value / 10) * 10 : Math.round(value);
  if (currency === 'JPY') return Math.round(value * 10) / 10;
  return value >= 100 ? Math.round(value * 10) / 10 : Math.round(value * 100) / 100;
}

export const roundAmount = (value: number, currency: string) =>
  currency === 'KRW' || currency === 'JPY' ? Math.round(value) : Math.round(value * 100) / 100;

export function roundQty(value: number, moq: number): number {
  const step = moq >= 1000 ? 500 : moq >= 100 ? 50 : 10;
  return Math.max(step, Math.round(value / step) * step);
}

export interface SupplierRef extends DemoSupplier {
  id: string;
  code: string;
  userId: string | null;
  legacy: boolean;
}

export interface ItemRef extends DemoItem {
  id: string;
  code: string;
}

/** One step of the price history of an item from a supplier. */
export interface PricePoint {
  from: string;
  price: number;
  recordId: string;
  awardId: string | null;
}

export interface DemoContext {
  db: Db;
  svc: Services;
  logger: Logger;
  rng: Rng;
  /** Seoul calendar day the seed runs on; everything is dated relative to it. */
  today: string;
  /** First day of the history (1 January of last year). */
  start: string;
  sup: Map<string, SupplierRef>;
  item: Map<string, ItemRef>;
  staff: Map<string, { id: string; name: string; actor: Actor }>;
  /** Portal actor of a supplier's contact. */
  portal: (key: string) => Actor;
  /** `${item}|${supplier}` → price steps in date order. */
  prices: Map<string, PricePoint[]>;
  cat: Map<string, string>;
  /** Ids of documents with open work; notifications about them stay unread. */
  live: Set<string>;
}

export function priceAt(ctx: DemoContext, item: string, sup: string, day: string): PricePoint {
  const steps = ctx.prices.get(`${item}|${sup}`);
  if (!steps?.length) throw new Error(`no demo price for ${item} from ${sup}`);
  let found = steps[0]!;
  for (const p of steps) if (p.from <= day) found = p;
  return found;
}

/** A one-page PDF with a few lines of text (certificates and evidence files of the demo). */
export function simplePdf(lines: string[]): Buffer {
  const esc = (t: string) => t.replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
  const text = lines
    .map((l, i) => `BT /F1 ${i === 0 ? 18 : 11} Tf 60 ${770 - i * 26} Td (${esc(l)}) Tj ET`)
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Splits rows into chunks so one insert never exceeds the driver's parameter limit. */
export function chunks<T>(rows: T[], size = 400): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/** Gives back the last number of a sequence, after the seed moved that document to another year. */
export async function rewindNumber(ctx: DemoContext, code: string, period: string) {
  await ctx.db
    .update(numberSequences)
    .set({ nextValue: sql`${numberSequences.nextValue} - 1` })
    .where(and(eq(numberSequences.code, code), eq(numberSequences.period, period)));
}
