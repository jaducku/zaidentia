# ADR-0024: Generic input forms for write tools

## Status

Accepted

## Context

Business screens are MCP App views (ADR-0001). Each view shows lists and details, and some views edit in place: evaluation scores, RFx answers, contract comments.

Most write tools had no input screen. `supplier_create`, `po_create`, `ncr_create` and about 40 others take their input only from the model. The console catalog showed these tools with a "화면" badge, because the tool's result opens a view. Users read the badge as "this tool has an input screen". When they asked for the supplier registration screen, the model correctly answered that there is none.

Writing a hand-made form for each of 40 tools would duplicate the validation rules already in the tools' Zod schemas, and the two would drift.

## Decision

- Add one tool, `form_open`, with one view, `forms`. Its input is `{ tool, prefill? }`. `tool` is one of `FORM_TOOLS`, the write tools whose own view does not already edit in place.
- The form is built from the target tool's Zod input schema, converted with `z.toJSONSchema(..., { io: 'input' })`. The schema stays the single source of truth for fields, types, required fields, defaults and enum values.
- The server adds the metadata the schema does not carry:
  - Korean labels per field name, with per-tool overrides for top-level fields and `parent.field` overrides for nested ones;
  - lookups: which list tool to search for a reference field (`supplierId` → `supplier_search`, `poId` → `po_list`, ...) and whether to store the id or the code;
  - loaders for update forms: once the record is chosen, the view calls its get tool and fills matching scalar fields.
- The schema and metadata travel in `_meta.viewOnly`, so they do not fill the model's context. If a host drops `_meta`, the view calls `form_open` again for them.
- The form submits by calling the target tool. All validation and permission checks stay in that tool.
  - Optional fields the user left empty are not sent.
  - In update forms, loaded values are sent only when the user changed them.
  - On success, the view reports the result to the model with `updateModelContext`.
- `form_open` itself needs only `masterdata:read`. It refuses a target tool that the user may not call or that the administrator turned off.
- The console catalog marks these tools "입력 화면". The old "화면" badge is renamed "결과 화면".

## Consequences

- Every write tool has an input screen in hosts that render MCP Apps (Claude, ChatGPT).
- A field added to a tool's schema appears in its form without view changes. A new reference field needs a lookup entry, or it falls back to a text box.
- Generic forms are plainer than hand-made ones. Cross-field rules ("itemId or itemCode") are explained by help text and enforced by the tool, not by the form.
- Hosts that do not render MCP Apps (Claude Code, Cowork) still have no screen. There the model asks for the values in conversation.
