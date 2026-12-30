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
| of which `$schema` and largest-safe-integer bounds   |  3,286 |
| Server instructions                                  |    509 |
| Largest single result text (`price_list`, demo data) |  5,058 |

Three causes, in order of size:

1. **The listed JSON Schema repeats itself.** zod writes each `format` with the regular expression that implements
   it, a `$schema` line per tool, and the largest safe integer as the limit of every integer.
2. **Every tool is listed whatever the work at hand.** A buyer placing orders reads the schemas of ESG campaigns.
3. **Result text has no limit.** Of the 68 read tools that answered on the demo data, 25 returned more than 800
   tokens. Goose passes only the text of a result to the model, never `structuredContent`, so the text has to be
   enough but not more.

The endpoint is stateless and does not know the client's capabilities at `tools/list`, so it cannot detect a small
model or a host without views. A client name does not tell either: the same Goose runs a 16K local model or a 1M
cloud model.

## Decision

**1. Listed schemas lose what says nothing new, for every host.** `$schema`, the `pattern` beside a `format`
that zod writes its own expression for (uuid, date, date-time, time, email), and limits equal to the largest safe
integer are not listed. A pattern beside any other format stays, because there it may be the only rule. A call
is validated by the tool's zod schema, never by the listed one, so nothing a call accepts changes.

**2. A connection chooses its profile in the endpoint URL**, the one setting every host lets a person change.
Permissions and administrator switches apply first; a profile only narrows.

| Parameter                 | Effect                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `profile=compact`         | For small windows: schemas also lose lengths and upper limits, short instructions, result text within a budget |
| `toolsets=orders,quality` | The model is offered only these work areas plus `core`                                                         |
| `readonly=1`              | No tool that changes data is listed, for the model or for views                                                |
| `ui=off`                  | For hosts without MCP Apps: no views, no app-only tools, no `_meta.ui`                                         |

Example: `https://<mcp-host>/mcp?profile=compact&toolsets=orders,suppliers,items`.

The address is read strictly. Option names are compared without regard to capitals, `-` and `_` (`readOnly=1`
is read as meant), and `toolset` is accepted for `toolsets`. Everything else the server does not know is answered
with HTTP 400 and recorded as `invalid_profile`: an unknown option, an unknown value, an unknown toolset even
beside `all`, `toolsets` that names nothing, and `profile`, `readonly` or `ui` given twice with different values.
(`toolsets` given more than once is added up.) Ignoring them would be the dangerous reading, because
`?readonyl=1` would come out as a connection that can write, a mistyped toolset would list the wrong tools
without anyone noticing, and `?toolsets=` would list all of them. The message is in the account's language and
names what is valid.

A read-only connection has none of the tools that change data, so a view on it could only offer buttons that
fail. Its results are therefore sent with every "may do this" flag off (`canEdit`, `can.submit`, ...) and with
`_meta.readOnly`, and the views show no control for what cannot be done. Reading changes nothing either:
`risk_get` scores a supplier that has no score yet without keeping the score. What such a connection still
writes is the record of its own use: tool calls, traffic, and the audit entry when a bank account is revealed.

The address is parsed once per request, from the path and query the server received, and that one result decides
what is listed, what is validated and what is recorded. The `Host` header takes no part in it.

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
- keeps result text within a budget (decision 5);
- shortens the description of `form_open`, which otherwise lists every target tool twice.

**5. On a compact connection a result is shortened by what it is, never by cutting off its end.**

- **A paged list** (a read tool that takes `page` and `pageSize`) is sent as a page that fits in about 800
  tokens. When the page that was asked for is longer, the server reads a smaller page that starts at the same
  row and sends that. Cutting the text of the larger page instead loses rows: the model saw 4 of 20, asked for
  page 2, and got row 21. The view still receives the page that was asked for.
- **Every page with rows after it ends with the `page` and `pageSize` to go on with**, whether it was made
  smaller or not. Going on is the same step each time, and a page without that line is the last. The line asks
  for as many rows as fit: a smaller page has to start where the page asked for starts, which can leave one row,
  and the list would be read one row at a time from there on. A model that follows the line reads every row
  once; this was checked on all 28 paged tools with the demo data, the longest of 1,745 rows.
- **A list is read on by page only where its result counts the whole list.** Without a count the rows were not
  read by page, and the line would send the model to the same rows again. `avl_list` did that for the AVL of one
  item, category or supplier, which it returned whole whatever the page; it is paged now like the list of all
  entries, and every paged read tool is tested to return a count.
- **Any other result** is sent whole up to about 1,500 tokens, which fits all but the longest records of the
  demo data. Beyond that the middle is left out and a line says how many lines are missing. The end stays
  because it carries what the next call needs: the IDs of the last sections and the buttons of the view.
- **A single long line** keeps its start, as much of it as fits; nothing is replaced by a bare note. It ends
  between two values where one ends nearby, so that half an id is not passed on.
- **An error** is held to the same 1,500 tokens. Of the things wrong with a call the first five are named and
  the rest counted: a pasted table can be wrong in every row.
- With `ui=off` there is no view to receive `structuredContent`, so it is not sent, for errors either.

The budgets are per result, not per window: 800 and 1,500 tokens are 5% and 9% of 16,384.

**6. Result text carries what the next call needs**, above all IDs. `supplier_get`, `supplier_create`,
`supplier_update`, `masterdata_reference` and `contract_clause_list` returned them only in `structuredContent`;
a model on a host that passes text alone had to invent them. For the same reason a quality, price or AVL row
and an inspection plan name their supplier by code or id, `rfx_get` gives the id of each open question and the
code of each invited supplier (and its id while the draft can still drop it), `supplier_get` gives the ids of
the categories an update replaces, and the search tools list every row of the page they count.
`masterdata_reference` takes a `query` so it need not list every category.

