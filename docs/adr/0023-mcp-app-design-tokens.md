# ADR-0023: One look and feel for MCP App views

## Status

Accepted. The component part is superseded by ADR-0030: the views now use the console's shadcn/ui components.

## Context

Users meet Zaidentia SRM in three places:

- the Keycloak login page (ADR-0022);
- the admin console (shadcn/ui, ADR-0020);
- MCP App views inside Claude and ChatGPT (ADR-0001).

The views had their own neutral palette: grey-blue neutrals, accent `#2753d6`, 8px radius, pill badges, and a left border on KPI cards. Their stylesheet was written to take host CSS variables (`--color-*`, `--font-*`), but they did not match the console. Hosts that send few or none of them left the hard-coded fallbacks in place, and those did not match the console.

There was also a gap in dark mode. Dark tokens were only defined under `prefers-color-scheme: dark`. A host that reported `theme: dark` on a light-mode OS still got light colors.

## Decision

- `apps/mcp-ui/src/shared/styles.css` uses the console's design tokens directly:
  - zinc neutrals;
  - primary `#155dfc` (`#3b82f6` in dark mode) — later replaced by zinc-900 / zinc-200, with blue kept for links only (ADR-0025);
  - the console's soft status colors;
  - 10px radius for cards and 8px for controls;
  - the Pretendard font stack;
  - the validated chart blue (`#257de0` / `#338ced`).
- Host style variables are still applied by the bridge, but the stylesheet no longer reads them. The same views look the same in every host, and the brand is consistent with the console and the login page.
- Light or dark mode still follows the host. `hostContext.theme` sets `data-theme` on the root. Without it, `prefers-color-scheme` decides. Dark tokens are now defined for both cases.
- Components follow the console's shadcn components while keeping the existing class names, so the 17 views did not change:
  - buttons and inputs: 8px radius, a hairline shadow, and a 3px focus ring;
  - pressed filter chips: a tinted primary color;
  - badges: 6px radius;
  - cards (sections, tables, KPI tiles, inbox): white surfaces with a subtle shadow;
  - KPI status: a short inset bar instead of a full-height border.

## Consequences

- Views do not blend into the host's own palette. Claude's warm greys and ChatGPT's greys differ slightly from zinc. This is accepted in exchange for one recognisable product.
- Token changes now have to be made in three places: the console's `index.css`, the view stylesheet, and the login theme CSS. The values are listed here and in ADR-0022 to keep them aligned.
