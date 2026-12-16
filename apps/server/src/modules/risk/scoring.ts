import type { EsgAnswer, EsgQuestion, RiskDimensionScore } from '@zaidentia/db';
import {
  ESG_RATINGS,
  ESG_SECTIONS,
  RISK_DIMENSION_WEIGHTS,
  RISK_DIMENSIONS,
  RISK_LEVEL_MIN,
  type RiskDimension,
  type RiskLevel,
  type RiskSeverity,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';

/**
 * Supplier risk scoring (ADR-0016). Every factor maps to 0–100 (higher is riskier) by fixed
 * bands so the result can be explained line by line; dimensions combine their factors and the
 * overall score combines the dimensions.
 */

const round1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number, digits = 1) => n.toLocaleString(intlLocale(), { maximumFractionDigits: digits });

export interface Factor {
  score: number;
  text: string;
}

/** Half the worst factor plus half the average: one bad factor shows, several bad ones more. */
export function combine(factors: Factor[]): RiskDimensionScore {
  if (!factors.length) return { score: null, drivers: [] };
  const max = Math.max(...factors.map((f) => f.score));
  const avg = factors.reduce((s, f) => s + f.score, 0) / factors.length;
  return { score: round1(0.5 * max + 0.5 * avg), drivers: drivers(factors) };
}

/** The worst factor decides. */
export function worst(factors: Factor[]): RiskDimensionScore {
  if (!factors.length) return { score: null, drivers: [] };
  return { score: Math.max(...factors.map((f) => f.score)), drivers: drivers(factors) };
}

function drivers(factors: Factor[]) {
  return [...factors].sort((a, b) => b.score - a.score).map((f) => `${f.text} (${f.score})`);
}

// ---------------------------------------------------------------- financial

export interface FinancialInput {
  fiscalYear: number;
  revenue: number | null;
  operatingProfit: number | null;
  totalLiabilities: number | null;
  totalAssets: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  creditRating: string | null;
}

export function financialFactors(latest: FinancialInput | null, prior: FinancialInput | null): Factor[] {
  if (!latest) return [];
  const out: Factor[] = [];
  const y = latest.fiscalYear;
  if (latest.totalLiabilities !== null && latest.totalAssets !== null) {
    const equity = latest.totalAssets - latest.totalLiabilities;
    if (equity <= 0) out.push({ score: 100, text: t`${y}년 자본잠식 (부채 ≥ 자산)` });
    else {
      const r = (latest.totalLiabilities / equity) * 100;
      out.push({
        score: r <= 100 ? 0 : r <= 200 ? 30 : r <= 400 ? 60 : 100,
        text: t`${y}년 부채비율 ${fmt(r, 0)}%`,
      });
    }
  }
  if (latest.currentAssets !== null && latest.currentLiabilities !== null && latest.currentLiabilities > 0) {
    const r = (latest.currentAssets / latest.currentLiabilities) * 100;
    out.push({
      score: r >= 150 ? 0 : r >= 100 ? 30 : r >= 70 ? 60 : 90,
      text: t`${y}년 유동비율 ${fmt(r, 0)}%`,
    });
  }
  if (latest.operatingProfit !== null && latest.revenue !== null && latest.revenue > 0) {
    const m = (latest.operatingProfit / latest.revenue) * 100;
    out.push({
      score: m >= 5 ? 0 : m >= 0 ? 30 : m >= -10 ? 70 : 100,
      text: t`${y}년 영업이익률 ${fmt(m)}%`,
    });
  }
  if (
    prior &&
    prior.fiscalYear === latest.fiscalYear - 1 &&
    latest.revenue !== null &&
    prior.revenue !== null &&
    prior.revenue > 0
  ) {
    const g = ((latest.revenue - prior.revenue) / prior.revenue) * 100;
    out.push({ score: g >= -10 ? 0 : g >= -30 ? 50 : 80, text: t`매출 증감 ${g >= 0 ? '+' : ''}${fmt(g)}%` });
  }
  if (latest.creditRating) {
    const r = latest.creditRating;
    const score = ['AAA', 'AA', 'A'].includes(r)
      ? 0
      : r === 'BBB'
        ? 20
        : r === 'BB'
          ? 50
          : r === 'B'
            ? 70
            : 100;
    out.push({ score, text: t`신용등급 ${r}` });
  }
  return out;
}

// ---------------------------------------------------------------- supply

