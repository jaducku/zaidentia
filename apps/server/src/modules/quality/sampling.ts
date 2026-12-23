import type { SamplingPlan } from '@zaidentia/db';

/**
 * Single sampling plans for normal inspection, general inspection level II (ISO 2859-1 /
 * ANSI/ASQ Z1.4 / KS Q ISO 2859-1, tables I and II-A).
 *
 * Table II-A is regular: along a row, the accept numbers after the 0/1 cell run
 * ↑, ↓, 1, 2, 3, 5, 7, 10, 14, 21, and each row shifts by one AQL step. The 0/1 cell of row
 * `r` sits at AQL rank 14 − r (A: 6.5, B: 4.0, … K: 0.10, … Q: 0.010). An arrow means "use the
 * first plan above (↑) or below (↓) in the same column", which may change the sample size.
 */

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P', 'Q', 'R'] as const;
const SAMPLE_SIZES = [2, 3, 5, 8, 13, 20, 32, 50, 80, 125, 200, 315, 500, 800, 1250, 2000];
/** Upper lot-size bound of each code letter at general inspection level II (table I). */
const LOT_BOUNDS: Array<[number, number]> = [
  [8, 0], // A
  [15, 1], // B
  [25, 2], // C
  [50, 3], // D
  [90, 4], // E
  [150, 5], // F
  [280, 6], // G
  [500, 7], // H
  [1200, 8], // J
  [3200, 9], // K
  [10000, 10], // L
  [35000, 11], // M
  [150000, 12], // N
  [500000, 13], // P
];
const AQL_SERIES = [0.01, 0.015, 0.025, 0.04, 0.065, 0.1, 0.15, 0.25, 0.4, 0.65, 1.0, 1.5, 2.5, 4.0, 6.5, 10];
/** Cells after the 0/1 cell: 'up' / 'down' are arrows, numbers are accept numbers (Re = Ac + 1). */
const ROW: Array<number | 'up' | 'down'> = [0, 'up', 'down', 1, 2, 3, 5, 7, 10, 14, 21];

export function codeLetterIndex(lotSize: number): number {
  for (const [max, idx] of LOT_BOUNDS) if (lotSize <= max) return idx;
  return 14; // Q: 500,001 and over
}

function aqlRank(aql: number): number {
  const i = AQL_SERIES.findIndex((a) => Math.abs(a - aql) < 1e-9);
  if (i < 0) throw new Error(`AQL ${aql} is not a preferred value`);
  return i;
}

function cell(row: number, rank: number): number | 'up' | 'down' {
  const offset = rank + row - 14;
  if (offset < 0) return 'down';
  if (offset >= ROW.length) return 'up';
  return ROW[offset]!;
}

/** Sampling plan for a lot: sample size (never more than the lot), accept and reject numbers. */
export function aqlPlan(lotSize: number, aql: number): SamplingPlan {
  const rank = aqlRank(aql);
  let row = codeLetterIndex(Math.max(1, Math.ceil(lotSize)));
  let c = cell(row, rank);
  // Follow arrows; the table guarantees a plan within the 16 rows for preferred AQLs.
  for (let guard = 0; typeof c !== 'number' && guard < 32; guard++) {
    row += c === 'up' ? -1 : 1;
    if (row < 0 || row >= SAMPLE_SIZES.length) break;
    c = cell(row, rank);
  }
  if (typeof c !== 'number') throw new Error(`no sampling plan for AQL ${aql}`);
  const n = SAMPLE_SIZES[row]!;
  if (n >= lotSize) {
    // Sample size reaches the lot: inspect every unit with the same acceptance criterion.
    return {
      mode: 'aql',
      aql,
      codeLetter: LETTERS[row]!,
      sampleSize: Math.ceil(lotSize),
      accept: c,
      reject: c + 1,
    };
  }
  return { mode: 'aql', aql, codeLetter: LETTERS[row]!, sampleSize: n, accept: c, reject: c + 1 };
}

export function fixedPlan(lotSize: number, sampleSize: number, accept: number): SamplingPlan {
  return {
    mode: 'fixed',
    aql: null,
    codeLetter: null,
    sampleSize: Math.min(sampleSize, Math.ceil(lotSize)),
    accept,
    reject: accept + 1,
  };
}

export function fullPlan(lotSize: number): SamplingPlan {
  return { mode: 'full', aql: null, codeLetter: null, sampleSize: Math.ceil(lotSize), accept: 0, reject: 1 };
}

/** The sampling a plan gives for a lot; null when the lot is not inspected (no plan, or skip). */
export function lotSampling(
  lotSize: number,
  plan: { mode: string; aql: number | null; sampleSize?: number | null; acceptNo?: number | null } | null,
): SamplingPlan | null {
  if (!plan || plan.mode === 'skip') return null;
  if (plan.mode === 'aql') return aqlPlan(lotSize, plan.aql!);
  if (plan.mode === 'fixed') return fixedPlan(lotSize, plan.sampleSize!, plan.acceptNo!);
  return fullPlan(lotSize);
}
