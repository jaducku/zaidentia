# ADR-0025: Console zinc theme, sidebar drawer and card tool catalog

## Status

Accepted. Amends the console theme in ADR-0020.

## Context

The admin console used zinc neutrals with a blue primary (ADR-0020). Administrators asked for a calmer, zinc-based look, a menu that can get out of the way, and a tool catalog that shows what each tool takes as input. The catalog was a table per group: it showed names and usage but not a tool's parameters, MCP App wiring or hints.

## Decision

- **Zinc base.** The console theme follows shadcn/ui's zinc palette. The primary is zinc-900 in light mode and zinc-200 in dark mode, and the page background is zinc-50. Blue remains only for info badges and links. Status and chart colours are unchanged.
- **Sidebar drawer.** One toggle in the header (also Ctrl/⌘+B):
  - on desktop it collapses the sidebar to a 60px icon rail; the choice is kept in `localStorage`;
  - on small screens it opens the same menu as a slide-in drawer (a Radix dialog), replacing the old dropdown menu.
- **Card hover.** Every card lifts 2px and gets a deeper shadow and a stronger border on hover. The lift is skipped when the user prefers reduced motion.
- **Card tool catalog.**
  - Tools are cards, filtered by search, type (조회/변경/입력 화면) and group.
  - Clicking a card flips it over in 3D while it grows into a centred panel.
  - The back shows the full description, attributes (permission, result view URI, visibility, input form, MCP hints, 7-day usage) and the parameter list.
  - Esc, the close button or the backdrop flips it back. With reduced motion the panel fades instead of flipping.
- **Tool detail API.** `GET /console/api/mcp/tools/:name` (`admin:mcp`) returns the view, resource URI, visibility, annotations and parameters. The parameters come from the tool's Zod input via `z.toJSONSchema`: name, Korean label, type, required, nullable, default, enum values, and one level of nested fields.

## Consequences

- The console no longer shares the blue accent of the MCP views and the login page (ADR-0023). It is the operators' tool, not the users' product surface, so the difference is accepted.
- Parameter documentation cannot drift from the code, because it is read from the same schema the MCP server validates with.
