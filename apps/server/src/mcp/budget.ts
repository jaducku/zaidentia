/**
 * Context budgets (ADR-0032). The server has no tokenizer, so sizes are estimated from the
 * kinds of characters in a text. The weights were fitted against the Gemma SentencePiece
 * vocabulary on this server's own output in both languages (140 result texts, 480 tool
 * listings): a text of 400 tokens or more comes out within about 7% either way, and a whole
 * tool list within 1%. Good enough to keep a result inside a budget and to watch the tool
 * list grow; not for billing.
 */
const WEIGHT = {
  /** Hangul and other wide characters. */
  wide: 0.8,
  /** Digits are tokens of their own, and so is most of what stands next to them. */
  digit: 1.25,
  /** A letter inside an id or a code (a run that has a digit). */
  codeLetter: 0.5,
  /** A word of letters only costs about one token whatever its length. */
  word: 1.05,
  wordLetter: 0.02,
  /** Punctuation and symbols. */
  other: 0.7,
  /** A line break, with the indentation or bullet that follows it. */
  line: 2.9,
} as const;

function estimate(text: string): number {
  let wide = 0;
  let digits = 0;
  let codeLetters = 0;
  let words = 0;
  let wordLetters = 0;
  let other = 0;
  let lines = 0;
  let run = 0;
  let runDigits = 0;
  const endRun = () => {
    if (runDigits) {
      digits += runDigits;
      codeLetters += run - runDigits;
    } else {
      words++;
      wordLetters += run;
    }
    run = 0;
    runDigits = 0;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const digit = c >= 48 && c <= 57;
    if (digit || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      run++;
      if (digit) runDigits++;
      continue;
    }
    if (run) endRun();
    if (c === 10) lines++;
    // Spaces and quotes join the token next to them.
    else if (c === 32 || (c >= 9 && c <= 13) || c === 34) continue;
    else if (c >= 0x1100) wide++;
    else other++;
  }
  if (run) endRun();
  return (
    wide * WEIGHT.wide +
    digits * WEIGHT.digit +
    codeLetters * WEIGHT.codeLetter +
    words * WEIGHT.word +
    wordLetters * WEIGHT.wordLetter +
    other * WEIGHT.other +
    lines * WEIGHT.line
  );
}

export function estimateTokens(text: string): number {
  return Math.ceil(estimate(text));
}

/**
 * A page of a list on a compact connection, in tokens. A row costs 50 to 200 (names, codes,
 * a UUID), so this is five to fifteen rows; a list that needs more is sent in smaller pages.
 */
export const COMPACT_LIST_TOKENS = 800;

/**
 * One record on a compact connection (a contract, a quote comparison, a scorecard). It cannot
 * be paged, so it gets more room than a list page before its middle is left out.
 */
export const COMPACT_RECORD_TOKENS = 1500;

/** How much of `text` fits in `budget`, counted in lines: 0 to 1. Used to pick a smaller page. */
export function shareThatFits(text: string, budget: number): number {
  const lines = text.split('\n');
  let used = 0;
  let kept = 0;
  for (const line of lines) {
    used += estimate(line) + WEIGHT.line;
    if (used > budget) break;
    kept++;
  }
  return kept / lines.length;
}

/** One page of a list as a tool returned it. */
export interface ListPage {
  text: string;
  /** Rows the page holds, where the result says so. */
  rows?: number;
}

/**
 * For a list page whose text is over `room`: a smaller page that starts at the same row, so
 * that the pages after it continue without a gap. `read` fetches a page of the list.
 *
 * Returns the first page that fits. When none does (a single row longer than the room), the
 * smallest page read is returned all the same: its rows are all there and the next page
 * follows it, which cannot be said of the larger page once its text is cut. `undefined` means
 * the list cannot be made smaller: one row, or a page size that does not shape the text.
 */
