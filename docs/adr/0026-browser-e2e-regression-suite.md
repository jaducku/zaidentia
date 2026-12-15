# ADR-0026: Browser end-to-end regression suite

## Status

Accepted.

## Context

The unit and PostgreSQL integration tests (`pnpm test`, vitest) cover services and MCP tool handlers, but not what people actually see. Screens were checked with ad-hoc scripts that called the server code in-process and used whatever rows a long-lived database happened to hold. These scripts:

- broke when the data changed;
- did not run in CI;
- missed failures between the layers, such as a view that is not built, a tool that the input form cannot submit, a portal sign-in step that fails, or a console page that throws.

## Decision

- **A workspace package, `apps/e2e`, with Playwright.** It tests the built product from the outside. No test-only code or sign-in bypass is added to the server.
- **A real server on a fresh database.** `scripts/start-server.mjs`, Playwright's `webServer`, does the following:
  - wipes the E2E database (`E2E_DATABASE_URL`, default `srm_e2e`; it is created when missing) and the E2E Redis database (`E2E_REDIS_URL`, default `/9`);
  - starts `apps/server/dist/main.js` in production mode;
  - lets the server migrate, seed the demo master data and create the bootstrap admin;
  - serves the built console, portal and MCP views through `STATIC_ROOT`, as in the container image.
- **Tests create their own data.** Suppliers, items, RFQs, invitations and portal accounts are created by the tests through MCP tools or the UI, with unique names, so a test never depends on rows left by another run. Only the demo seed, which is deterministic on a wiped database, is used as reference data.
- **Credentials the way a client holds them.** The admin's PAT and console session are written to the database exactly as the server stores them: the PAT as a SHA-256 hash, and the session as a hashed id plus a cookie signed with the HKDF-derived key. The OIDC round trip is the IdP's job and is not exercised. The supplier side signs in through the real portal: password, then TOTP enrollment from the manual key, computed in the test (RFC 6238).
- **MCP views run in a minimal host.** `harness/host.ts` uses the ext-apps `AppBridge` in a sandboxed iframe, like Claude and ChatGPT, and routes the view's tool calls back to the server over HTTP.
- **Coverage.**
  - Every view is rendered from a real tool result, in light and dark mode.
  - Every view a tool advertises must be a built view.
  - The `form_open` input form saves a supplier and rejects an invalid business registration number.
  - An RFQ is sent from its view.
  - Supplier invitation → registration → TOTP enrollment → dark mode → sign-out → sign-in with a new code.
  - Console:
    - dashboard;
    - sign-in prompt;
    - tool catalog drawer (`?tool=`, Esc, back/forward, deep link);
    - switching a tool off and on, with the effect checked over MCP;
    - issuing a PAT and using it over MCP.
- **CI.** The `verify` job runs `pnpm e2e` after the build, against its PostgreSQL and Valkey services, and uploads the Playwright report on failure. Railway's "Wait for CI" setting holds a deployment until the workflow passes.

## Consequences

- A regression in a screen, a sign-in step or a tool–view contract fails the build before it is deployed.
- The suite takes about 30 s and runs serially (one worker), because tests share one server.
- Run it locally after `pnpm build`, with PostgreSQL and Redis running: `pnpm e2e`. It wipes the database named in `E2E_DATABASE_URL`, so never point that at a database you want to keep.
- New screens should add an entry to `tests/mcp-views.spec.ts`. The first test fails when a tool advertises a view that the list does not cover.
