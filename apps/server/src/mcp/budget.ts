import { t } from '@zaidentia/shared/i18n';

/**
 * Context budgets (ADR-0032). The server has no tokenizer, so sizes are estimated from the
 * kinds of characters in a text. The weights were fitted against the Gemma SentencePiece
 * vocabulary on this server's own output: a tool list comes out within about 1%, descriptions
 * and instructions within 10%, and result rows full of codes, dates and amounts about 15% low.
 * Good enough to keep a result inside a budget and to watch the tool list grow; not for billing.
 */
export function estimateTokens(text: string): number {
  let wide = 0;
  let code = 0;
  let word = 0;
  let other = 0;
  let run = 0;
  let runHasDigit = false;
  // A run of letters and digits: a word costs little per letter, a code or id about one token each.
  const endRun = () => {
    if (runHasDigit) code += run;
    else word += run;
    run = 0;
    runHasDigit = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const digit = c >= 48 && c <= 57;
    if (digit || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      run++;
      if (digit) runHasDigit = true;
      continue;
    }
    if (run) endRun();
    // Spaces and quotes join the token next to them.
    if (c === 32 || (c >= 9 && c <= 13) || c === 34) continue;
    if (c >= 0x1100) wide++;
    else other++;
  }
  if (run) endRun();
  return Math.ceil(wide * 0.8 + code + word * 0.22 + other * 0.6);
}

/**
 * Result text a compact connection returns, in estimated tokens (about 800 real ones, since
 * rows run low). A list row costs 40 to 170 tokens here (names, codes, a UUID), so this keeps
 * roughly the first 5 to 15 rows; a 16K window then holds about ten tool results before the
 * host has to summarize.
 */
export const COMPACT_TEXT_TOKENS = 700;

/**
 * Cuts a result text to `budget` at a line break and says how much was left out, so the
 * model asks for less instead of assuming it saw everything. The first line (the summary
 * with the totals) always stays.
 */
export function fitText(text: string, budget: number, onScreen: boolean): string {
  if (estimateTokens(text) <= budget) return text;
  const lines = text.split('\n');
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = estimateTokens(line) + 1;
    if (kept.length && used + cost > budget) break;
    kept.push(line);
    used += cost;
  }
  if (used > budget) {
    // One very long first line: cut it by characters, in proportion.
    const first = kept[0]!;
    kept[0] = `${first.slice(0, Math.max(1, Math.floor((first.length * budget) / used)))}…`;
  }
  const omitted = lines.length - kept.length;
  const cut = omitted ? t`… 이 뒤 ${omitted}줄은 줄였습니다.` : t`… 뒷부분은 줄였습니다.`;
  const advice = onScreen
    ? t`전체 내용은 화면에 표시됩니다. 더 필요하면 조건을 좁혀 다시 조회하세요.`
    : t`더 필요하면 조건을 좁히거나 다음 페이지를 조회하세요.`;
  return `${kept.join('\n')}\n${cut} ${advice}`;
}
