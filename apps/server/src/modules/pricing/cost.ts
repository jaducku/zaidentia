import type { CostLine, CostTotals } from '@zaidentia/db';
import { COST_CATEGORIES, type CostLineInput } from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import { DomainError } from '../../platform/errors.js';

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

export interface Breakdown {
  lines: CostLine[];
  totals: CostTotals;
  total: number;
}

/** Normalises cost lines and adds them up per category. */
export function summarize(input: CostLineInput[]): Breakdown {
  const lines: CostLine[] = input.map((l) => ({
    category: l.category,
    name: l.name,
    spec: l.spec ?? null,
    qty: l.qty ?? null,
    unit: l.unit ?? null,
    unitCost: l.unitCost ?? null,
    amount: round4(l.amount),
  }));
  const totals: CostTotals = {};
  for (const c of COST_CATEGORIES) {
    const sum = lines.filter((l) => l.category === c).reduce((s, l) => s + l.amount, 0);
    if (sum) totals[c] = round4(sum);
  }
  return { lines, totals, total: round4(lines.reduce((s, l) => s + l.amount, 0)) };
}

/** A supplier's breakdown must add up to the quoted unit price (0.5% or 1 minor unit tolerance). */
export function checkAgainstPrice(b: Breakdown, unitPrice: number, label: string) {
  const tolerance = Math.max(0.01, unitPrice * 0.005);
  if (Math.abs(b.total - unitPrice) > tolerance) {
    throw new DomainError(
      'VALIDATION',
      t`${label}: 원가 내역 합계(${b.total.toLocaleString(intlLocale())})가 단가(${unitPrice.toLocaleString(intlLocale())})와 다릅니다.`,
    );
  }
}

/** Percent difference to a reference, rounded to 0.01. */
export function pctDiff(value: number, reference: number | null | undefined) {
  if (!reference) return null;
  return Math.round(((value - reference) / reference) * 10_000) / 100;
}
