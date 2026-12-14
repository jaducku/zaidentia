# ADR-0021: Personal access tokens for the MCP endpoint

## Status

Accepted

## Context

The MCP endpoint is an OAuth 2.1 resource server (ADR-0002). Hosts with a browser, such as the Claude and ChatGPT apps, run the authorization-code flow against the IdP and send the access token they get back.

Other clients can only send a fixed header:

- Claude Code with `--header`, or `.mcp.json` `headers`
- the Claude Messages API MCP connector with `authorization_token`
- in-house scripts, schedulers and integration tests

Customers asked for a way to connect these clients without going through the IdP's interactive login. IdP client-credentials tokens are not a fit for this:

- they identify a client application, not a person;
- SRM permissions come from the user's roles (ADR-0003).

## Decision

### Token format and storage

- **Format:** `zsrm_pat_` followed by 43 base64url characters (32 random bytes, 256 bits). The prefix lets the endpoint route the token without a lookup. It also makes leaked tokens easy to spot in secret scanners.
- **Storage:** `mcp_access_tokens` stores only the SHA-256 of the secret, plus a display prefix (`zsrm_pat_` + 6 characters), a name, the owner, `expires_at`, `last_used_at`/`last_used_ip` and `revoked_at`/`revoked_by`.
  - A salted slow hash is not needed: the secret has 256 bits of entropy, so a dictionary attack does not apply.
  - The secret is returned once, in the create response.
- **Expiry is mandatory.** Lifetimes are bounded by the policy below. There are no non-expiring tokens.

### Who acts, with what rights

- A PAT authenticates as its owner, using the owner's current roles. It carries no scopes of its own, so the tools exposed are exactly what the owner sees through OAuth.
- Every request re-checks the following, and fails with `invalid_token` (HTTP 401) if any check fails:
  - the token is not revoked and not expired;
  - the owner is an active internal user;
  - the owner still holds the permission `mcp:pat`;
  - PATs are enabled in the policy.
- The consequences are immediate:
  - Disabling a user, or removing `mcp:pat` from their roles, stops their tokens at once. No revocation sweep is needed.
  - Re-enabling the user restores the tokens.
- Audit entries and tool-call logs record the client id as `pat:<prefix>`. Actions taken with a token therefore stay attributable to both the person and the token.

### Issuing

- **Self-service only.** Users issue tokens for themselves in the console at **내 MCP 토큰**.
  - A user who holds `mcp:pat` but no admin permission can sign in to the console. They see only that page. The server allows non-admins to reach only `/console/api/me` and `/console/api/me/...`.
  - All internal system roles include `mcp:pat`. Custom roles opt in.
- **Not through the MCP tools.** An MCP tool that returned a token would put the secret into the model's context and the host's chat history.
- **Limits:**
  - at most 10 active tokens per user, checked under a per-user advisory lock;
  - the name is required;
  - the lifetime is chosen from the policy's range.

### Administration

**MCP → 개인 액세스 토큰** (`admin:mcp`) provides:

- an inventory of all tokens, with owner, last use and expiry;
- summary counts: active, owners, used in the last 7 days, expiring in 14 days, never used;
- revocation of any token;
- the policy.

The policy is stored in `system_settings` under the key `mcp.pat`:

| Field         | Meaning                                                                                                                                                     | Default |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `enabled`     | When off, new tokens cannot be issued and every PAT request is rejected. Tokens are not revoked, so turning it back on restores those that are still valid. | `true`  |
| `maxDays`     | Longest lifetime a user may choose (1–730 days)                                                                                                             | `365`   |
| `defaultDays` | Lifetime pre-selected when issuing                                                                                                                          | `90`    |

Each server process caches the policy for 15 seconds. The console and the MCP endpoint in one process share a single instance, so a change there applies at once.

Creating, revoking and changing the policy each append to the audit chain:

- `mcp.pat.create`
- `mcp.pat.revoke`
- `mcp.pat.policy`

### Observability

- `mcp_requests.auth_method` records `oauth` or `pat` for every request, including rejected ones. For a rejection it records the method that was presented.
- The traffic dashboard (ADR-0020) splits requests, users, tokens, errors and rejections by method.
- The user table marks people who connect with a PAT.
- Rejection reasons appear in recent errors, for example `token revoked`, `token expired`, `personal access tokens are disabled`.

### What is deliberately not supported

- **Tokens in the URL** (`/mcp?token=...`). Some host UIs accept only a URL, so this would let those hosts connect without OAuth. But query strings end up in proxy logs, browser history and the hosts' own records.
  - Hosts that run OAuth should keep using it.
  - If a customer insists, this needs its own decision record.
- **Scoped or read-only tokens.** Only 16 of the ~200 tools carry `readOnlyHint`, so a reliable read-only subset does not exist yet.
  - Today the owner's roles are the scope.
  - Narrower roles, for example a dedicated reporting role assigned to a service user, give the same effect.

## Consequences

- People can connect Claude Code, the Claude API and scripts with a header. They do not need IdP client registrations or service accounts.
- A leaked token gives the owner's access until it expires or is revoked. This is mitigated by:
  - mandatory expiry;
  - the recognisable prefix;
  - last-use tracking;
  - one-click revocation by the user or an administrator;
  - the global off switch.
- The console is no longer admin-only. Signing in requires an admin permission or `mcp:pat`, and the server enforces the self-service route boundary.
- Whether a given MCP host accepts a static bearer token is up to that host. Claude Code documents `--header`. The Claude and ChatGPT app connectors use OAuth, and the connection guide tells users to keep using SSO there.
