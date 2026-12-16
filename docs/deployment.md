# Deployment

## Requirements

| Component         | Version                  | Notes                                                        |
| ----------------- | ------------------------ | ------------------------------------------------------------ |
| SRM image         | this repo's `Dockerfile` | Node 24, non-root, `HEALTHCHECK` on `/healthz`               |
| PostgreSQL        | 16+                      | `pg_trgm` extension (created by the first migration)         |
| Redis / Valkey    | 7+ / 8+                  | `maxmemory-policy noeviction` (BullMQ)                       |
| Keycloak          | 26.x                     | Or another OIDC provider; see ADR-0003 for Okta              |
| TLS reverse proxy | —                        | Claude and ChatGPT only connect to public **HTTPS** MCP URLs |

Network exposure:

- MCP endpoint, supplier portal and Keycloak: reachable from the internet (DMZ).
- Admin console: internal network only.

MCP connectors are registered in the customer's Claude Enterprise/Team or ChatGPT Business/Enterprise workspace.

## Customer installation (docker compose)

```bash
cp infra/compose/.env.example infra/compose/.env   # set URLs and generate every secret
docker compose --env-file infra/compose/.env up -d
```

The `srm-mcp` service:

1. runs the database migrations;
2. creates the reference data, system roles and the initial administrator;
3. configures the Keycloak realm `zaidentia`.

The initial administrator gets the temporary password `KEYCLOAK_INITIAL_ADMIN_PASSWORD` and must change it on first login. Enrolling an authenticator app (OTP) is optional and done from the console's My account → Sign-in security (ADR-0028).

Then:

1. Open the console at `https://<console-host>/console/` and sign in as the initial administrator.
2. Register users (each gets a one-time temporary password) and assign roles.
3. Register the MCP connector:
   - **Claude** (organization owner): Settings → Connectors → Add custom connector → `https://<mcp-host>/mcp`.
   - **ChatGPT** (workspace admin): Settings → Apps & Connectors → developer mode → create → `https://<mcp-host>/mcp`, authentication OAuth.
   - Both use OAuth discovery and dynamic client registration automatically.

### Key environment variables

| Variable                                                      | Purpose                                                                                                                            |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `SRM_ROLE`                                                    | `all`, `mcp`, `console`, `portal`, `worker`                                                                                        |
| `PUBLIC_URL` / `CONSOLE_URL` / `PORTAL_URL`                   | Public origins (used for redirects, token audience, cookies)                                                                       |
| `DATABASE_URL`, `REDIS_URL`                                   | Data stores                                                                                                                        |
| `APP_SECRET`                                                  | ≥32 chars; signs cookies and derives encryption keys                                                                               |
| `OIDC_ISSUER`                                                 | IdP issuer, for example `https://login.example.com/realms/zaidentia`                                                               |
| `MCP_TOKEN_AUDIENCE`                                          | Defaults to `${PUBLIC_URL}/mcp`                                                                                                    |
| `MCP_REQUIRED_SCOPE`                                          | Optional scope every MCP token must carry                                                                                          |
| `CONSOLE_OIDC_CLIENT_SECRET`                                  | Console confidential client secret                                                                                                 |
| `KEYCLOAK_MFA_REQUIRED`                                       | `true` makes every internal user enroll an authenticator app at Keycloak (default `false`: optional, ADR-0028)                     |
| `PORTAL_MFA_REQUIRED`, `PORTAL_LOCKOUT_THRESHOLD`/`_MINUTES`  | Supplier portal login policy (own ID/password; OTP optional unless `PORTAL_MFA_REQUIRED=true`, default `false`)                    |
| `IDP_ADMIN` (`keycloak`/`none`), `IDP_ADMIN_CLIENT_SECRET`    | User provisioning at the IdP                                                                                                       |
| `KEYCLOAK_SETUP_ON_START`, `KEYCLOAK_URL`, `KEYCLOAK_ADMIN_*` | Idempotent realm setup                                                                                                             |
| `KEYCLOAK_TRUSTED_HOSTS`                                      | DCR redirect hosts (default `claude.ai,claude.com,chatgpt.com`)                                                                    |
| `KEYCLOAK_LOGIN_THEME`                                        | Realm login theme, e.g. `zaidentia` (needs the image below; ADR-0022)                                                              |
| `RUN_MIGRATIONS_ON_START`, `EMBEDDED_WORKER`                  | Startup behaviour                                                                                                                  |
| `FILE_STORAGE` (`db`/`fs`), `FILE_STORAGE_DIR`, `FILE_MAX_MB` | Uploaded supplier documents (ADR-0007)                                                                                             |
| `SMTP_URL`, `MAIL_FROM`                                       | Outgoing mail; unset keeps mail in the outbox (ADR-0007)                                                                           |
| `COMPANY_NAME`                                                | Legal name of the buying company: party "갑" in contracts (ADR-0012)                                                               |
| `DEFAULT_LOCALE`                                              | Language of new accounts and of screens before sign-in, and of seeded libraries and demo data: `ko` or `en` (ADR-0027)             |
| `DEMO_RESET`                                                  | Demo installs only, with `SEED_DEMO_ON_START`: a new value empties the database once at the next start so the demo is seeded again |
| `MCP_TRAFFIC_RETENTION_DAYS`                                  | Days of `/mcp` request log kept for the console (default 30; ADR-0020)                                                             |

