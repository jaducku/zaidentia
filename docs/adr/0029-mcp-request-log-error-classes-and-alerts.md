# ADR-0029: MCP request log, error classes and traffic alerts

## Status

Accepted. Extends ADR-0020.

## Context

ADR-0020 gave the console a traffic dashboard built on `mcp_requests` and `mcp_tool_calls`. Running it against simulated traffic showed gaps in both what was collected and what an operator could do with it:

- **Blind spots in collection.** Requests rejected before the MCP handler (bad JSON, oversized body, rate limit) were never recorded. Tool calls the SDK refused itself (unknown or switched-off tool, input that failed schema validation) left no `mcp_tool_calls` row and showed up as a generic `tool_error`. Every rejected token was `invalid_token`, whether it had expired, was signed by an unknown key, or the IdP could not be reached. An exception inside the token verifier became a 500 recorded as an auth failure.
- **No way from a number to a request.** The dashboard showed "3.4% errors" but no screen listed the requests behind it. The old call log showed tool executions only, without the request, client, IP or the changes the call made, and could not be filtered.
- **Server and caller errors mixed.** A user typing a bad business number and a database outage both raised the same error rate.
- **Display bugs.** The period end rendered as "Invalid Date", hourly buckets were labelled in UTC, the previous-period delta compared against data already purged, latency percentiles were dominated by cheap `tools/list` calls, and a lone data point disappeared from the line chart.
- **Nobody is told.** Problems were visible only to someone watching the dashboard.

## Decision

### One id per request, carried everywhere

The MCP endpoint mints a UUID for each request (not the client's `x-request-id`, which is untrusted and collides across instances). It is returned as the `x-request-id` header and stored on `mcp_requests.request_id`, `mcp_tool_calls.request_id` and `audit_events.request_id`. The request also stores the client IP and User-Agent (truncated). A request can therefore be joined to the tool run it made and the audit events that run wrote.

### Record what never reached the handler

A route-level `onResponse` hook records requests that ended before the MCP handler ran: 400 (malformed body), 413, 415 and 429 get `error_code` `bad_request`, `payload_too_large`, `unsupported_media_type` and `rate_limited`, with `method` `http:POST` when the body could not be read. Requests the handler recorded are marked and not recorded twice. `GET`/`DELETE` answered with 405 by the stateless transport are recorded as `ok`: that is the protocol working as designed, not a failure.

### SDK refusals become tool-call rows

When the SDK refuses `tools/call` itself, the recorder also writes an `mcp_tool_calls` row:

| What the SDK did                                   | `error_code`       | Tool-call outcome                                            |
| -------------------------------------------------- | ------------------ | ------------------------------------------------------------ |
| JSON-RPC `-32602` "Tool X not found" or "disabled" | `TOOL_UNAVAILABLE` | `denied` for a catalogue tool (role or switch), else `error` |
| Tool result "Input validation error…"              | `VALIDATION`       | `error`                                                      |
| Other tool error without our structured code       | `TOOL_ERROR`       | `error`                                                      |

Our own handlers keep writing their rows as before (they always carry `structuredContent.error.code`).

### Why a token was rejected

`TokenRejected` (an `OAuthError` with a `reason`) replaces the bare `invalid_token`. The OAuth verifier maps jose errors to `token_expired`, `bad_signature`, `unknown_signing_key`, `issuer_mismatch`, `audience_mismatch`, `token_invalid` and `idp_unreachable` (JWKS timeout or a network error), and the user lookup to `user_unknown`, `user_disabled`, `user_not_internal`. PATs use `pat_invalid`, `pat_expired`, `pat_revoked`, `pat_disabled`, `pat_not_permitted`. The reason is stored as `error_code`; a request with no token at all stays `no_token` (OAuth discovery, not a failure). An exception that is not an `OAuthError` is answered with 500, logged with its stack and recorded as `http_error` / `auth_server_error`, so a verifier bug no longer hides among expired tokens. The client id of a PAT request is its non-secret prefix.

### Server errors versus caller errors

A failure is a **server error** when the HTTP status is 5xx or the code is `INTERNAL`, `-32603` or `auth_server_error`. Every other failure (validation, not found, conflict, forbidden, unknown tool, 4xx) is a **request/input error**. The dashboard shows both rates, splits the request series into ok / request-input / server / auth bars, and colours only server errors red in tables. Latency percentiles use business requests only (`tools/call`, `resources/read`).

### Request log screen

`/console/mcp/requests` replaces the call log (`/mcp/calls` still opens it). It lists `mcp_requests` newest first with keyset paging and filters for period or explicit window, result (all except discovery, ok, all errors, server, request/input, auth, discovery), host, method, target, user, error code, minimum duration and a free-text search over request id, IP, target, client and user. Filters live in the URL. A row opens a linkable drawer (`?id=`) with the request, client, IP, User-Agent, request id, the tool run and the audit events it wrote.

The dashboard drills into it everywhere: each KPI, a bar of the request series (that bucket's window), a client, a method, a tool, a view, a user, an error code, a recent error. The dashboard's tool-call tables and the console overview link the same way.

### Alerts

A worker job evaluates four rules every minute over a sliding window (default 15 minutes):

| Rule                | Default threshold | Judged when                              |
| ------------------- | ----------------- | ---------------------------------------- |
| Server error rate   | 5%                | at least `minRequests` (20)              |
| Auth failures       | 30                | always (discovery excluded)              |
| Slow responses, p95 | 5,000 ms          | at least `minRequests` business requests |
| Rate limited        | 10                | always                                   |

Rules are stored in `system_settings` (`mcp.alert_rules`) and edited in the dashboard's Alerts tab (audited as `admin.mcp.alert_rules`). An alert is a row in `mcp_alerts`: opened when a rule crosses its threshold, updated with peak and last value while it stays above, resolved when it falls back. A partial unique index keeps one open alert per rule, so concurrent evaluations are safe. Opening and resolving queue an e-mail (outbox, ADR-0007) to active internal users whose role has `admin:mcp`, with a link to the dashboard. Open alerts show as a banner on the dashboard and the console overview.

### Retention

`MCP_TRAFFIC_RETENTION_DAYS` now bounds `mcp_requests`, `mcp_tool_calls` and resolved `mcp_alerts` together (the daily purge job). Before, tool calls were kept forever. The previous-period comparison is hidden when that period is older than the retention.

## Consequences

- An operator can go from "error rate up" to the failing requests, to the exact request a user reports (by request id), to the tool run and the records it changed, without reading server logs.
- "Users can't connect" is diagnosable from the codes: expired tokens, a rotated signing key, a wrong audience or an unreachable IdP each have their own code.
- Pre-handler failures and SDK refusals add rows; they are rare and small.
- Tool calls older than the retention are now deleted. Long-term usage figures belong in an export, not in this log.
- Alert mails depend on the mail outbox being configured (`SMTP_URL`); without it they stay in the outbox, visible in the console.
- Thresholds are global. Per-tool or per-client rules, and channels other than e-mail, are left for later.
