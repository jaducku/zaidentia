# ADR-0032: Connection profiles for small context windows

## Status

Accepted. Narrows what ADR-0031 lists per connection; tool names and permissions do not change.

## Context

A buyer connected Goose with a local model whose context window is 16,384 tokens. The first request failed: the
tool list alone was 3.6 times the window. Measured with the Gemma tokenizer for an account with every permission
(Korean, tools as an OpenAI-style function list):

| Part                                                 | Tokens |
| ---------------------------------------------------- | -----: |
| 120 tools a model sees                               | 58,775 |
| of which input schemas                               | 49,373 |
| of which `pattern` next to a `format`                | 22,458 |
| of which `$schema` and largest-safe-integer bounds   |  4,440 |
| Server instructions                                  |    509 |
| Largest single result text (`price_list`, demo data) |  5,058 |

Three causes, in order of size:

1. **The listed JSON Schema repeats itself.** zod writes each `format` with the regular expression that implements
   it, a `$schema` line per tool, and the largest safe integer as the limit of every integer.
2. **Every tool is listed whatever the work at hand.** A buyer placing orders reads the schemas of ESG campaigns.
3. **Result text has no limit.** 25 of 73 read tools returned more than 800 tokens on the demo data. Goose passes
   only the text of a result to the model, never `structuredContent`, so the text has to be enough but not more.

The endpoint is stateless and does not know the client's capabilities at `tools/list`, so it cannot detect a small
model or a host without views. A client name does not tell either: the same Goose runs a 16K local model or a 1M
cloud model.

## Decision

**1. Listed schemas lose what says nothing new, for every host.** `$schema`, a `pattern` beside a `format` (uuid,
date, date-time, email), and limits equal to the largest safe integer are not listed. A call is validated by the
tool's zod schema, never by the listed one, so nothing a call accepts changes.

**2. A connection chooses its profile in the endpoint URL**, the one setting every host lets a person change.
Permissions and administrator switches apply first; a profile only narrows.

| Parameter                 | Effect                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `profile=compact`         | For small windows: schemas also lose lengths and upper limits, short instructions, result text within a budget |
| `toolsets=orders,quality` | The model is offered only these work areas plus `core`                                                         |
| `readonly=1`              | No tool that changes data is listed, for the model or for views                                                |
| `ui=off`                  | For hosts without MCP Apps: no views, no app-only tools, no `_meta.ui`                                         |

Example: `https://<mcp-host>/mcp?profile=compact&toolsets=orders,suppliers,items`. A value the server does not
know is answered with HTTP 400 and recorded as `invalid_profile`, because a mistyped toolset would otherwise list
the wrong tools without anyone noticing.

**3. A toolset is the tools of one view**: `suppliers`, `items`, `bom`, `avl`, `onboarding`, `imports`, `rfx`,
`approvals`, `prices`, `auctions`, `contracts`, `performance`, `orders`, `quality`, `risk`, `analytics`,
`notifications`, `forms`, and `core` for the tools without a view (always included). People already know these
areas from the screens. Tools outside the chosen toolsets stay registered as app-only (`visibility: ['app']`)
instead of disappearing, because views call tools of other areas: a form looks up suppliers and items, a detail
view links to a related record. With `ui=off` there is no view to call them, so they are not listed.

**4. A compact connection** additionally:

- drops `minLength`, `maxLength`, `maxItems`, `maximum`, `exclusiveMaximum` and `multipleOf` from listed schemas.
  Lower limits and defaults stay ("at least one line", "quantity above zero");
- replaces the instructions by the rules that hold for every tool, plus a line that maps business words to tool
  name prefixes (`발주 po_*`), built from the tools this connection offers. Rules of one area are already in the
  descriptions of its tools;
- cuts result text at a line break once it passes about 800 tokens and says how many lines were left out. The
  view still receives the whole result in `structuredContent`; with `ui=off` that part is not sent either;
- shortens the description of `form_open`, which otherwise lists every target tool twice.

