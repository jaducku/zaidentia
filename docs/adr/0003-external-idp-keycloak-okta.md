# ADR-0003: External OIDC IdP (Keycloak bundled, Okta supported)

- Status: accepted (supersedes the embedded authorization server prototype)

## Context

MCP hosts need OAuth 2.1 with discovery and, ideally, dynamic client registration (DCR). Customers also want SSO, MFA and their existing identity governance. Running our own authorization server would duplicate that work and widen the security surface.

## Decision

- SRM is a **resource server** only. The IdP issues the tokens. SRM checks issuer, audience (`MCP_TOKEN_AUDIENCE`, defaults to the MCP URL), algorithm, expiry and an optional scope against the IdP's JWKS.
- **Keycloak 26** is the bundled default. SRM can configure the realm idempotently:
  - anonymous DCR restricted to trusted redirect hosts;
  - an `srm` audience scope;
  - TOTP for users who enroll an authenticator (optional since ADR-0028) and brute-force protection;
  - the console client, and a service account for user provisioning (with `kc-admin-api` for Keycloak ≥ 26.6).
- This applies to **internal users**. Supplier users use portal-native credentials instead (ADR-0006).
- **Okta** works through generic OIDC. Okta does not offer anonymous DCR. Two options:
  1. **Recommended:** keep Keycloak as the MCP-facing authorization server and broker Okta as an identity provider (Keycloak Identity Brokering). Users sign in with Okta, and DCR keeps working.
  2. Point `OIDC_ISSUER` at an Okta custom authorization server and register the Claude and ChatGPT connectors manually as Okta apps, with an audience equal to the MCP URL. Set `IDP_ADMIN=none` and create users in Okta.
- **Roles and permissions stay in SRM.** IdP accounts are linked to SRM users by `sub`, initially matched by a _verified_ email.

## Consequences

- Internal users' passwords and MFA never reach SRM.
- An unregistered IdP user cannot use SRM: login is denied and audited.
- Disabling a user in the console disables the Keycloak account and revokes SRM sessions.