## Using Okta

See ADR-0003.

**Recommended:** keep Keycloak and add Okta under Keycloak → Identity providers → OpenID Connect. Optionally set it as the default IdP (Authentication → browser flow → Identity Provider Redirector).

**Direct Okta:**

1. Create a custom authorization server with audience `https://<mcp-host>/mcp`.
2. Set `OIDC_ISSUER=https://<okta>/oauth2/<id>`.
3. Create a web app for the console (the supplier portal does not use the IdP).
4. Set `IDP_ADMIN=none` and `KEYCLOAK_SETUP_ON_START=false`.
5. Register the Claude and ChatGPT connectors as Okta OIDC apps manually and enter their client IDs and secrets in the hosts.

## Railway (evaluation environment)

The project runs these services:

- `Postgres` and `Redis` (Railway plugins);
- `keycloak` (built from `infra/keycloak/Dockerfile`: Keycloak 26.8.2 plus the `zaidentia` login theme; `start --http-enabled=true --proxy-headers=xforwarded`, its own database);
- `srm` (this repo's Dockerfile, `SRM_ROLE=all`, `EMBEDDED_WORKER=true`).

### Deployment branch: `main`

`main` is the repository's default branch and the only branch that is deployed:

- The `srm` and `keycloak` services in the Railway `production` environment take their source from `main` and deploy every commit that lands on it. `keycloak` rebuilds only when `infra/keycloak/**` changed (watch pattern); other commits are skipped for it.
- Changes reach `main` through pull requests. Work happens on feature branches, which are never deployed; merging the PR is the deployment.
- To roll back, redeploy an earlier successful deployment in Railway, or revert the commit on `main` (which deploys the revert).
- Do not point a Railway service at any other branch. If the deployment branch ever changes, change it in the GitHub default branch, in every Railway service's source, and here.

Railway terminates TLS, so `TRUST_PROXY=true`. Turn on **Wait for CI** in the `srm` service settings. With it on, a push is deployed only after the CI workflow passes, including the browser E2E suite (ADR-0026). In bigger environments, split `srm` into `mcp`, `console`, `portal` and `worker` services from the same image.

## Operations

- **Upgrades:** pull the new image and restart. Migrations run under a lock, and the realm setup is idempotent.
- **Backups:** back up PostgreSQL (SRM and Keycloak databases). Redis holds only transient state.
- **Audit integrity:** console → 감사 로그 → 무결성 검증.
- **Logs:** JSON to stdout, with secrets redacted.
