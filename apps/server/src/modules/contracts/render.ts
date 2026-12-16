import { createHash } from 'node:crypto';
import type { ContractClauseContent, ContractVersionContent } from '@zaidentia/db';
import { CONTRACT_KIND_LABELS, type ContractKind } from '@zaidentia/shared';
import { intlLocale, localized, t } from '@zaidentia/shared/i18n';

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_.\-가-힣]+)\s*\}\}/g;

type Header = ContractVersionContent['header'];

/** A date as people read it in the current locale (`2026년 1월 5일`, `January 5, 2026`). */
export function koDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString(intlLocale(), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

const money = (n: number) => n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });

/** Values the `{{...}}` placeholders resolve to. Missing or empty values stay unresolved. */
export function placeholderValues(h: Header, variables: Record<string, string>, code: string) {
  const values: Record<string, string | null> = {
    'buyer.name': h.buyerName,
    'supplier.name': h.supplierName,
    'supplier.bizRegNo': h.supplierBizRegNo,
    'supplier.ceo': h.supplierCeo,
    'contract.code': code,
    'contract.title': h.title,
    'contract.kind': CONTRACT_KIND_LABELS[h.kind as ContractKind] ?? h.kind,
    'contract.startDate': koDate(h.startDate),
    'contract.endDate': h.endDate ? koDate(h.endDate) : t`해지 시`,
    'contract.amount': h.amount !== null ? `${money(h.amount)} ${h.currency}` : null,
    'contract.currency': h.currency,
    'contract.paymentTerms': h.paymentTerms,
    'contract.deliveryTerms': h.deliveryTerms,
    'contract.noticeDays': String(h.noticeDays),
    'contract.renewalMonths': h.renewalMonths !== null ? String(h.renewalMonths) : null,
    'contract.renewalText':
      h.endDate === null
        ? t`어느 당사자든 상대방에게 서면으로 통지하여 본 계약을 끝낼 수 있다.`
        : h.autoRenew && h.renewalMonths
          ? t`기간 만료 ${h.noticeDays}일 전까지 어느 당사자도 서면으로 갱신 거절을 통지하지 않으면 본 계약은 같은 조건으로 ${h.renewalMonths}개월씩 연장된다.`
          : t`기간이 끝나면 본 계약은 종료되며, 갱신하려면 새로 계약을 맺는다.`,
  };
  for (const [k, v] of Object.entries(variables)) values[`var.${k}`] = v;
  return values;
}

/** Fills placeholders; returns the text and the names that had no value. */
export function fill(raw: string, values: Record<string, string | null>) {
  const missing = new Set<string>();
  const text = raw.replace(PLACEHOLDER, (whole, name: string) => {
    const v = values[name];
    if (v === undefined || v === null || v.trim() === '') {
      missing.add(name);
      return whole;
    }
    return v;
  });
  return { text, missing: [...missing] };
}

export function renderClauses(
  clauses: Array<Omit<ContractClauseContent, 'text'>>,
  values: Record<string, string | null>,
) {
  const missing = new Set<string>();
  const out = clauses.map((c) => {
    const r = fill(c.raw, values);
    for (const m of r.missing) missing.add(m);
    return { ...c, text: r.text };
  });
  return { clauses: out, missing: [...missing] };
}

/** Placeholders still unresolved in a rendered version. */
export function unresolved(content: ContractVersionContent) {
  const names = new Set<string>();
  for (const c of content.clauses) {
    for (const m of c.text.matchAll(PLACEHOLDER)) names.add(m[1]!);
  }
  return [...names];
}

