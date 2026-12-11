# ADR-0004: One image, several runtime roles

- Status: accepted

## Decision

A single container image runs as `mcp`, `console`, `portal`, `worker` or `all`, selected by `SRM_ROLE`. Each customer installation exposes only what it needs: MCP and the portal are public, the console stays internal, and the worker is never exposed.

## Consequences

Builds and upgrades stay simple. Each role still scales and is placed on the network independently. Migrations are idempotent and serialized by an advisory lock, so any role may run them.