**7. Instructions say only what holds on this connection.** Each rule is kept with its condition: one that names
a tool is said where that tool is offered (whatever took it away: the profile, the account's role, or an
administrator switching it off), a read-only connection is told that it cannot create or change, and a
connection without views is told that there is no screen and that decisions made on a screen have to be made in
the SRM itself. A connection with every tool and no option gets the same text as before.

**8. Arguments are checked by the server's own wrapper, not by the SDK in front of it.** The SDK answers a call
the schema refuses before the tool runs, in the language of the process and without an error code. The schema
handed to the SDK therefore lets every call through, and the wrapper validates with the tool's zod schema: the
model is told the offending field in the account's language, the result carries the code `VALIDATION`, and the
call is recorded like any other. The code is in `structuredContent.error`; a compact connection without views
sends text only and carries it in `_meta.code`, where it costs the model nothing and the traffic log reads it.
With limits gone from compact schemas a small model meets this answer more often, so it has to be one it can
act on.

**9. Sizes are estimated in the server and tested.** `estimateTokens` counts character classes with weights
fitted to the Gemma tokenizer on the tool lists and on 140 result texts of the demo data. It is within 1% for a
tool list and within about 7% for a result text of 400 tokens or more. It decides the two result budgets at run
time and guards three list budgets in `mcp-profile.test.ts`: the standard list, the compact list, and each
toolset alone.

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
- **A tool that reads the rest of a shortened record.** It would add a tool to every list and ask a small model
  to pass a section name or an offset, which is where such models fail. Records over the budget are few (4 of 140
  read calls on the demo data, all of one tool), and a view shows all of it.
- **Rejecting a page that does not fit, or a smaller `pageSize` in the listed schema.** The first costs a turn
  for nothing; the second cannot know how long a row is, which depends on the tool and on the data.

## Consequences

Measured after the change (same account and tokenizer):

| Connection                                        | Tools a model sees | Tokens | Instructions |
| ------------------------------------------------- | -----------------: | -----: | -----------: |
| Before                                            |                120 | 58,775 |          509 |
| Standard (every host, no setting)                 |                120 | 33,022 |          509 |
| `profile=compact`                                 |                120 | 28,628 |          383 |
| `profile=compact&ui=off`                          |                119 | 28,285 |          381 |
| `profile=compact&readonly=1`                      |                 71 | 11,420 |          375 |
| `profile=compact&toolsets=orders,suppliers,items` |                 18 |  3,745 |          193 |
| the same with `readonly=1`                        |                 10 |  1,304 |          218 |

Result text of 140 read calls on the demo data (56 read tools, as a Korean and as an English account), counted
with the Gemma tokenizer on a connection without options and on a compact one:

| Result                  | Calls | Largest without options | Largest on a compact connection |
| ----------------------- | ----: | ----------------------: | ------------------------------: |
| Paged lists             |    42 |                   5,476 |                             812 |
| Records over the budget |     4 |                   1,656 |                           1,530 |
| Everything else         |    94 |                   1,292 |                           1,292 |

All 140 together: 125,523 tokens without options, 67,035 on a compact connection. The record budget hardly shows
on the demo data (one tool, `esg_campaign_get`, is over it by a tenth); it is the guard for records longer than
the demo data has, such as a contract with many clauses.

The first request Goose 1.64 sends to the model, with the 16,384-token window as 100%:

| Goose setup                                                         | Before |                                Now |
| ------------------------------------------------------------------- | -----: | ---------------------------------: |
| Fresh install, plain URL                                            |   388% |                               232% |
| Own extensions off, `profile=compact` and three toolsets            |      — |                                29% |
| Fresh install, `profile=compact` and three toolsets                 |      — |                                49% |
| Own extensions off, `GOOSE_TOOL_DEFERRAL=lookup`, `profile=compact` |    15% | 14%, 20% after the first tool call |

- Every host reads 44% less for the same tools without any setting. A window of 16K still needs a compact
  connection together with toolsets or a host that loads tools on demand; `docs/small-context-hosts.md` has the
  settings.
- Hosts cache the tool list. After changing the URL, the connection has to be refreshed or re-added.
- A host that shows views but ignores `visibility` would offer the demoted tools to its model. Such a host needs
  `ui=off`, and then loses the views.
- With limits gone from compact schemas, a model can send a value that is too long. It is told the limit and
  tries again; nothing invalid is stored.
- A view on a read-only connection shows the same data without its controls. What a view cannot do there it
  says in the account's language, also for a control that was missed: a call to a tool the connection does not
  have is answered as "read-only connection", not with the SDK's English message.
- Calls with arguments a schema refuses now appear in the tool-call records and in the traffic figures, as
  errors with the code `VALIDATION`. Before, the SDK answered them and nothing was recorded.
- On a compact connection a model gets a long list a few rows at a time. Reading all of it takes several calls;
  the instructions tell the model to narrow the filter first. Lists that take no `page` are treated as records.
- A record over the budget loses its middle. On a connection with views the view shows all of it; with `ui=off`
  the rest can only be read in the SRM itself.
- An error over the budget is shortened the same way, and a call with many faults names five of them. The
  tool-call record keeps the first 1,000 characters of the whole message.
- A request whose address carries anything unknown fails. A host that appends parameters of its own to the
  address would be refused; Goose does not, and no other host was tried with a query string.
- OAuth is unaffected: the protected resource stays `<host>/mcp`, the query string is not part of it. Connectors
  of Claude and ChatGPT were not tested with a query string; they do not need a compact profile.
- The figures count prompt content with the Gemma 3 vocabulary; the model's chat template adds its own framing.
  How well a 16K model picks tools from names alone was not measured, because no such model ran in the test
  environment.
