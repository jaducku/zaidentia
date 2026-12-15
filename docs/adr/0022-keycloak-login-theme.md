# ADR-0022: Branded Keycloak login theme

## Status

Accepted

## Context

Internal users (buyers, quality engineers, administrators) sign in to the MCP hosts and the admin console through Keycloak. The stock `keycloak.v2` login page is generic. It does not say which product the user is signing in to, and its OTP enrolment screens are where most first-login support requests came from.

Current SaaS login pages share a few traits:

- SSO first, with one focused form;
- a minimal form next to a brand panel that says what the product does;
- clear inline errors and a visible way to get help.

Keycloak's own guidance is to restyle the PatternFly-based `keycloak.v2` theme with CSS and to override templates only where markup has to change.

## Decision

- Ship a login theme `zaidentia` in `infra/keycloak/themes/zaidentia/login`.
  - It extends `keycloak.v2`: it keeps the parent stylesheet and adds `css/zaidentia.css`. Pages other than the shell stay the upstream FreeMarker templates, so Keycloak upgrades carry their fixes.
  - `template.ftl` is overridden only to add a split layout. The left brand panel holds the product name, a short value statement, three feature points and a security note. The right panel holds the form. A subtitle and a help line are added. Below 1024px the brand panel collapses to a compact logo.
  - Visual language matches the console: the blue primary `#155dfc`, zinc neutrals, a 10px radius, and the Pretendard font. Pretendard is bundled as a dynamic subset (OFL), with no external font requests. Dark mode follows the OS. Animation is limited to the brand panel and respects `prefers-reduced-motion`.
  - Korean and English messages are provided. The same theme covers sign-in, OTP enrolment (QR and manual key), OTP entry and password update.
- Distribute the theme as an image: `infra/keycloak/Dockerfile` is `quay.io/keycloak/keycloak:<version>` plus the theme directory. `docker compose` builds it. On Railway, the `keycloak` service builds from that directory.
- Select the theme per realm with `KEYCLOAK_LOGIN_THEME` on the SRM server. The idempotent realm setup sets `loginTheme` only when the variable is set, so a customer who maintains their own theme is not overwritten.
  - Set it only after Keycloak runs the image that contains the theme. Otherwise Keycloak cannot find the theme and the login page fails.

## Consequences

- Upgrading Keycloak means bumping the image tag in the Dockerfile and checking `template.ftl` against the new upstream `keycloak.v2/login/template.ftl`. The override is about 40 lines of change on top of the upstream file.
- Customers can rebrand by editing the message files and CSS variables, or by pointing `KEYCLOAK_LOGIN_THEME` at their own theme.
- Okta-only deployments do not use the theme. Okta's hosted sign-in page is branded in Okta.
