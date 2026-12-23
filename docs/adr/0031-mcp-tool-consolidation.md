# ADR-0031: Fewer, broader MCP tools

## Status

Accepted. Changes tool names given in ADR-0010, ADR-0012, ADR-0017 and ADR-0018.

## Context

The server offered up to 143 tools to the model. Every definition takes context, and near-identical tools make
the model choose wrongly. Some tools also depended on the model remembering a step: a supplier duplicate check
only helped if it was called before the registration.

## Decision

A tool is merged or hidden when one of these holds:

1. **The operation should do it itself.** Checks and suggestions belong inside the write they protect.
2. **It is the same question with another parameter**: list and get of one library, or two metrics with the same
   input and permission.
3. **A person does it with a button in a view**: opening a file, marking as read, resending. It stays registered
   with `visibility: ['app']`.

| Before                                    | Now                                                            |
| ----------------------------------------- | -------------------------------------------------------------- |
| `supplier_check_duplicates`               | inside `supplier_create` and `onboarding_invite`               |
| `rfx_suggest_suppliers`                   | in the draft returned by `rfx_create`, `rfx_update`, `rfx_get` |
| `bom_sourcing_coverage`                   | `bom_explode` with `sourcing=true`                             |
| `rfx_cost`                                | `rfx_compare` with `lineId`                                    |
| `inspection_sampling`                     | `inspection_plan_get` with `lotSize`                           |
| `contract_renew`, `contract_amend`        | `contract_derive` with `relation`                              |
| `analytics_delivery`, `analytics_quality` | `analytics_performance` with `metric`                          |
| `contract_template_get`                   | `contract_template_list` with `templateId` or `code`           |
| `evaluation_template_get`                 | `evaluation_template_list` with `templateId` or `code`         |
| `esg_questionnaire_get`                   | `esg_questionnaire_list` with `code`                           |
| `import_get`                              | `import_batches` with `batchId`                                |
| `notification_settings_set`               | `notification_settings` with `preferences`                     |

Now app-only: `supplier_document_open`, `car_attachment_open`, `ncr_attachment_open`, `ppap_file_open`,
`esg_file_open`, `asn_packing_open`, `asn_get`, `price_get`, `risk_recompute`, `notification_read`,
`onboarding_invitation_resend`.

**Duplicates.** The same business registration number is always refused. A similar supplier name, or an item with
the same name and specification, drawing number or maker part number, returns `CONFLICT` with the matches. After
the user confirms, the call is repeated with `allowSimilar=true`.

**Create and update pairs stay separate.** Their required fields differ and updates can mail suppliers, so a merged
schema would have to make everything optional and would cause more wrong calls than it saves.

## Consequences

- The model sees at most 120 tools instead of 143. 190 are registered instead of 202.
- Old names are gone without aliases. Clients must reconnect or refresh their tool list, and saved prompts that
  name an old tool need the new name.
- Migration 0019 carries an administrator's switch-off to `contract_derive` and `analytics_performance` if either
  old tool was off. Switches of tools absorbed into an existing tool are dropped, because carrying them over would
  turn off the wider tool. An administrator who had switched off `rfx_cost`, for example, must review `rfx_compare`.
- Sampling can no longer be calculated without an item.
- `notification_settings` can write, so hosts may ask for confirmation when it is only read.
