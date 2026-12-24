# ADR-0030: shadcn/ui components in MCP App views

## Status

Accepted. Supersedes the component part of ADR-0023 (the views now use the console's components, not look-alike CSS).

## Context

ADR-0023 gave the views the console's tokens, but every control was still hand-written CSS that imitated the
console's shadcn/ui components (`.btn`, `.input`, `.chip`, `.badge`, …). Over time the copies drifted, and new
controls were drawn from scratch:

- the multi-select list filters (added to replace radio-like filter chips) used platform check boxes, a text
  caret and their own panel, so they did not look like the rest of the product;
- their panel was absolutely positioned. Hosts (Claude, ChatGPT) size an inline view to the height of its
  document, which does not count absolutely positioned boxes, so near the end of a short view the panel was
  cut off by the host's frame. The E2E host used a fixed 900px frame and never showed it.

## Decision

- **The views use shadcn/ui**, the same set as the console (ADR-0020): new-york style on Radix UI primitives,
  Tailwind CSS v4, `class-variance-authority` and `lucide-react`. The components are copied into
  `apps/mcp-ui/src/components/ui` (button, badge, input/textarea/native select, label, card, table, checkbox,
  popover, select, separator, tabs, alert, skeleton), and the theme in `shared/styles.css` is the console's
  (`index.css`) token for token. Light or dark still follows the host: the bridge always sets `data-theme`,
  and Tailwind's `dark:` variant keys on it.
- **Shared building blocks** wrap them for the views: `Badge` (status tone), `Tag`, `Notice` (Alert), `Section`
  (Card), `Empty`, `Kpi`/`Kpis`, `Pager`, `ReasonConfirm` in `shared/ui.tsx`; `MultiSelect`, `FilterBar` and
  `SearchBox` in `shared/filters.tsx`.
- **List filters are shadcn's faceted filter**: a dashed outline button that shows the picked values as badges,
  and a popover of check boxes. The choice is applied when the popover closes, so ticking several boxes runs
  one search. View switches (e.g. BOM 구성 / 정전개 / 사용처) are Tabs, not chips.
- **Popovers reserve their room.** Popovers and selects always open below their trigger (no flipping: a short
  frame has no room above either), and while one is open the view pads the end of the page by as much as it
  sticks out (`lib/popover-room.ts`), so the host grows the frame to fit it. The E2E host now sizes its frame
  from the view's `size-changed` notifications like real hosts do, so a clipped popover shows up in tests.
- **Type scale.** The root font size stays at the browser's 16px, because Tailwind's sizes are rem-based: the
  views used to set 13px on `html`, which shrank `text-sm` to 11.4px, `text-xs` to 9.75px and every control
  with them. Body text is 14px, table cells 13px, secondary text and table headings 12px. Table text breaks
  only between words, and codes and dates stay on one line.
- **Cascade layers**: `theme, base, legacy, components, utilities, responsive`. The pre-shadcn stylesheet lives
  in `legacy.css` in the `legacy` layer, below the components' utilities, and keeps only layout rules (page,
  header, detail fields, charts and other view-specific drawings). The phone layout (ADR-0029) is its own
  `responsive` layer above the utilities, so table cards and touch sizes still win on a phone. The shadcn
  Table keeps the `table-wrap` class on its container, so the card layout needs no change in the views.

## Consequences

- One look across the console and the views, and new UI starts from a shadcn component instead of new CSS.
- Each single-file view grows by about 150 KB (Radix, the Tailwind output, icons): about 630 KB → 780 KB.
- Token changes are still made in three places (console `index.css`, the views' `styles.css`, the login theme),
  as ADR-0023 notes.
