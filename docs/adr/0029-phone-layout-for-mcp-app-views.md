# ADR-0029: Phone layout for MCP App views

## Status

Accepted

## Context

MCP App views are the only business UI (ADR-0001), and people also open them in the Claude and ChatGPT mobile apps. There the host gives a view about 360px of width.

The views were written for a desktop chat (about 800px). On a phone:

- data tables kept all their columns. Because the stylesheet lets text break anywhere, each column shrank to one or two characters per line and the rows became unreadable;
- the action buttons beside a title squeezed the title into a narrow column;
- a few layouts with fixed column widths (risk dimensions, the to-do list, the inbox) cut their text off, and two analytics tables made the whole view scroll sideways;
- buttons and filter chips were 28–32px high, and fields used 13px text, which makes iOS zoom the page when a field gets focus.

The 18 views hold 86 tables, all written as plain `<table>` markup.

## Decision

Views are responsive. One breakpoint, `max-width: 640px`, in `apps/mcp-ui/src/shared/styles.css` covers every view; a view runs in the host's iframe, so the media query measures the width the host gives it.

- **Tables become cards.** `apps/mcp-ui/src/shared/responsive.ts` watches the rendered DOM. A table with four or more columns gets `data-cards`, and each cell gets its column heading as `data-label`. Under the breakpoint the stylesheet shows each row as a card: the first column that names the row is the heading line, and every other cell is a "heading, value" line. Views keep writing plain tables, and none of the 86 tables changed.
- **Tables whose columns are the point stay tables.** The RFx comparison matrix (`.matrix`) and the evaluation score sheet (`.sheet`) scroll sideways inside their frame, with the first column pinned. Tables with up to three columns also stay tables.
- **Detail fields** (`.grid > .field`) become label/value rows, the same shape as a card line.
- **Headers wrap.** The title keeps its line, and a group of actions that does not fit moves below it.
- **Touch sizes** apply under the breakpoint and on any coarse pointer: buttons at least 38px high, chips 34px, fields 40px with 16px text.
- The E2E suite opens every view in a 360px host and fails if the view scrolls sideways. It also checks that a table is cards on a phone and a table on desktop (ADR-0026).

Above the breakpoint nothing changes.

## Consequences

- A list is longer on a phone: a row with six columns takes about six lines. This is accepted; a readable long list is better than an unreadable short one.
- The card layout depends on the labelling script. Without it a table stays a table, which is the old behaviour.
- A table's first naming column becomes the card heading. A new table should put the column that identifies the row first (after a row number or figure column, which are skipped).
- A new layout with fixed column widths needs its own rule under the breakpoint. The 360px E2E test catches sideways overflow, but not text that is only cramped.
