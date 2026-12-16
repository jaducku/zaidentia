import type {
  EvaluationAdjustment,
  EvaluationArea,
  EvaluationCriterion,
  EvaluationGradeBand,
  EvaluationMetricValue,
} from '@zaidentia/db';
import { EVALUATION_AREA_LABELS, EVALUATION_AREAS } from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { DomainError } from '../../platform/errors.js';

/** A criterion an evaluator fills in (the rest are measured by the server). */
export const needsEvaluator = (c: EvaluationCriterion) =>
  c.method === 'rating' || (c.method === 'metric' && c.source === 'manual');

export interface ScoreEntry {
  evaluatorId: string;
  rating: number | null;
  value: number | null;
  na: boolean;
}

export interface CriterionResult {
  key: string;
  area: EvaluationArea;
  name: string;
  weight: number;
  method: 'rating' | 'metric';
  unit: string | null;
  /** Measured or (mean) entered value of a metric criterion. */
  value: number | null;
  valueDetail: string | null;
  /** Mean rating for rating criteria. */
  rating: number | null;
  /** 0–100. Null when not applicable or still missing. */
  score: number | null;
  na: boolean;
  origin: 'auto' | 'evaluators' | 'adjusted' | 'missing';
  /** Weighted points before scaling for N/A items: score × weight / 100. */
  points: number | null;
  entries: number;
}

export interface AreaResult {
  area: EvaluationArea;
  label: string;
  weight: number;
  /** 0–100 over the applicable criteria of the area. */
  score: number | null;
  points: number;
}

