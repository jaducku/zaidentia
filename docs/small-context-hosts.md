# Small context windows: Goose with a local model

How to connect a host whose model has a small context window, such as Goose with a model served by LM Studio at
16,384 tokens. ADR-0032 has the reasons; this page has the settings and what they cost.

All figures are tokens of prompt content counted with the Gemma tokenizer, for an account with every permission and
Korean as its language. Goose figures come from the requests the Goose 1.64 command line really sent, with the
address as each table gives it; adding `ui=off` moves them by 25 tokens at most. An account with fewer permissions
lists fewer tools and costs less.

## What goes wrong without settings

| Setup                                           | First request to the model | Share of 16,384 |
| ----------------------------------------------- | -------------------------: | --------------: |
| Before ADR-0032: fresh Goose install, plain URL |                     63,650 |            388% |
| Now: fresh Goose install, plain URL             |                     37,944 |            232% |

Two things fail at once:

- **The tool list does not fit.** Goose sends the full definition of all 120 tools with every request.
- **Goose does not know the window.** It asks the model server for the size. When the answer carries none, as
  with the model list of LM Studio's OpenAI-compatible API, Goose assumes 128,000. It then never summarizes the
  conversation, and the model server rejects the request with a context-length error.

## Recommended setup

Four settings. The first two are Goose's, the third is the SRM address, the fourth frees space.

```yaml
# ~/.config/goose/config.yaml (Windows: %APPDATA%\Block\goose\config\config.yaml)
GOOSE_CONTEXT_LIMIT: 16384 # the context length set in the model server
GOOSE_TOOL_DEFERRAL: lookup # list tool names only; load a definition when the model asks for it

extensions:
  srm:
    enabled: true
    type: streamable_http
    name: srm
    description: Zaidentia SRM
    uri: "https://<mcp-host>/mcp?profile=compact" # Goose command line: ?profile=compact&ui=off
    headers:
      Authorization: "Bearer <personal access token>"
    timeout: 300
```

