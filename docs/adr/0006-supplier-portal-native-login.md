# ADR-0006: Supplier portal uses its own ID/password login

- Status: accepted (amends ADR-0003 for supplier users)

## Context

Supplier staff are external. They are not part of the customer's workforce directory, and customers do not want to create or govern accounts for them in the corporate IdP (Keycloak realm or Okta). Suppliers expect a plain ID/password login to the portal.

## Decision

- The supplier portal signs users in with **SRM-managed credentials** (`portal_credentials`), not OIDC. The corporate IdP is used only for internal users (MCP and console). `resolveUser` rejects supplier users, so an IdP account with a supplier's email gets no access.
- **Passwords:** scrypt (N=2^15, r=8, p=1, per-user salt) with parameters stored in the hash. Policy: at least 12 characters, 3 of 4 character classes, no 4 identical characters in a row, no login ID; the last 5 passwords cannot be reused.
- **MFA:** TOTP (RFC 6238, SHA-1, 30 s, 6 digits, ±1 step) optional by default: users enroll it in Account security and are reminded at every sign-in until they do (ADR-0028). With `PORTAL_MFA_REQUIRED=true` it is enrolled at first login and required at every login. Secrets are AES-256-GCM encrypted with a key derived from `APP_SECRET`. A used time step cannot be replayed.
- **Abuse protection:** `PORTAL_LOCKOUT_THRESHOLD` (default 5) failed password or OTP attempts lock the account for `PORTAL_LOCKOUT_MINUTES` (default 15). Unknown IDs get the same answer and the same hashing cost. Per-IP rate limits apply to every sign-in route. Every success, failure and lockout is audited.
- **Flow:** `POST /portal/api/auth/login` → (`/totp` | `/change-password` | `/totp/setup`) → session. State is kept in Redis behind an httpOnly, SameSite=Strict cookie for 10 minutes; only the final step creates the portal session.
- **Administration:** creating a supplier user in the console issues a login ID (default: the email) and a one-time temporary password. Administrators can re-issue temporary passwords (which also unlocks the account and ends its sessions), reset OTP and unlock accounts.

## Consequences

- SRM now stores supplier password hashes and OTP secrets, which raises the importance of `APP_SECRET` and of database backups' confidentiality.
- Self-service password recovery needs outbound mail and is deferred; until then the purchasing team re-issues temporary passwords.
- Customers that want suppliers in their IdP can still broker one later; the portal login is isolated in `apps/server/src/auth/portal-auth.ts` and `apps/server/src/http/portal-auth.ts`.
