# Architecture

## Context

```
 Claude / ChatGPT (MCP host)          Browser                      Browser
   │  MCP (Streamable HTTP)            │ admin console               │ supplier portal
   │  OAuth 2.1 bearer token           │ OIDC + PKCE (BFF session)   │ OIDC + PKCE (BFF session)
   ▼                                   ▼                             ▼
 ┌──────────────────────────── srm (single image, SRM_ROLE) ─────────────────────────────┐
 │  /mcp  (role mcp)          /console/* (role console)      /portal/* (role portal)     │
 │  RBAC-filtered tools,      users · roles · MCP policies   company profile, later:      │
 │  MCP App views (ui://)     call log · audit log           RFQ replies, contracts, POs  │
 │                     domain services (masterdata, …) + hash-chained audit              │
 └───────────────┬──────────────────────────┬───────────────────────────┬────────────────┘
                 │                          │                           │
            PostgreSQL                 Redis/Valkey               Keycloak (or Okta)
   (data, audit, sessions,      (rate limits, OIDC flow         (users, passwords, MFA,
    tool-call log, pg_trgm)      state, BullMQ queues)           DCR for MCP clients)
                                            │
                                    srm (role worker): scheduled jobs
```

## Runtime roles

One container image. `SRM_ROLE` selects which surfaces a process serves:

| Role      | Serves                                                                                      | Typical exposure                                    |
| --------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `mcp`     | `/mcp`, OAuth protected-resource metadata, health                                           | Internet / DMZ (MCP hosts call it from their cloud) |
| `console` | `/console/` SPA and `/console/api`                                                          | Internal network only                               |
| `portal`  | `/portal/` SPA and `/portal/api`                                                            | Internet (suppliers)                                |
| `worker`  | BullMQ jobs: session purge, mail outbox delivery (30 s), certificate expiry reminders (6 h) | None                                                |
| `all`     | Everything (development, small installations)                                               | —                                                   |

Because console and portal are separate processes, an installation can keep the admin console off the internet. Only the MCP endpoint and the supplier portal have to be exposed.

## Identity and authorization

- **Internal users authenticate at an OIDC IdP** (ADR-0003); **supplier users sign in to the portal with SRM-managed credentials** (ADR-0006). Keycloak is bundled and auto-configured (`KEYCLOAK_SETUP_ON_START`). The setup:
  - creates the realm with a password policy, brute-force protection and optional TOTP (asked only from users who enrolled an authenticator; ADR-0028);
  - adds an `srm` client scope that puts the MCP URL in the token audience;
  - allows anonymous dynamic client registration restricted to trusted redirect hosts (`claude.ai`, `claude.com`, `chatgpt.com`);
  - creates the confidential console client and a service account used to provision internal users.
- **MCP:** the server is an OAuth 2.1 resource server. `/.well-known/oauth-protected-resource/mcp` points to the IdP. Each request's JWT is checked against the remote JWKS: issuer, audience, algorithm and optional required scope. The token is then mapped to an SRM user through `sub`. On first login, the user is linked by verified email.
- **MCP personal access tokens:** clients that can only send a fixed header (Claude Code, the Claude API, scripts) use `zsrm_pat_` bearer tokens. Users issue them for themselves in the console. The endpoint routes them by prefix to a DB-backed verifier. A token authenticates as its owner with the owner's current roles, and is re-checked on every request: revoked or expired token, disabled user, missing `mcp:pat` permission, or the global policy switch. Only the SHA-256 of a token is stored (ADR-0021).
- **Login theme:** Keycloak runs from `infra/keycloak/Dockerfile`, which adds the `zaidentia` login theme. The theme extends `keycloak.v2` with CSS and a split-layout `template.ftl`; Korean and English messages are included. The realm uses it when `KEYCLOAK_LOGIN_THEME` is set (ADR-0022).
- **Console:** BFF pattern. The authorization code flow with PKCE runs server-side. The browser holds only a signed, httpOnly, path-scoped session cookie. Logout ends the IdP session.
- **Portal:** its own ID/password login (`portal_credentials`): scrypt hashes, a password policy with a 5-entry history, lockout after repeated failures, and optional TOTP (RFC 6238) that users enroll in Account security; `PORTAL_MFA_REQUIRED=true` makes it mandatory again (ADR-0028). The steps (password → OTP → forced password change → OTP enrollment) are JSON calls whose state sits in Redis behind an httpOnly cookie; only the last step creates the session. Administrators issue temporary passwords, reset OTP and unlock accounts from the console. The IdP never accepts supplier users.
- **Authorization lives in SRM**, not the IdP. Roles map to permissions (`packages/shared/src/permissions.ts`). At connect time, the MCP server registers only the tools the user's permissions allow, minus those an administrator disabled.
- **A connection can narrow its own tool list** in the endpoint URL (`/mcp?profile=compact&toolsets=orders,quality&readonly=1&ui=off`): fewer work areas for the model, read-only, without views, or a compact form for models with a small context window. It never widens what the account may do, and an option the server does not know is refused instead of ignored (ADR-0032, `docs/small-context-hosts.md`).
- **Supplier users** are a separate user type bound to one supplier. They can use only the portal, and every portal query is scoped to their own supplier.

## Domain services and data

