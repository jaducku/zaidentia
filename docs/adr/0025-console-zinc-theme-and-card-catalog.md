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
  - Clicking a card grows its surface in place until it fills the content area, which then becomes the tool's detail page (`?tool=<name>`, so it can be linked and the browser's back button returns to the catalog). There is no popup or overlay.
  - The growing surface is laid out once at the page's box and moved with transform only (FLIP technique, Web Animations API; 400 ms decelerating to open, 320 ms to go back), so the compositor runs it with no layout or repaint per frame. The surface is a plain panel, so stretching it shows no distortion; the card's content fades out on it, and the detail fades in once it lands. While a detail is open the catalog stays mounted and laid out but hidden, so filters and scroll position survive and showing it again costs no relayout; off-screen cards use `content-visibility: auto`. A 3D flip and a centred popup were tried first and dropped: the flip needs `preserve-3d`/`backface-visibility`, which some browser and GPU settings (such as VDI) flatten, and a popup was not wanted.
  - The back shows the full description, attributes (permission, result view URI, visibility, input form, MCP hints, 7-day usage) and the parameter list.
  - The 카탈로그 button, Esc or the browser's back button shrinks the page back into its card, at the scroll position the catalog was left at. With reduced motion the swap is immediate.
- **Tool detail API.** `GET /console/api/mcp/tools/:name` (`admin:mcp`) returns the view, resource URI, visibility, annotations and parameters. The parameters come from the tool's Zod input via `z.toJSONSchema`: name, Korean label, type, required, nullable, default, enum values, and one level of nested fields.

## Consequences

- The same zinc palette is applied to every surface, so they share one look:
  - MCP App views (`apps/mcp-ui/src/shared/styles.css`): accent zinc-900 in light mode and zinc-200 in dark mode, with zinc-50 / zinc-900 text on it.
  - Supplier portal (`packages/ui/src/styles.css`): the same tokens, and a light zinc sidebar in place of the dark one.
    It also has a dark mode now, like the other surfaces: it follows the OS by default, and a 시스템/라이트/다크 picker in the sidebar footer pins it (`data-theme` on `<html>`, kept in `localStorage`).
  - Keycloak login theme (`infra/keycloak/.../zaidentia.css`): the primary button uses the same zinc pair, and the brand panel is a zinc gradient.
- Blue remains only for links (`#155dfc`, `#60a5fa` in dark mode), the info status and the validated chart series colour. This supersedes the blue primary of ADR-0023.
- Parameter documentation cannot drift from the code, because it is read from the same schema the MCP server validates with.
