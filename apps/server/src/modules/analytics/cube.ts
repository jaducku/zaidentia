import { t } from '@zaidentia/shared/i18n';
import { DomainError } from '../../platform/errors.js';
import { today } from '../pricing/price.service.js';

/** Inclusive reporting period (YYYY-MM-DD). */
export interface Period {
  from: string;
  to: string;
}

/** Longest period a report may cover. */
const MAX_DAYS = 3 * 366;

export const round1 = (n: number) => Math.round(n * 10) / 10;
export const won = (n: number) => Math.round(n);

/** Year to date unless given; rejects reversed or overlong periods. */
export function resolvePeriod(input: { from?: string; to?: string }, now = today()): Period {
  const to = input.to ?? now;
  const from = input.from ?? `${to.slice(0, 4)}-01-01`;
  if (from > to) throw new DomainError('VALIDATION', t`시작일(${from})이 종료일(${to})보다 늦습니다.`);
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > MAX_DAYS) throw new DomainError('VALIDATION', t`분석 기간은 3년 이내로 지정하세요.`);
  return { from, to };
}

/** The same date `years` earlier or later; 29 February becomes the 28th in common years. */
export function shiftYears(date: string, years: number): string {
  const y = Number(date.slice(0, 4)) + years;
  const md = date.slice(5);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return `${y}-${md === '02-29' && !leap ? '02-28' : md}`;
}

/** The same period one year earlier (for year-over-year comparison). */
export function priorPeriod(p: Period): Period {
  return { from: shiftYears(p.from, -1), to: shiftYears(p.to, -1) };
}

/** Months (YYYY-MM) the period touches, in order. */
export function monthsOf(p: Period): string[] {
  const out: string[] = [];
  let y = Number(p.from.slice(0, 4));
  let m = Number(p.from.slice(5, 7));
  const end = p.to.slice(0, 7);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push(key);
    if (key >= end) return out;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
}

/** First day of the month `n` months before the month of `date`. */
export function monthStart(date: string, monthsBack: number): string {
  let y = Number(date.slice(0, 4));
  let m = Number(date.slice(5, 7)) - monthsBack;
  while (m < 1) {
    m += 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}-01`;
}

export type AbcClass = 'A' | 'B' | 'C';

/**
 * Ranks rows by amount, folds everything past `top` into one "other" row and adds each row's
 * share, the cumulative share and its ABC class (A: the rows that make up the first 80 % of the
 * total, B: up to 95 %, C: the rest).
 */
export function rankRows<T extends { amount: number }>(
  rows: T[],
  total: number,
  top: number,
  fold: (rest: T[]) => T,
): Array<T & { share: number; cumShare: number; abc: AbcClass }> {
  const sorted = [...rows].sort((a, b) => b.amount - a.amount);
  const kept = sorted.length > top ? [...sorted.slice(0, top), fold(sorted.slice(top))] : sorted;
  let cum = 0;
  return kept.map((r, i) => {
    const before = cum;
    cum += r.amount;
    const isOther = i === top;
    const abc: AbcClass = isOther ? 'C' : before < total * 0.8 ? 'A' : before < total * 0.95 ? 'B' : 'C';
    return {
      ...r,
      share: total ? round1((r.amount / total) * 100) : 0,
      cumShare: total ? round1((cum / total) * 100) : 0,
      abc,
    };
  });
}

/** Rejected parts per million; null without receipts. */
export function ppmOf(rejected: number, total: number): number | null {
  return total > 0 ? Math.round((rejected / total) * 1_000_000) : null;
}

/** Percentage with one decimal; null when the denominator is zero. */
export function rate(part: number, whole: number): number | null {
  return whole > 0 ? round1((part / whole) * 100) : null;
}

/** Year-over-year change in percent; null when there was nothing before. */
export function change(now: number, before: number): number | null {
  return before > 0 ? round1(((now - before) / before) * 100) : null;
}