/** What the parties sign: header and clause texts in order (not the raw templates). */
export function contentHash(content: ContractVersionContent) {
  const canonical = {
    header: Object.fromEntries(Object.entries(content.header).sort(([a], [b]) => a.localeCompare(b))),
    clauses: content.clauses.map((c) => ({ key: c.key, title: c.title, text: c.text })),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export const HEADER_LABELS: Record<keyof Header, string> = localized({
  title: '계약명',
  kind: '계약 유형',
  buyerName: '발주사',
  supplierName: '협력사',
  supplierBizRegNo: '사업자등록번호',
  supplierCeo: '대표자',
  startDate: '시작일',
  endDate: '종료일',
  autoRenew: '자동 갱신',
  renewalMonths: '갱신 기간(개월)',
  noticeDays: '통지 기한(일)',
  amount: '계약 금액',
  currency: '통화',
  paymentTerms: '지급 조건',
  deliveryTerms: '납품 조건',
});

export type LineDiff = Array<{ op: 'same' | 'add' | 'del'; text: string }>;

/** Line-level diff (LCS); clause texts are short, so the quadratic table is fine. */
export function lineDiff(a: string, b: string): LineDiff {
  const x = a.split('\n');
  const y = b.split('\n');
  const n = x.length;
  const m = y.length;
  const tbl: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      tbl[i]![j] = x[i] === y[j] ? tbl[i + 1]![j + 1]! + 1 : Math.max(tbl[i + 1]![j]!, tbl[i]![j + 1]!);
    }
  }
  const out: LineDiff = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ op: 'same', text: x[i]! });
      i++;
      j++;
    } else if (tbl[i + 1]![j]! >= tbl[i]![j + 1]!) {
      out.push({ op: 'del', text: x[i++]! });
    } else {
      out.push({ op: 'add', text: y[j++]! });
    }
  }
  while (i < n) out.push({ op: 'del', text: x[i++]! });
  while (j < m) out.push({ op: 'add', text: y[j++]! });
  return out;
}

export interface ContractDiff {
  header: Array<{ field: string; label: string; from: unknown; to: unknown }>;
  clauses: Array<{
    key: string;
    change: 'added' | 'removed' | 'changed' | 'moved' | 'same';
    title: string;
    fromNo: number | null;
    toNo: number | null;
    titleFrom?: string;
    lines?: LineDiff;
  }>;
  summary: { added: number; removed: number; changed: number; moved: number };
}

export function diffContents(a: ContractVersionContent, b: ContractVersionContent): ContractDiff {
  const header = (Object.keys(HEADER_LABELS) as Array<keyof Header>)
    .filter((k) => JSON.stringify(a.header[k]) !== JSON.stringify(b.header[k]))
    .map((k) => ({ field: k, label: HEADER_LABELS[k], from: a.header[k], to: b.header[k] }));
  const aIdx = new Map(a.clauses.map((c, i) => [c.key, i]));
  const bIdx = new Map(b.clauses.map((c, i) => [c.key, i]));
  // Order changes are judged on the clauses both versions share.
  const sharedA = a.clauses.filter((c) => bIdx.has(c.key)).map((c) => c.key);
  const sharedB = b.clauses.filter((c) => aIdx.has(c.key)).map((c) => c.key);
  const sharedPos = new Map(sharedA.map((k, i) => [k, i]));
  const clauses: ContractDiff['clauses'] = [];
  for (const [i, c] of b.clauses.entries()) {
    const ai = aIdx.get(c.key);
    if (ai === undefined) {
      clauses.push({
        key: c.key,
        change: 'added',
        title: c.title,
        fromNo: null,
        toNo: i + 1,
        lines: lineDiff('', c.text).filter((l) => l.text !== ''),
      });
      continue;
    }
    const old = a.clauses[ai]!;
    const textChanged = old.text !== c.text || old.title !== c.title;
    const moved = sharedPos.get(c.key) !== sharedB.indexOf(c.key);
    clauses.push({
      key: c.key,
      change: textChanged ? 'changed' : moved ? 'moved' : 'same',
      title: c.title,
      fromNo: ai + 1,
      toNo: i + 1,
      ...(old.title !== c.title ? { titleFrom: old.title } : {}),
      ...(old.text !== c.text ? { lines: lineDiff(old.text, c.text) } : {}),
    });
  }
  for (const [i, c] of a.clauses.entries()) {
    if (!bIdx.has(c.key)) {
      clauses.push({
        key: c.key,
        change: 'removed',
        title: c.title,
        fromNo: i + 1,
        toNo: null,
        lines: lineDiff(c.text, '').filter((l) => l.text !== ''),
      });
    }
  }
  const n = (k: string) => clauses.filter((c) => c.change === k).length;
  return {
    header,
    clauses,
    summary: { added: n('added'), removed: n('removed'), changed: n('changed'), moved: n('moved') },
  };
}
