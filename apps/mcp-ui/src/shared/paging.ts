/**
 * Phones: a paged list grows downward instead of flipping pages (ADR-0029). The pager asks for
 * the next page with `requestAppend()`, and the bridge joins that page to the rows already on
 * screen when the view stores it. Views keep calling their list tool and `setData` as before.
 */

interface PageLike {
  items: unknown[];
  page: number;
}

let appendRequested = false;

/** The pager's "more" button: the next page the view stores is added to the list, not swapped in. */
export function requestAppend() {
  appendRequested = true;
}

/** Drops a request that was not used (the call failed). */
export function cancelAppend() {
  appendRequested = false;
}

/** Reads and clears the request. */
export function takeAppend(): boolean {
  const requested = appendRequested;
  appendRequested = false;
  return requested;
}

/** A list result keeps its page either at the top level or under `page`. */
function pageOf(
  data: unknown,
): { holder: Record<string, unknown>; key: 'page' | null; page: PageLike } | null {
  if (!data || typeof data !== 'object') return null;
  const root = data as Record<string, unknown>;
  const isPage = (v: unknown): v is PageLike =>
    !!v &&
    typeof v === 'object' &&
    Array.isArray((v as PageLike).items) &&
    typeof (v as PageLike).page === 'number';
  if (isPage(root)) return { holder: root, key: null, page: root };
  if (isPage(root.page)) return { holder: root, key: 'page', page: root.page };
  return null;
}

const idOf = (row: unknown) => (row && typeof row === 'object' ? (row as { id?: unknown }).id : undefined);

/**
 * `next` with the rows of `prev` in front, when `next` is the page that follows `prev` in the
 * same list. Otherwise `next` unchanged. A row that moved onto the new page is not repeated.
 */
export function appendPage<T>(prev: T, next: T): T {
  const a = pageOf(prev);
  const b = pageOf(next);
  if (!a || !b || a.key !== b.key) return next;
  if ((a.holder.kind ?? null) !== (b.holder.kind ?? null)) return next;
  if (b.page.page !== a.page.page + 1) return next;

  const seen = new Set<unknown>(a.page.items.map(idOf).filter((id) => id !== undefined));
  const items = [...a.page.items, ...b.page.items.filter((row) => !seen.has(idOf(row)))];
  const merged = b.key === null ? { ...b.holder, items } : { ...b.holder, page: { ...b.page, items } };
  return merged as T;
}
