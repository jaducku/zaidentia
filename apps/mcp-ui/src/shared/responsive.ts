import { t } from '@zaidentia/shared/i18n';

/**
 * Phones: a data table with many columns cannot fit, so `styles.css` lays each row out as a card
 * when the view is narrow. This marks the tables that do that (`data-cards`) and copies every
 * column heading onto its cells (`data-label`), which the card shows next to the value.
 *
 * Cards make a list long, so a long one starts with its first rows and shows the rest in steps:
 * when the reader scrolls to the end of the list, or taps the "more" button put there (ADR-0029).
 *
 * It works on the rendered DOM, so views keep writing plain `<table>` markup. Above the phone
 * breakpoint the stylesheet ignores all of it.
 */

/** Below this many columns a table still reads fine as a table on a phone. */
const MIN_COLUMNS = 4;

/** Tables whose columns are the point (comparison matrix, score sheet): they scroll sideways instead. */
const KEEP_AS_TABLE = '.matrix, .sheet';

function setAttr(el: Element, name: string, value: string | null) {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

/** Rows a long card list starts with, and how many each step adds. */
const FIRST_ROWS = 8;
const MORE_ROWS = 12;
/** A list only this much longer than the start is shown whole. */
const SHORT_REST = 3;

/** What is on show per table: the row limit and the list it belongs to (its first row). */
const shown = new WeakMap<HTMLTableElement, { limit: number; first: Element | undefined }>();
const moreButtons = new WeakMap<HTMLTableElement, HTMLButtonElement>();

/** Shows the next rows when the end of a list scrolls into the reader's sight. */
const inSight =
  typeof IntersectionObserver === 'undefined'
    ? null
    : new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) (entry.target as HTMLButtonElement).click();
        }
      });

function showMore(table: HTMLTableElement) {
  const state = shown.get(table);
  if (!state) return;
  state.limit += MORE_ROWS;
  paginate(table);
  // The button may still be in sight under the new rows: observing it again reports that.
  const button = moreButtons.get(table);
  if (button?.isConnected && inSight) {
    inSight.unobserve(button);
    inSight.observe(button);
  }
}

function removeMore(table: HTMLTableElement) {
  const button = moreButtons.get(table);
  if (!button) return;
  inSight?.unobserve(button);
  button.remove();
  moreButtons.delete(table);
}

/** Hides the rows of a card table past its limit and keeps the "more" button under it. */
function paginate(table: HTMLTableElement) {
  const rows = [...table.tBodies].flatMap((body) => [...body.rows]);
  let state = shown.get(table);
  // Other rows than last time (a new search, another page): start from the top again.
  if (!state || state.first !== rows[0]) {
    state = { limit: FIRST_ROWS, first: rows[0] };
    shown.set(table, state);
  }
  const cards = table.hasAttribute('data-cards');
  const limit = cards && rows.length > state.limit + SHORT_REST ? state.limit : rows.length;
  rows.forEach((row, i) => {
    setAttr(row, 'data-rest', i >= limit ? '' : null);
  });

  const rest = rows.length - limit;
  if (rest <= 0) {
    removeMore(table);
    return;
  }
  let button = moreButtons.get(table);
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'more-rows';
    button.addEventListener('click', () => showMore(table));
    moreButtons.set(table, button);
  }
  // React owns the table's parent: the button goes right after the table and nothing else moves.
  if (table.nextSibling !== button) table.after(button);
  const text = t`${Math.min(rest, MORE_ROWS)}건 더 보기`;
  if (button.textContent !== text) button.textContent = text;
  inSight?.observe(button);
}

function label(table: HTMLTableElement) {
  const head = table.tHead?.rows[table.tHead.rows.length - 1];
  const headings: Array<{ text: string; narrow: boolean }> = [];
  for (const th of head?.cells ?? []) {
    const text = th.textContent?.trim() ?? '';
    // A row number, a figure or an unnamed action column does not name the row.
    const narrow = text === '' || text === '#' || th.classList.contains('num');
    for (let i = 0; i < th.colSpan; i++) headings.push({ text, narrow });
  }

  const cards = headings.length >= MIN_COLUMNS && !table.matches(KEEP_AS_TABLE);
  setAttr(table, 'data-cards', cards ? '' : null);
  if (!cards) return;

  // The card's heading line: the first column that names the row, else the first column.
  const title = Math.max(
    0,
    headings.findIndex((h) => !h.narrow),
  );
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      let col = 0;
      for (const cell of row.cells) {
        const spans = cell.colSpan > 1;
        const isTitle = !spans && col === title;
        setAttr(cell, 'data-title', isTitle ? '' : null);
        setAttr(cell, 'data-label', spans || isTitle ? null : headings[col]?.text || null);
        col += cell.colSpan;
      }
    }
  }
}

function labelAll() {
  const tables = new Set(document.querySelectorAll('table'));
  for (const table of tables) {
    label(table);
    paginate(table);
  }
  // A "more" button whose table React removed.
  for (const button of document.querySelectorAll('button.more-rows')) {
    const table = button.previousElementSibling;
    if (!(table instanceof HTMLTableElement) || moreButtons.get(table) !== button) button.remove();
  }
}

/** Keeps every table in the document labelled as the view re-renders. Returns the stop function. */
export function watchTables(): () => void {
  labelAll();
  // Runs after each React commit and before paint. Attributes are not observed, so the labels
  // written here never re-trigger it.
  const observer = new MutationObserver(labelAll);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}