export async function smallerPage(
  first: ListPage,
  page: number,
  pageSize: number,
  room: number,
  read: (page: number, pageSize: number) => Promise<ListPage>,
): Promise<{ text: string; page: number; pageSize: number } | undefined> {
  const offset = (page - 1) * pageSize;
  // Where the result does not count its rows: a row takes a line at least.
  const rowsOf = (of: ListPage, size: number) => Math.min(of.rows ?? of.text.split('\n').length, size);
  let rows = rowsOf(first, pageSize);
  let text = first.text;
  let best: { text: string; page: number; pageSize: number } | undefined;
  let unchanged = 0;
  for (let attempt = 0; attempt < 5 && rows > 1 && unchanged < 3; attempt++) {
    let size = Math.max(1, Math.min(rows - 1, Math.floor(rows * shareThatFits(text, room))));
    // The smaller pages must start where the page asked for starts.
    while (offset % size) size--;
    const smaller = await read(offset / size + 1, size);
    rows = rowsOf(smaller, size);
    // Not shorter: the page held no more rows than this, or the size does not shape the text.
    if (estimate(smaller.text) >= estimate(text)) {
      unchanged++;
      continue;
    }
    text = smaller.text;
    best = { text, page: offset / size + 1, pageSize: size };
    if (estimate(text) <= room) break;
  }
  return best;
}

/**
 * The page size to go on with after a page of `rows` rows: as many as `room` holds at the cost
 * the rows of this page had, where the row after it (`nextOffset`) is the first of such a page.
 * A smaller page has to start where the page asked for started, which can leave a size of 1;
 * this is how a list read that way gets back to full pages. Never less than `pageSize`.
 */
export function nextPageSize(
  text: string,
  rows: number,
  nextOffset: number,
  pageSize: number,
  room: number,
): number {
  if (rows < 1) return pageSize;
  // Every paged tool takes at least 100 rows a page; a row of this server's lists costs 20 tokens or more.
  const fits = Math.min(50, Math.floor((room * 0.9) / (estimate(text) / rows)));
  for (let size = fits; size > pageSize; size--) if (nextOffset % size === 0) return size;
  return pageSize;
}

/** The longest `name=value` a result line ends a part with: a name and a UUID. */
const VALUE_LENGTH = 64;

/** The start of `line` that fits in `room`, ending between two of its parts where one is near. */
function startOf(line: string, room: number): string {
  if (room < 12) return '';
  let low = 0;
  let high = line.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimate(line.slice(0, mid)) <= room - 1) low = mid;
    else high = mid - 1;
  }
  let end = low;
  if (end < line.length) {
    // Not inside a value: half an id would be passed on as if it were one. Only as far back as
    // a value is long: prose without spaces (Korean, Japanese) would lose all but its first word.
    const space = line.lastIndexOf(' ', end);
    if (space > 0 && end - space <= VALUE_LENGTH) end = space;
    // Not between the two halves of a character outside the basic plane.
    const last = line.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
  }
  const kept = line.slice(0, end).replace(/[\s,;:·]+$/u, '');
  return kept ? `${kept}…` : '';
}

/**
 * Cuts a text to `budget` by leaving out its middle. The head has the summary and the first
 * rows, the tail the totals and the state lines many results end with. `note` is the line
 * that takes the place of what was left out (`omitted` whole lines; 0 when only one long
 * line was shortened), so the model knows it did not see everything.
 */
export function cutMiddle(text: string, budget: number, note: (omitted: number) => string): string {
  if (estimate(text) <= budget) return text;
  const lines = text.split('\n');
  const room = budget - estimate(note(lines.length)) - WEIGHT.line;
  const cost = (line: string) => estimate(line) + WEIGHT.line;

  const tail: string[] = [];
  let tailUsed = 0;
  for (let i = lines.length - 1; i > 0; i--) {
    const next = cost(lines[i]!);
    if (tailUsed + next > room * 0.3) break;
    tail.unshift(lines[i]!);
    tailUsed += next;
  }

  const head: string[] = [];
  let used = tailUsed;
  let shortened = false;
  const end = lines.length - tail.length;
  for (let i = 0; i < end; i++) {
    const line = lines[i]!;
    if (used + cost(line) > room) {
      // A line that does not fit whole still says more than nothing: keep its start.
      const start = startOf(line, room - used - WEIGHT.line);
      if (start) {
        head.push(start);
        shortened = true;
      }
      break;
    }
    head.push(line);
    used += cost(line);
  }
  const omitted = lines.length - head.length - tail.length;
  if (!omitted && !shortened) return text;
  return [...head, note(omitted), ...tail].join('\n');
}
