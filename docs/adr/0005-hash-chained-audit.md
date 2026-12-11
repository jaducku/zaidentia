# ADR-0005: Hash-chained audit log in PostgreSQL

- Status: accepted

## Decision

Every business mutation and security event writes an `audit_events` row in the same transaction as the change. Rows form a SHA-256 chain over canonical JSON. Writers serialize on a transaction-scoped advisory lock, so the chain stays linear under concurrency. The admin console can verify the whole chain.

## Consequences

Tampering is detectable without external infrastructure. Write throughput for audited mutations is serialized, which is acceptable for SRM volumes. A partitioning or batching strategy is noted for very large installations.