export function supplyDimension(singleSourceItems: number, spendShare: number | null): RiskDimensionScore {
  const factors: Factor[] = [];
  const ss = singleSourceItems;
  factors.push({
    score: ss === 0 ? 0 : ss <= 2 ? 40 : ss <= 5 ? 60 : 80,
    text: ss ? t`단일 공급원 품목 ${ss}개` : t`단일 공급원 품목 없음`,
  });
  if (spendShare !== null) {
    factors.push({
      score: spendShare < 10 ? 0 : spendShare < 20 ? 30 : spendShare < 30 ? 50 : 70,
      text: t`최근 12개월 발주액 비중 ${fmt(spendShare)}%`,
    });
  }
  const dim = worst(factors);
  if (dim.score !== null && factors.length === 2 && factors.every((f) => f.score > 0)) {
    dim.score = Math.min(100, dim.score + 10);
    dim.drivers.push(t`단일 공급원과 발주 집중이 겹침 (+10)`);
  }
  return dim;
}

// ---------------------------------------------------------------- performance

export function performanceFactors(p: {
  otd: number | null;
  ppm: number | null;
  lar: number | null;
  grade: string | null;
  openNcrs: number;
}): Factor[] {
  const out: Factor[] = [];
  if (p.otd !== null)
    out.push({
      score: p.otd >= 95 ? 0 : p.otd >= 90 ? 30 : p.otd >= 80 ? 60 : 90,
      text: t`납기준수율 ${fmt(p.otd)}%`,
    });
  if (p.ppm !== null)
    out.push({
      score: p.ppm <= 500 ? 0 : p.ppm <= 2000 ? 30 : p.ppm <= 5000 ? 60 : 90,
      text: t`입고 불량 ${fmt(p.ppm, 0)} PPM`,
    });
  if (p.lar !== null)
    out.push({
      score: p.lar >= 98 ? 0 : p.lar >= 95 ? 30 : p.lar >= 90 ? 60 : 90,
      text: t`로트 합격률 ${fmt(p.lar)}%`,
    });
  const gradeScore: Record<string, number> = { A: 0, B: 10, C: 40, D: 70, E: 90 };
  if (p.grade && p.grade in gradeScore)
    out.push({ score: gradeScore[p.grade]!, text: t`평가 등급 ${p.grade}` });
  if (out.length || p.openNcrs > 0) {
    const n = p.openNcrs;
    out.push({ score: n === 0 ? 0 : n === 1 ? 30 : n <= 3 ? 60 : 90, text: t`미결 부적합(NCR) ${n}건` });
  }
  return out;
}

// ---------------------------------------------------------------- compliance

export function documentFactor(expired: string[], expiring: string[]): Factor | null {
  if (expired.length) return { score: 60, text: t`만료된 인증·서류: ${expired.join(', ')}` };
  if (expiring.length) return { score: 20, text: t`30일 내 만료: ${expiring.join(', ')}` };
  return null;
}

export function esgFactor(score: number | null, rating: string | null, overdue: boolean): Factor[] {
  const out: Factor[] = [];
  if (score !== null)
    out.push({
      score: score >= 80 ? 0 : score >= 60 ? 25 : score >= 40 ? 55 : 85,
      text: t`ESG 자가진단 ${fmt(score)}점${rating ? ` (${rating})` : ''}`,
    });
  if (overdue) out.push({ score: 60, text: t`ESG 자가진단 기한 내 미응답` });
  return out;
}

export interface SmelterSummary {
  metals: string[];
  smelters: Array<{ status: string }>;
}

export function mineralFactor(m: SmelterSummary | null): Factor | null {
  if (!m) return null;
  const t3g = m.metals.filter((x) => ['tin', 'tantalum', 'tungsten', 'gold'].includes(x));
  const bad = m.smelters.filter((s) => s.status === 'non_conformant').length;
  const unknown = m.smelters.filter((s) => s.status === 'unknown').length;
  if (bad) return { score: 80, text: t`분쟁광물 미참여·부적합 제련소 ${bad}곳` };
  if (t3g.length && !m.smelters.length) return { score: 50, text: t`3TG 사용하나 제련소 신고 없음` };
  if (unknown) return { score: 40, text: t`확인 불가 제련소 ${unknown}곳` };
  if (m.metals.length) return { score: 0, text: t`분쟁광물 제련소 모두 RMAP 적합·심사중` };
  return null;
}

// ---------------------------------------------------------------- events

const SEVERITY_SCORE: Record<RiskSeverity, number> = { critical: 100, high: 70, medium: 40, low: 15 };