**5. Result text carries what the next call needs**, above all IDs. `supplier_get`, `supplier_create`,
`supplier_update`, `masterdata_reference` and `contract_clause_list` returned them only in `structuredContent`;
a model on a host that passes text alone had to invent them. `masterdata_reference` takes a `query` so it need
not list every category.

**6. The size of the tool list is tested.** `estimateTokens` (character classes fitted to the Gemma tokenizer,
within about 1% for a tool list) guards three budgets in `mcp-profile.test.ts`: the standard list, the compact
list, and each toolset alone.

### Considered and not done

- **A gateway of three tools (search, describe, call), or one dispatcher tool per area.** It gives up typed
  schemas, per-tool `readOnlyHint` (hosts use it to skip confirmations), the view each tool opens, and per-tool
  switches and traffic figures. Hosts that load tools on demand (Goose `GOOSE_TOOL_DEFERRAL`, Claude tool search)
  do the same thing with the real tools, so the server would only duplicate them badly.
- **One MCP endpoint per area.** Same effect as `toolsets`, with more routes, OAuth metadata and connectors to
  manage. A host can register the one endpoint several times with different toolsets.
- **A profile stored per user or per token.** A person uses several hosts; the profile belongs to the connection.
- **Guessing from the client name.** See Context.
- **Dropping `structuredContent` on every compact connection.** Views need it, and hosts that render views do
  not pass it to the model.
- **Document numbers in place of UUIDs.** A UUID costs about 35 tokens, half of a typical list row. If every tool
  took `PO-2026-00362` where it takes `poId`, compact results could leave UUIDs out and show twice the rows.
  Suppliers and items are already accepted by code in most tools; doing it for every document touches the lookups
  of each module and is left for a change of its own.

## Consequences

Measured after the change (same account and tokenizer):

| Connection                                        | Tools a model sees | Tokens | Instructions |
| ------------------------------------------------- | -----------------: | -----: | -----------: |
| Before                                            |                120 | 58,775 |          509 |
| Standard (every host, no setting)                 |                120 | 33,034 |          509 |
| `profile=compact`                                 |                120 | 28,640 |          374 |
| `profile=compact&readonly=1`                      |                 71 | 11,428 |          364 |
| `profile=compact&toolsets=orders,suppliers,items` |                 18 |  3,749 |          184 |
| the same with `readonly=1`                        |                 10 |  1,304 |          207 |

The first request Goose 1.64 sends to the model, with the 16,384-token window as 100%:

| Goose setup                                                         | Before |                                Now |
| ------------------------------------------------------------------- | -----: | ---------------------------------: |
| Fresh install, plain URL                                            |   389% |                               232% |
| Own extensions off, `profile=compact` and three toolsets            |      — |                                29% |
| Fresh install, `profile=compact` and three toolsets                 |      — |                                49% |
| Own extensions off, `GOOSE_TOOL_DEFERRAL=lookup`, `profile=compact` |    15% | 14%, 20% after the first tool call |

- Every host reads 44% less for the same tools without any setting. A window of 16K still needs a compact
  connection together with toolsets or a host that loads tools on demand; `docs/small-context-hosts.md` has the
  settings.
- Hosts cache the tool list. After changing the URL, the connection has to be refreshed or re-added.
- A host that shows views but ignores `visibility` would offer the demoted tools to its model. Such a host needs
  `ui=off`, and then loses the views.
- With limits gone from compact schemas, a model can send a value that is too long. It gets the `VALIDATION`
  error with the limit and tries again; nothing invalid is stored.
- On a compact connection a model sees only the start of a long list. It has to narrow the filter or page, and
  the instructions tell it so.
- OAuth is unaffected: the protected resource stays `<host>/mcp`, the query string is not part of it. Connectors
  of Claude and ChatGPT were not tested with a query string; they do not need a compact profile.
- The figures count prompt content with the Gemma 3 vocabulary; the model's chat template adds its own framing.
  How well a 16K model picks tools from names alone was not measured, because no such model ran in the test
  environment.
