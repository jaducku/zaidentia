# ADR-0007: Uploaded files in PostgreSQL by default; e-mail through an outbox

## Status

Accepted

## Context

Supplier onboarding brings the first uploads (business licence, bank statement, ISO/IATF certificates) and the first outgoing e-mail (invitations, review results, certificate expiry reminders).

The product is installed per customer, often on-premises:

- An object store (S3/MinIO) is not always available.
- A mail relay may not be configured on day one.

## Decision

**Files**

- A `FileStore` writes to PostgreSQL (`files` plus `file_contents.data bytea`) by default (`FILE_STORAGE=db`).
- Files are then covered by the database backup and stay consistent with the rows that reference them, because they are written in the same transaction.
- `FILE_STORAGE=fs` writes to a volume (`FILE_STORAGE_DIR`, shared by all replicas) for installs with large volumes. The metadata stays in `files`.
- Uploads are accepted by content, not by the client's claim. Accepted types are PDF, PNG and JPEG, detected from magic bytes. The size limit is `FILE_MAX_MB`.
- Each upload records its SHA-256 in the audit log.
- Files are served with `nosniff`, a restrictive CSP and `no-store`.
- The supplier portal serves files through the session, for the supplier's own company only.
- MCP App views cannot send our cookies. MCP tools therefore issue 5-minute HMAC-signed links (`/files/:id?exp&sig`), using a key derived from `APP_SECRET`.

**Mail**

- Every e-mail is written to `outbound_messages` inside the business transaction, so a rollback leaves no message.
- The worker delivers queued messages through `SMTP_URL` every 30 seconds, with up to 5 attempts.
- Without SMTP, messages are marked `not_configured`. Screens that create something the recipient needs (the invitation link) show it to the user so they can pass it on.

**Sensitive fields**

- Bank account numbers are encrypted with AES-256-GCM (a key derived from `APP_SECRET`) and shown masked.
- Revealing the full number needs `supplier:approve`, is view-only (never in model context) and is audited.

## Consequences

- Database size grows with documents. At the expected scale (a few MB per supplier) this is acceptable; large installs switch to `fs`.
- No dependency on an object store or mail server for a working install.
- An S3 driver can be added behind the same `FileStore` interface later.
