# ADR-0002: No AI on the server

- Status: accepted

## Context

The MCP host (Claude or ChatGPT) already provides reasoning, summarization and drafting under the customer's own AI contract. Running another model on the server would add cost, a data-processing agreement and non-determinism to an installed product.

## Decision

The server provides only deterministic tools, data, authorization and audit. An interface slot (`apps/server/src/modules/**` service boundaries) is reserved, so a future server-side capability can be added behind a feature flag. Examples: OCR of supplier documents, or batch scoring with no interactive host.

## Consequences

- There are no model keys or LLM egress in customer installations.
- Fuzzy matching relies on PostgreSQL trigram search, not embeddings.