export interface ScorecardResult {
  criteria: CriterionResult[];
  areas: AreaResult[];
  /** 0–100, scaled over applicable weights. Null if nothing is scored yet. */
  total: number | null;
  grade: string | null;
  complete: boolean;
  missing: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function metricScore(c: EvaluationCriterion, value: number): number {
  for (const b of c.bands) {
    if (c.higherIsBetter ? value >= b.at : value <= b.at) return b.score;
  }
  return c.elseScore;
}

export function gradeFor(total: number | null, grades: EvaluationGradeBand[]) {
  if (total === null) return null;
  const sorted = [...grades].sort((a, b) => b.min - a.min);
  return sorted.find((g) => total >= g.min - 1e-9)?.grade ?? sorted.at(-1)?.grade ?? null;
}

export function computeScorecard(
  criteria: EvaluationCriterion[],
  grades: EvaluationGradeBand[],
  input: {
    entries: Map<string, ScoreEntry[]>;
    metrics: Record<string, EvaluationMetricValue>;
    adjustments: Record<string, EvaluationAdjustment>;
  },
): ScorecardResult {
  const results = criteria.map((c): CriterionResult => {
    const base = {
      key: c.key,
      area: c.area,
      name: c.name,
      weight: c.weight,
      method: c.method,
      unit: c.unit,
      value: null as number | null,
      valueDetail: null as string | null,
      rating: null as number | null,
      entries: 0,
    };
    let score: number | null = null;
    let na = false;
    let origin: CriterionResult['origin'] = 'missing';
    if (c.method === 'metric' && c.source && c.source !== 'manual') {
      const m = input.metrics[c.source];
      base.valueDetail = m?.detail ?? null;
      if (m && m.value !== null) {
        base.value = m.value;
        score = metricScore(c, m.value);
        origin = 'auto';
      } else if (m) {
        // Measured, but no data in the period (e.g. no RFx invitation): not applicable.
        na = true;
        origin = 'auto';
      }
    } else {
      const entries = input.entries.get(c.key) ?? [];
      base.entries = entries.length;
      const applicable = entries.filter((e) => !e.na);
      if (entries.length && !applicable.length) {
        na = true;
        origin = 'evaluators';
      } else if (c.method === 'rating') {
        const ratings = applicable.map((e) => e.rating).filter((r): r is number => r !== null);
        if (ratings.length) {
          base.rating = round2(ratings.reduce((a, b) => a + b, 0) / ratings.length);
          score = round2(base.rating * 20);
          origin = 'evaluators';
        }
      } else {
        const values = applicable.map((e) => e.value).filter((v): v is number => v !== null);
        if (values.length) {
          base.value = round2(values.reduce((a, b) => a + b, 0) / values.length);
          score = metricScore(c, base.value);
          origin = 'evaluators';
        }
      }
    }
    const adj = input.adjustments[c.key];
    if (adj) {
      score = adj.na ? null : adj.score;
      na = adj.na;
      origin = 'adjusted';
    }
    return {
      ...base,
      score,
      na,
      origin: score === null && !na ? 'missing' : origin,
      points: score === null ? null : round2((score * c.weight) / 100),
    };
  });

  const areas: AreaResult[] = EVALUATION_AREAS.filter((a) => criteria.some((c) => c.area === a)).map(
    (area) => {
      const rows = results.filter((r) => r.area === area);
      const scored = rows.filter((r) => r.score !== null);
      const w = scored.reduce((a, r) => a + r.weight, 0);
      return {
        area,
        label: EVALUATION_AREA_LABELS[area],
        weight: rows.filter((r) => !r.na).reduce((a, r) => a + r.weight, 0),
        score: w ? round2(scored.reduce((a, r) => a + r.score! * r.weight, 0) / w) : null,
        points: round2(scored.reduce((a, r) => a + r.points!, 0)),
      };
    },
  );

  const scored = results.filter((r) => r.score !== null);
  const weight = scored.reduce((a, r) => a + r.weight, 0);
  const total = weight ? round2(scored.reduce((a, r) => a + r.score! * r.weight, 0) / weight) : null;
  const missing = results.filter((r) => r.origin === 'missing').map((r) => r.key);
  return {
    criteria: results,
    areas,
    total,
    grade: gradeFor(total, grades),
    complete: missing.length === 0,
    missing,
  };
}

/** Checks a sheet before it is saved: keys, weights, metric sources, grade bands. */
export function validateSheet(
  criteria: EvaluationCriterion[],
  grades: EvaluationGradeBand[],
  carGrades: string[],
) {
  const fail = (m: string) => {
    throw new DomainError('VALIDATION', m);
  };
  const keys = new Set<string>();
  for (const c of criteria) {
    if (keys.has(c.key)) fail(t`평가 항목 키가 중복됩니다: ${c.key}`);
    keys.add(c.key);
    if (c.method === 'rating' && c.source) fail(t`${c.key}: 5점 척도 항목에는 source를 쓰지 않습니다`);
  }
  const sum = criteria.reduce((a, c) => a + c.weight, 0);
  if (Math.abs(sum - 100) > 0.01) fail(t`배점 합계가 100이어야 합니다 (현재 ${round2(sum)})`);
  const names = new Set<string>();
  for (const g of grades) {
    if (names.has(g.grade)) fail(t`등급이 중복됩니다: ${g.grade}`);
    names.add(g.grade);
  }
  if (!grades.some((g) => g.min === 0)) fail(t`0점부터 시작하는 가장 낮은 등급이 필요합니다`);
  if (new Set(grades.map((g) => g.min)).size !== grades.length) fail(t`등급 하한 점수가 겹칩니다`);
  for (const g of carGrades) if (!names.has(g)) fail(t`CAR 대상 등급이 등급표에 없습니다: ${g}`);
}

/** Sorted best-first; equal totals share a rank (1, 2, 2, 4). */
export function ranks(totals: Array<{ id: string; total: number | null }>): Map<string, number> {
  const sorted = totals.filter((x) => x.total !== null).sort((a, b) => b.total! - a.total!);
  const out = new Map<string, number>();
  sorted.forEach((x, i) => {
    const prev = sorted[i - 1];
    out.set(x.id, prev && prev.total === x.total ? out.get(prev.id)! : i + 1);
  });
  return out;
}
