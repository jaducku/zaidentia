# ADR-0008: Bulk import is a validated batch committed from the view

## Status

Accepted

## Context

Customers start with existing data: supplier lists, item masters and BOMs kept in Excel or exported from an old ERP. Entering them one by one through the model is slow and error-prone. Rows can also arrive from the conversation itself, when a user pastes a table into Claude or ChatGPT.

Constraints:

- All business screens are MCP Apps (ADR-0001). A view cannot send our session cookie, and there is no separate upload page.
- There is no server-side AI (ADR-0002), so column mapping and validation must be deterministic.
- A wrong bulk change is expensive to undo, so a person must see the effect before anything is written.

## Decision

**Two steps: stage, then commit**

- Staging parses the input, validates every row against the current data and stores an `import_batches` row: the rows, and a report with an action per row (create, update, skip, error) and its issues. Master data is not touched.
- Committing is an app-only tool (`import_commit`). The model can stage and explain a batch but cannot commit it.
- Commit re-validates inside one transaction, because the data may have changed since staging. It then applies each row through the regular domain services (`SupplierService`, `ItemService`, `BomService`). Numbering, duplicate checks, cycle checks and per-record audit entries are therefore the same as for single entries.
- Mode `all` commits nothing if any row has an error. Mode `valid_only` skips error rows. Each operation runs in a savepoint, so a row that fails late is skipped without aborting the rest.
- A validated batch can be committed for 24 hours. After that it must be uploaded again.

**Two inputs**

- `import_stage` (model-visible) takes rows as JSON keyed by template headers or column keys. This is for tables pasted into the conversation.
- `import_stage_file` (app-only) takes an xlsx or csv file that the view reads with a file input and sends as base64. The limits are 5 MB and 2,000 rows.
- CSV may be UTF-8 or CP949, which is what Excel on Korean Windows writes. Legacy `.xls` is rejected with a hint to save as `.xlsx`.
- Before an xlsx is parsed, the uncompressed size is checked from the zip central directory, as a guard against zip bombs.

**Rules per kind**

- Suppliers are created as 잠재 (prospect). Registered business numbers are skipped, not updated: identity and status stay with onboarding.
- Items are matched by code. Existing items are updated in the non-empty cells only; blank cells never erase a value. Item type and unit cannot change.
- BOM rows are grouped by parent, type and revision, and each group is imported whole or not at all. A draft revision has its lines replaced. A released or obsolete revision is refused.
- Cycles between BOMs in the same file are reported.

**Templates and reports**

- The template and the validation report are xlsx files generated on request. They are served through 10-minute HMAC-signed links (`/imports/template/:kind`, `/imports/:id/report`).
- The report is the uploaded rows plus result and message columns. It can be fixed and uploaded again: the added columns are ignored.

## Consequences

- Imports and single entries cannot drift apart, because both go through the same services.
- A large import runs many small queries in one transaction (2,000 rows take seconds, not minutes). Bigger migrations are split into several files.
- Tool arguments carry the file as base64, so the 5 MB limit also keeps MCP messages reasonable.
- Adding a new import kind means adding a column spec and a planner. The view and the tools are generic.
