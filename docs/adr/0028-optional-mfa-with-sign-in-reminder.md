# ADR-0028: Optional MFA with a sign-in reminder

## Status

Accepted. Changes ADR-0003 (mandatory TOTP at the IdP) and ADR-0006 (`PORTAL_MFA_REQUIRED=true` by default).

## Context

Every user had to enroll an authenticator app before their first sign-in finished: internal users through Keycloak's `CONFIGURE_TOTP` default required action, suppliers through the portal's enrollment step. OTP enrollment was where most first-login support requests came from (ADR-0022). Customers asked for sign-in with the organization account (email + password) by default, with MFA as a choice each user makes, while still pushing users towards it.

## Decision

- **Default: email sign-in, MFA optional.**
  - Keycloak: `CONFIGURE_TOTP` stays enabled but is no longer a default action, and new users (provisioned from the console or the initial administrator) get only `UPDATE_PASSWORD`. `KEYCLOAK_MFA_REQUIRED=true` (default `false`) restores mandatory enrollment; the setup applies it on every run. The standard browser flow's conditional OTP step asks for a code only from users who enrolled one. This covers the console and the MCP hosts' OAuth sign-in alike.
  - Portal: `PORTAL_MFA_REQUIRED` defaults to `false`. Setting it to `true` restores the previous behaviour (enrollment at first login, code at every login, no self-service removal).
- **Enrollment in personal settings.**
  - Console, _My account → Sign-in security_ (`/console/me/security`, every signed-in user): shows whether an authenticator is enrolled (Keycloak Admin API, `GET /users/{id}/credentials`) and starts enrollment as a Keycloak application-initiated action (`/console/auth/login?action=setup_otp` → `kc_action=CONFIGURE_TOTP`). Replacing or removing it happens in Keycloak's account console, linked from the page. A successful enrollment is audited as `auth.mfa_enroll`.
  - Portal, _Account security_: enroll with a QR code or manual key (`GET`/`POST /portal/api/account/totp/setup`; the offered secret waits in Redis for 10 minutes, keyed by session) and remove it with a current code (`POST /portal/api/account/totp/disable`, refused while MFA is required). Both are audited (`auth.mfa_enroll`, `auth.mfa_disable`); failed codes count towards the account lockout.
- **Reminder at every sign-in.** When a sign-in completes without a second factor (portal: no code was asked; console: the IdP reports none enrolled), the server sets a one-shot, script-readable cookie `zsrm_<app>_mfa_notice=1` (path `/<app>`, 5 minutes, no secret in it). The app shows a toast with _Set up now_ / _Later_, deletes the cookie, and hides the toast after 15 seconds. It comes back at the next sign-in, not on reloads.

## Consequences

- Accounts without an authenticator are protected by password policy, brute-force protection and lockout only. Installations that need MFA for everyone keep it with `PORTAL_MFA_REQUIRED=true` and `KEYCLOAK_MFA_REQUIRED=true`.
- Users created before this change may still carry a pending `CONFIGURE_TOTP` required action at Keycloak; it is not removed automatically.
- With `IDP_ADMIN=none` (or a non-Keycloak IdP) the console cannot tell whether an authenticator is enrolled: no reminder is shown, and the security page says the status is unknown.