- Services (`apps/server/src/modules/**`) hold business rules and are shared by MCP tools and the web APIs. Each mutation runs in one transaction together with its audit event.
- IDs are UUIDv7. Document numbers (`SUP-000001`, `RM-000001`, …) come from `number_sequences` under row locks.
- **Audit:** `audit_events` is an append-only hash chain. `hash = sha256(prev_hash | canonical_json(event))`, serialized with a transaction-scoped advisory lock. The console can verify the whole chain.
- **MCP observability:** `mcp_requests` records every request to `/mcp` (method, tool or view, client/host, outcome, HTTP status, duration, bytes; never the arguments) through a buffered recorder, and `mcp_tool_calls` records each tool execution (user, client, outcome, duration, error code). The console's traffic dashboard aggregates both (ADR-0020); `MCP_TRAFFIC_RETENTION_DAYS` bounds the request log.
- **Fuzzy search:** `pg_trgm` GIN indexes on supplier and item names. Search also tolerates differences in spacing and business-number formatting.

## MCP Apps

Views are React bundles compiled into single HTML files (`apps/mcp-ui`). The server serves them as `ui://zaidentia/<view>.html` resources with the `text/html;profile=mcp-app` MIME type. Tools that render a view declare `_meta.ui.resourceUri`. Tools that only views may call (for example status changes that need an explicit confirmation) declare `visibility: ['app']`. Views are built from the same shadcn/ui components and theme as the admin console (Radix, Tailwind CSS v4; zinc neutrals and primary, 10px radius, Pretendard; ADR-0025, ADR-0030), so the product looks the same in Claude and ChatGPT. List filters are shadcn faceted filters (multi-select popovers), and popovers make the host's frame grow so they are never cut off. Light or dark mode follows the host's `theme` (ADR-0023). Views are responsive: in a phone-width host (the Claude and ChatGPT mobile apps) wide tables show as cards, long lists load in steps and controls grow to touch size (ADR-0029). After user actions, they report the result to the model with `updateModelContext`. Write tools without their own editing view get a generic input form: `form_open` opens the `forms` view, which renders the target tool's input schema and submits by calling that tool (ADR-0024).

## Reliability

- Migrations run under a PostgreSQL advisory lock, so several replicas can start at once.
- Health endpoints: `/healthz` (liveness) and `/readyz` (DB and Redis).
- Rate limits are backed by Redis.
- Uploaded files are stored in PostgreSQL by default (or a shared volume), and e-mail goes through a transactional outbox (ADR-0007).
- Bulk import stages and validates a batch first; a person commits it from the `imports` view, and the commit goes through the same domain services as single entries (ADR-0008).
- RFx quotes are sealed until a holder of `rfx:open` opens the round; awards go through the generic approval engine (`approval_policies` → steps by role, subject handlers run in the decision's transaction) (ADR-0009).
- Approvers can delegate their approval authority for a period (대결); delegates decide on their behalf, the step records both people, and the approver is notified (ADR-0019).
- Awarded prices go to the price master (item × supplier × currency × quantity tier, validity dates, history); suppliers can submit cost breakdowns that are compared with an internal should-cost (ADR-0010).
- Reverse auctions bid live from the portal (polling), serialise bids under a row lock with soft close, and award through the same approval engine (ADR-0011).
- Contracts are built from a clause library into immutable, hashed versions; they are approved through the approval engine, signed click-to-sign in the portal against the same hash, and renewed or expired by the hourly `contract-clock` job (ADR-0012).
- Supplier evaluations copy a weighted QCDD+ESG template into a cycle, combine measured metrics with evaluators' scores, and publish grades through the approval engine; low grades draft corrective action requests that suppliers answer in the portal. The hourly `performance-clock` job sends reminders (ADR-0013).
- Purchase orders come from awards or the price master and are issued directly when the award covers them, else through the approval engine. Suppliers confirm, propose changes and register shipping notices in the portal; changes are revisioned requests accepted by the other party. Goods receipts close orders and feed OTD and PPM into evaluations. The hourly `po-clock` job sends acknowledgement and delivery reminders (ADR-0014).
- Incoming inspection opens lots at goods receipt for items with a plan (ISO 2859-1 sampling) and holds the order until they are judged and dispositioned. Rejected lots open NCRs that are dispositioned against the order and issued to suppliers with an optional 8D CAR. PPAP submissions are judged per element and qualify the source on the AVL. The hourly `quality-clock` job sends PPAP reminders (ADR-0015).
- Supplier risk is scored 0–100 from financial statements, single sourcing and order concentration, delivery and quality metrics, certificates, ESG results and risk events by fixed bands; the `risk-clock` job recomputes every six hours and mails risk managers when a supplier rises to high or critical. ESG self-assessment campaigns send versioned questionnaires with a conflict-minerals declaration to the portal; the hourly `esg-clock` job sends reminders (ADR-0016).
- Analytics aggregate orders, receipts, inspection lots, NCRs and awards on read into a KRW spend cube (manual exchange rates), savings against fixed baselines, and OTD/PPM/LAR that share their definitions with the evaluation metrics; suppliers see their own delivery and quality KPIs in the portal (ADR-0017).
- Notifications: every queued mail to a user also writes an inbox row, and per-topic preferences choose immediate mail, a daily 08:00 KST digest or none. The hourly `notification-clock` job sends digests and purges old read rows. The agenda (할 일) is derived on read from open documents for the MCP view and the portal home (ADR-0018).
- Shutdown is graceful: the HTTP server stops, then workers, then the DB and Redis connections.
- Logs are structured (pino) and redact secrets, cookies and authorization headers.
- The MCP transport is stateless (`legacy: 'stateless'`), so MCP replicas scale horizontally behind any load balancer.