export function eventsDimension(events: Array<{ code: string; title: string; severity: RiskSeverity }>) {
  if (!events.length) return { score: 0, drivers: [t`진행중인 리스크 이벤트 없음`] } as RiskDimensionScore;
  const sorted = [...events].sort((a, b) => SEVERITY_SCORE[b.severity] - SEVERITY_SCORE[a.severity]);
  const score = Math.min(100, SEVERITY_SCORE[sorted[0]!.severity] + 10 * (events.length - 1));
  return {
    score,
    drivers: sorted.map((e) => `${e.code} ${e.title} (${SEVERITY_SCORE[e.severity]})`),
  } as RiskDimensionScore;
}

// ---------------------------------------------------------------- overall

export function riskLevel(score: number): RiskLevel {
  if (score >= RISK_LEVEL_MIN.critical) return 'critical';
  if (score >= RISK_LEVEL_MIN.high) return 'high';
  if (score >= RISK_LEVEL_MIN.medium) return 'medium';
  return 'low';
}

/**
 * Weighted average of the dimensions that have data, but never more than 15 below the worst
 * dimension, so one critical area is not averaged away.
 */
export function overall(dims: Record<RiskDimension, RiskDimensionScore>): {
  score: number;
  level: RiskLevel;
} {
  let sum = 0;
  let weight = 0;
  let max = 0;
  for (const d of RISK_DIMENSIONS) {
    const s = dims[d].score;
    if (s === null) continue;
    sum += s * RISK_DIMENSION_WEIGHTS[d];
    weight += RISK_DIMENSION_WEIGHTS[d];
    max = Math.max(max, s);
  }
  if (!weight) return { score: 0, level: 'low' };
  const score = round1(Math.max(sum / weight, max - 15));
  return { score, level: riskLevel(score) };
}

// ---------------------------------------------------------------- ESG self-assessment

/** Points earned by one answer, or null when the question is unscored or unanswered. */
export function answerPoints(q: EsgQuestion, a: EsgAnswer | undefined): number | null {
  if (q.points <= 0) return null;
  const v = a?.value;
  if (v === null || v === undefined || v === '') return 0;
  if (q.type === 'yes_no') return (v === true) === q.yesIsGood ? q.points : 0;
  if (q.type === 'choice') return q.options?.find((o) => o.value === v)?.points ?? 0;
  return null;
}

export function esgRating(score: number): string {
  return ESG_RATINGS.find((r) => score >= r.min)?.rating ?? 'D';
}

/** 0–100 of the scored questions, overall and per section. */
export function scoreEsg(questions: EsgQuestion[], answers: Record<string, EsgAnswer>) {
  let earned = 0;
  let total = 0;
  const sections: Record<string, number | null> = {};
  for (const s of ESG_SECTIONS) {
    let e = 0;
    let sum = 0;
    for (const q of questions.filter((x) => x.section === s && x.points > 0)) {
      e += answerPoints(q, answers[q.key]) ?? 0;
      sum += q.points;
    }
    sections[s] = sum ? round1((e / sum) * 100) : null;
    earned += e;
    total += sum;
  }
  const score = total ? round1((earned / total) * 100) : 0;
  return { score, sections, rating: esgRating(score) };
}

/** Problems that keep a response from being submitted. */
export function esgMissing(
  questions: EsgQuestion[],
  answers: Record<string, EsgAnswer>,
  filesByKey: Map<string, number>,
): string[] {
  const out: string[] = [];
  for (const q of questions) {
    const v = answers[q.key]?.value;
    const empty = v === null || v === undefined || v === '';
    if (q.required && empty) {
      out.push(t`${q.key} 응답 필요`);
      continue;
    }
    const needsFile = q.evidence === 'required' || (q.evidence === 'on_yes' && v === true);
    if (needsFile && !filesByKey.get(q.key)) out.push(t`${q.key} 증빙 파일 필요`);
  }
  return out;
}

/** Normalises an answer to the question's type; throws a message for a wrong value. */
export function checkAnswer(q: EsgQuestion, a: EsgAnswer): EsgAnswer {
  const v = a.value;
  if (v === null || v === '') return { value: null, comment: a.comment ?? null };
  if (q.type === 'yes_no' && typeof v !== 'boolean') throw new Error(t`${q.key}: 예/아니오로 답하세요.`);
  if (q.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v)))
    throw new Error(t`${q.key}: 숫자로 답하세요.`);
  if (q.type === 'choice' && !q.options?.some((o) => o.value === v))
    throw new Error(t`${q.key}: 보기 중에서 고르세요.`);
  if (q.type === 'text' && typeof v !== 'string') throw new Error(t`${q.key}: 글로 답하세요.`);
  return { value: v, comment: a.comment ?? null };
}