Goose Desktop shows the SRM views, so it keeps `?profile=compact`. The Goose command line cannot show them: there
the address is `?profile=compact&ui=off`, and the server then words its instructions and results for a host
without screens (see [Other options](#other-options)).

1. **`GOOSE_CONTEXT_LIMIT`** makes Goose summarize the conversation at 80% of the real window (13,107 tokens)
   instead of running into the limit. It can also be set as an environment variable.
2. **`GOOSE_TOOL_DEFERRAL: lookup`** puts only the tool names in the prompt (about 950 tokens for 120 tools). The
   model calls `enable_tools` with the names it needs and gets their definitions on the next turn.
3. **`?profile=compact`** shortens what the server sends: definitions without lengths and upper limits, short
   instructions with a line that maps business words to tool names (`발주 po_*`), and results within a budget. A
   long list comes as a page that fits in about 800 tokens and ends with the `page` and `pageSize` to read on
   with; a single record is sent whole up to about 1,500 tokens, and beyond that with its middle left out and a
   line that says so.
4. **Goose's own extensions** (developer, analyze, apps, extension manager, summon) add about 3,350 tokens to
   every request in a fresh install, a fifth of the window, and stay loaded with deferral on. Switch off the ones
   SRM work does not use, on the Extensions page or with `goose configure`.

The token comes from the console (내 MCP 토큰). It is stored in the config file as plain text, so treat the file
as a secret; a token can be revoked in the console at any time. A short extension name such as `srm` keeps the
name list short, because Goose prefixes every tool name with it.

| Setup                                            | First request | After one list call |
| ------------------------------------------------ | ------------: | ------------------: |
| Recommended, Goose's own extensions off          |   2,291 (14%) |         3,275 (20%) |
| Recommended, Goose's own extensions as installed |   5,643 (34%) |         6,627 (40%) |

Each tool the model enables adds its definition (200 tokens at the median, 874 for the largest). A list page
adds about 800 tokens at most and a single record about 1,500 (on the demo data: 812 and 1,530 at the most,
counted with the Gemma tokenizer). Start a new session for a new task: enabled tools and old results stay in
the window until Goose summarizes.

`GOOSE_TOOL_DEFERRAL_ALWAYS_LOAD: "srm__supplier_search,srm__po_list"` keeps the named tools loaded from the
start and saves the extra turn for the tools used in every session.

## Without deferred loading: toolsets

For hosts that cannot load tools on demand, or when a model does not handle `enable_tools` well, list fewer tools
instead. `toolsets` offers the model only the chosen work areas plus the three `core` tools.

```yaml
extensions:
  srm:
    uri: "https://<mcp-host>/mcp?profile=compact&toolsets=orders,suppliers,items"
```

| Work              | `toolsets=`                                           | Tools | Tokens |
| ----------------- | ----------------------------------------------------- | ----: | -----: |
| Purchase orders   | `orders,suppliers,items`                              |    18 |  3,745 |
| Sourcing          | `rfx,prices`                                          |    14 |  3,403 |
| Sourcing, all     | `rfx,auctions,prices,suppliers`                       |    22 |  5,738 |
| Contracts         | `contracts,suppliers`                                 |    18 |  4,163 |
| Engineering       | `bom,avl,items`                                       |    17 |  3,565 |
| Incoming quality  | `quality`                                             |    16 |  3,320 |
| Quality, all      | `quality,performance`                                 |    30 |  6,527 |
| Supplier base     | `onboarding,suppliers,imports`                        |    15 |  2,778 |
| Risk and ESG      | `risk,suppliers`                                      |    24 |  4,795 |
| Approvals, to-dos | `approvals,notifications`                             |     9 |  1,357 |
| Management view   | `analytics,approvals,notifications` with `readonly=1` |    13 |  2,495 |

`docs/mcp-catalog.md` lists every toolset with its cost. Adding `readonly=1` removes the tools that change data,
which is most of the cost of an area: the purchase-order set drops from 3,745 to 1,304 tokens.

The rows of a result name the records the tools of the same area take: a quality row and an inspection plan give
the supplier's code, an AVL row the supplier's id. Add `suppliers` (4 tools, 827 tokens) to a set when the work
starts from a supplier's name instead, since `supplier_search` is what turns a name into a code and an id.

| Setup, no deferred loading                                             | First request | After one list call |
| ---------------------------------------------------------------------- | ------------: | ------------------: |
| `profile=compact`, three toolsets, Goose's own extensions off          |   4,689 (29%) |         5,435 (33%) |
| `profile=compact`, three toolsets, Goose's own extensions as installed |   8,040 (49%) |         8,786 (54%) |
| the first with `readonly=1`                                            |   2,333 (14%) |         3,079 (19%) |
| `profile=compact&readonly=1`, every area                               |  13,306 (81%) |        14,052 (86%) |
| `profile=compact`, every area                                          | 30,138 (184%) |                   — |

The last two rows show the limit: without deferred loading, a 16K window needs toolsets.

Several extensions can point at the same server with different toolsets, to be switched on per task. Each one
repeats the three `core` tools (289 tokens).

## Other options

- **`ui=off`** is for hosts that cannot show MCP App views, such as the Goose command line. The server then
  serves no views, lists none of the tools that only views call, drops `form_open`, and tells the model that
  there is no screen: results have to be given in text, and approvals and similar decisions cannot be made over
  this connection. On a compact connection the results are text only, errors included. Goose Desktop shows the
  views; leave it out there.
- **`readonly=1`** is also a safety setting for unattended or exploratory use: nothing on that connection can
  change data, from the model or from a view. The views show the same data without their buttons, and looking
  something up stores nothing; the server still records the calls themselves.
- The instructions follow the connection: a rule about a tool is said only where that tool is offered.
- Option names are read without regard to capitals, `-` and `_` (`readOnly=1` works, and so does `toolset=`).
  Anything else the server does not know, a name or a value, is refused with HTTP 400 instead of being ignored,
  and so is `toolsets=` without a name: a mistyped `readonly` must not come out as a connection that can write.
- `srm_whoami` reports the connection's profile, so a person can ask the assistant which one is in effect.

## If it still does not fit

- "Context length exceeded" from the model server: `GOOSE_CONTEXT_LIMIT` is missing or larger than the context
  length the model was loaded with.
- The tool list did not change after editing the address: hosts cache it. Restart the session, or switch the
  extension off and on.
- Goose reports that the extension failed to start: the address may carry an option or a value the server does
  not know, which it refuses with HTTP 400. Goose does not show the reason; the console's traffic page lists the
  request under recent errors as `invalid_profile`, with what is valid.
- Long lists come a few rows at a time: ask for a narrower filter (a supplier, a status, a period) instead of a
  whole list, or let the assistant read on with the `page` and `pageSize` each result ends with; no row is
  skipped that way. The view, where the host shows one, always has the page that was asked for.
- A long record arrives with its middle left out. Where the host shows views, the view has all of it; on a
  text-only connection the rest can only be read in the SRM itself.
- The model server's context length is the remaining lever. A larger window costs memory and speed on the
  machine that runs the model; this was not measured here.

## What was not measured

No local model ran in the test environment: Goose talked to a stand-in that answers like LM Studio's
OpenAI-compatible API and records each request. The sizes above are exact for what Goose sends, but how reliably
a given model picks the right tool from a name list, or calls `enable_tools` at all, has to be tried on the model
itself. If it struggles, use toolsets without deferred loading: the model then sees complete definitions for a
small number of tools.
