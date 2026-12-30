# Zaidentia SRM

An AI-first Supplier Relationship Management (SRM) solution for manufacturers.

- **Every business screen is an MCP App.** Buyers, engineers and quality staff work inside Claude or ChatGPT. The MCP server exposes SRM tools and interactive views (`ui://` resources).
- **No AI on the server.** The user's AI client does the reasoning. The server provides deterministic tools, authorization and an audit trail (ADR-0002).
- **Separate web UIs for people who need them:**
  - **Admin console** (`/console/`): users, roles and permissions, MCP tool policies, call logs, audit log.
  - **Supplier portal** (`/portal/`): the company profile and, as later phases land, quotes, contracts and POs.
- **Login through the customer's IdP.** Keycloak is bundled; Okta and other OIDC providers are supported. MCP clients use OAuth 2.1 with dynamic client registration. Web UIs use OIDC with PKCE through a BFF, and MFA (an authenticator app) is optional: users enroll it in their own settings and are reminded at every sign-in until they do (ADR-0028).
- **Installed per customer** (on-prem or private cloud) from a single container image.
- **Each person works in their own language** (Korean, English). The account's language drives MCP tool descriptions, results and views, the console, the supplier portal and mail; people change it with `srm_preferences_set` in the conversation, the console menu or the portal sidebar (ADR-0027).

## Repository layout

| Path              | Contents                                                                 |
| ----------------- | ------------------------------------------------------------------------ |
| `apps/server`     | Fastify server: MCP endpoint, console/portal APIs, OIDC, worker (BullMQ) |
| `apps/mcp-ui`     | MCP App views (React, bundled as single-file HTML)                       |
| `apps/console`    | Admin console SPA                                                        |
| `apps/portal`     | Supplier portal SPA                                                      |
| `packages/db`     | Drizzle schema and SQL migrations (PostgreSQL)                           |
| `packages/shared` | Permissions, labels, Zod input schemas, validators                       |
| `packages/ui`     | Shared styles, components and API client for the console and portal      |
| `docs/`           | Architecture, ADRs, feature map, deployment                              |

## Local development

Prerequisites: Node 24, pnpm 10, PostgreSQL 16+, Redis/Valkey, and Keycloak 26 (or `docker compose up postgres valkey keycloak`).

```bash
pnpm install
cp .env.example .env          # adjust URLs and secrets
pnpm db:migrate
pnpm db:seed -- --demo        # reference data, roles, admin user and the demo dataset (below)
pnpm --filter @zaidentia/server exec tsx --env-file=../../.env src/cli.ts idp:keycloak-setup
pnpm build                    # MCP views + console + portal + server bundle
pnpm --filter @zaidentia/server dev
```

**Demo dataset.** `--demo` (or `SEED_DEMO_ON_START=true` on a server) loads a fictional IT-hardware OEM: about
30 suppliers (ODM/EMS, chips, memory, panels, power, mechanics, packaging), notebook and server BOMs
(manufacturing and multi-level engineering BOMs with change history, plus a notebook in development), and two
years of history up to the day it runs — orders, receipts, inspections and NCRs, RFx and auctions, contracts,
evaluations, corrective actions, PPAP, ESG and risk — plus work in flight (pending approvals, open requests).
It is written once, in one transaction (`apps/server/src/demo/`); on a server it goes in after start-up. The engineering BOMs are a separate step
(`demo/ebom.ts`), so an existing demo install gets them at its next start. All
company names are made up. It is written in `DEFAULT_LOCALE` (Korean or English); to seed a demo install again, for example in
another language, set a new `DEMO_RESET` value. Demo staff have no IdP account, and supplier contacts get a password with
`cli portal:reset-password <email>`.

- MCP endpoint: `http://localhost:3000/mcp`. Claude and ChatGPT require a public HTTPS URL; use a tunnel for testing.
- Console: `http://localhost:3000/console/`. Portal: `http://localhost:3000/portal/`.

Run the tests with a disposable database:

```bash
TEST_DATABASE_URL=postgresql://srm:srm@localhost:5432/srm_test pnpm test
```

Browser end-to-end tests run the built server on a database they wipe first (ADR-0026). Run them after `pnpm build`, with PostgreSQL and Redis running:

```bash
E2E_DATABASE_URL=postgresql://srm:srm@localhost:5432/srm_e2e pnpm e2e
```

## Documentation

- [Architecture](docs/architecture.md)
- [SRM feature map and roadmap](docs/feature-map.md)
- [MCP tool catalog](docs/mcp-catalog.md)
- [Small context windows: Goose with a local model](docs/small-context-hosts.md)
- [Deployment (on-prem, Railway, Okta)](docs/deployment.md)
- [Architecture decision records](docs/adr/)
