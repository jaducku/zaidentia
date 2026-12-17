# ADR-0020: MCP traffic observability and the console design system

## Status

Accepted. Extended by ADR-0029 (request log, request ids, error classes, token rejection reasons, pre-handler recording, alerts).

## Context

All business work happens through MCP (ADR-0001). Until now, the console saw only one part of that traffic: `mcp_tool_calls`, one row per tool execution. An operator could not answer the questions that come up when a customer reports "Claude is slow" or "ChatGPT can't connect":

- Are clients reaching `/mcp` at all? Are they failing at the token step?
- Which client (Claude, ChatGPT, something else) and which version?
- How long does a request take end to end, including `tools/list` and loading the MCP app views, which are not tool calls?
- Which JSON-RPC methods fail, and with which codes?
- How much data goes back and forth? A view is a ~200 KB HTML document.

The console was also built from hand-written CSS in `@zaidentia/ui`, which the MCP views and the portal share. It had no dark mode, and adding dashboards to it meant more bespoke CSS.

## Decision

### Record every `/mcp` request in `mcp_requests`

`registerMcpEndpoint` wraps each POST/GET/DELETE to `/mcp`. It records one row once the response finishes (or the connection closes). The row holds:

| Field                                            | How it is filled                                                                                                                                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Time and identity                                | `occurred_at`, `user_id`, `client_id`, from the verified token                                                                                                                                                                       |
| `host`                                           | `claude` / `chatgpt` / `other` / `unknown`, matched from the `initialize` client name or the User-Agent                                                                                                                              |
| `client_name`, `client_version`                  | From `initialize.clientInfo`. The recorder remembers them per client and UA, so later requests carry them too                                                                                                                        |
| `method`                                         | The JSON-RPC method, or `batch`, `invalid`, `http:GET`                                                                                                                                                                               |
| `target`                                         | Only the tool name (`tools/call`), prompt name (`prompts/get`) or resource URI (`resources/read`). **Never the arguments**                                                                                                           |
| `status`                                         | `ok`, `rpc_error`, `tool_error` (`result.isError`), `unauthorized` or `http_error`                                                                                                                                                   |
| `http_status`, `error_code`, `error_message`     | Error details. A missing `Authorization` header is recorded as `unauthorized` with code `no_token`. That is the normal first step of the OAuth discovery dance, so it is reported apart and not counted as an authentication failure |
| `duration_ms`, `request_bytes`, `response_bytes` | Timing and size                                                                                                                                                                                                                      |

To see the outcome, the response is parsed: JSON, or the `data:` lines of an SSE response. At most 256 KB of the body is kept for that.

Recording is off the request path. Rows are buffered and flushed every 2 seconds or every 200 rows, and the buffer is flushed on shutdown. A failed flush is logged and dropped: observability never fails a business request.

Rows older than `MCP_TRAFFIC_RETENTION_DAYS` (default 30) are purged by the worker's hourly housekeeping job. `mcp_tool_calls` keeps its own retention and stays the record of which tool did what.

### Read side: `GET /console/api/mcp/traffic?range=1h|6h|24h|7d|30d`

`McpTrafficMetrics.overview` computes everything per request with indexed range scans. At on-prem volumes, thousands of requests a day, these scans are cheap. A metrics store or pre-aggregation would add moving parts for no benefit.

- **Summary.** Requests, tool calls, error rate (excluding authentication failures), p50/p95/p99, active users, clients, authentication failures, discovery requests, view loads, and bytes in and out. The same summary is computed for the previous period of equal length, to show the change.
- **Series.** A bucketed series of ok / failed / unauthorized counts and p50/p95. Buckets are 1 minute, 5 minutes, 15 minutes, 2 hours or 12 hours, aligned to bucket boundaries so a refresh does not shift the bars. Empty buckets are filled with zeros.
- **Breakdowns.** By JSON-RPC method, by host with its dominant client name and version, by tool (calls, errors, denied, users, p50/p95/max), and the top 20 users. Also MCP app view loads, error codes, and the 25 most recent errors.

The endpoint needs `admin:mcp`.

### Console: shadcn/ui on Tailwind CSS v4

The console moves to [shadcn/ui](https://ui.shadcn.com) components (new-york style). They are copied into `apps/console/src/components/ui`, as shadcn intends, and built on Radix UI primitives, Tailwind CSS v4, `class-variance-authority` and `lucide-react` icons. Charts use the shadcn chart pattern on Recharts.

- **Theme.** A single theme in `src/index.css`: zinc neutrals, a blue primary, and light and dark tokens (changed to a zinc primary in ADR-0025). The user picks light, dark or system from the header (stored in `localStorage`).
- **Chart colours.** The chart slots `--chart-1…5` use a categorical palette validated for colour-vision deficiency and contrast in both modes. Status colours (good, warning, critical) are reserved for state and always appear with a text label. Every chart has a legend, a hover tooltip and a "표" (table) view of the same numbers.
- **Code splitting.** Pages with charts are lazy-loaded, so Recharts is its own chunk. An error boundary per page keeps the shell usable if one page fails.
- **Other apps unchanged.** The MCP views and the portal keep `@zaidentia/ui`: they run inside host iframes and on supplier PCs, and are unchanged by this decision. The console still uses that package's non-visual helpers: the API client, `useLoad` and the router.

## Consequences

- **Diagnosis.** An operator can tell "not connecting" (no requests, or only `no_token` and `invalid_token`) from "slow" (p95 by method or tool) and from "failing" (error codes, recent errors). They can also see the split by client.
- **Storage.** One more write per MCP request. At ~5,000 requests a day and ~200 bytes a row, 30 days is about 30 MB.
- **Privacy.** Arguments and results are never stored. Error messages are stored, because they come from SRM's own code and are what an operator needs to read.
- **Bundle size.** The console bundle grows by Radix and Tailwind (main chunk ~600 KB minified). It is an internal admin tool and the size is acceptable.
