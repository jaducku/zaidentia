/**
 * Phones: a data table with many columns cannot fit, so `styles.css` lays each row out as a card
 * when the view is narrow. This marks the tables that do that (`data-cards`) and copies every
 * column heading onto its cells (`data-label`), which the card shows next to the value.
 *
 * It works on the rendered DOM, so views keep writing plain `<table>` markup.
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
  for (const table of document.querySelectorAll('table')) label(table);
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
