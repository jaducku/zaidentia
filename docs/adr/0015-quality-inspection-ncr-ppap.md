# ADR-0015: Supplier quality — incoming inspection, nonconformance (NCR/8D), PPAP

## Status

Accepted

## Context

Goods receipt (ADR-0014) records accepted and rejected quantities, but nothing says how many parts were checked, against which specification, or what happened to a bad lot. Suppliers learn about defects by phone and answer by e-mail. New parts and tooling moves are approved in a binder. Manufacturing customers expect three things:

- sampling to a standard;
- a nonconformance report that ties a defect to a lot, a disposition and an 8D answer;
- a PPAP record before mass supply starts.

## Decision

### Incoming inspection

**Plans.** An inspection plan (`inspection_plans`) belongs to an item, optionally for one supplier. A supplier-specific plan wins over the generic one. Its mode is one of:

- `aql` — ISO 2859-1 / ANSI Z1.4, general inspection level II, normal single sampling. The table is coded in `modules/quality/sampling.ts`: code letter from the lot size, sample size, Ac/Re, following the arrows;
- `fixed` — a fixed sample size and acceptance number;
- `full` — 100 % inspection, accept on zero defects;
- `skip` — no inspection.

Characteristics are measured (LSL/USL, unit) or attribute, and may be **critical**. Saving needs `quality:manage` and bumps the plan revision. Items without a plan are accepted at receipt, as before.

**Lots.** `po_receive` calls a quality hook. For every receipt line with accepted quantity and an active plan, it opens an inspection lot (`IL-YYYY-#####`). The lot is a snapshot: sampling plan, characteristics, plan revision.

The order cannot complete or be short-closed in two cases:

- while a lot is pending;
- while a rejected lot has no disposition.

`po_get` shows the reason, and every receipt line shows its inspection status.

**Judgment.** `inspection_record` (`quality:write`, app-only) takes inspected quantity, defects and optional measurements for each characteristic. The decision is computed, never chosen:

- a measurement outside the limits counts as a defect;
- the lot is rejected when defects ≥ Re, or on any defect of a critical characteristic.

A rejected lot opens an NCR automatically and mails the order owner. An accepted lot lets the order complete.

### Nonconformance reports (NCR)

`ncrs` (`NCR-YYYY-#####`) have a source: `incoming` (automatic), `process`, `customer` or `other` (`ncr_create`). Each report carries:

- defect type, severity, LOT, affected and defective quantity;
- an optional cost claim;
- attachments (photos, measurements).

```
open ──issue──▶ issued ──close──▶ closed
  └──────── cancel (not for incoming) ────▶ cancelled
```

**Disposition** (`ncr_dispose`, `quality:manage`, once). For an incoming lot it moves quantity from accepted to rejected on the receipt and the order line, so the line reopens for a replacement:

| Disposition       | Quantity moved to rejected     |
| ----------------- | ------------------------------ |
| return, scrap     | the whole lot                  |
| sort              | the defectives found (entered) |
| rework, use_as_is | none                           |

**Issue.** `ncr_issue` needs an active portal user at the supplier and mails the report. With `request8d` it also drafts and issues a corrective action request (`source: quality`, ADR-0013) with D3/D4 findings and a 7-day reply. The supplier answers it in the existing CAR flow.

**Portal.** The supplier sees issued and closed reports only, with inspection results, disposition, claim and attachments. They acknowledge once, either agreeing or disputing; a dispute needs a reason. The owner is mailed.

**Close.** Incoming NCRs need a disposition, and the linked CAR must be closed or cancelled. Incoming NCRs cannot be cancelled; use-as-is is the way to accept a lot after all.

### PPAP

`ppap_submissions` (`PPAP-YYYY-#####`) cover a supplier and item. Each has:

- a submission level 1–5 (AIAG defaults; level 3 is all 18 elements except physical ones);
- a reason (new part, engineering change, tooling, ...);
- the element list. Element 18, the part submission warrant, is always included.

Only one open PPAP is allowed per supplier and item.

```
draft ──request──▶ requested ──supplier submits──▶ submitted ──approve──▶ approved
                       ▲                               │
                       └─────── reject (round+1) ◀─────┤
                                                       └──interim──▶ interim ──resubmit──▶ submitted
```

- **Request** mails the supplier with a due date, default 21 days.
- **Upload.** In the portal the supplier uploads files per element for the current round, and may add notes. Physical elements (samples, master sample, checking aids) can be answered with a shipping note.
- **Submit** needs evidence for every pending or rejected element.
- **Review** (`ppap_review`, `quality:manage`) judges each submitted element:
  - `approved` — every element accepted. The supplier becomes `approved` on the item's AVL.
  - `interim` — some elements open, with an expiry date. The AVL becomes `conditional` with that `validTo`, and the supplier resubmits the open elements.
  - `rejected` — the rejected elements return for a new round with a new due date. A comment is needed.
- The AVL is never downgraded from approved to conditional, and a suspended entry is left alone. Each decision is kept in `ppap_reviews`.

**Clock.** The hourly `quality-clock` job sends each reminder once (reminder stage per PPAP):

- due in 5 days, and overdue to the supplier and the owner;
- interim expiry 14 days before, and on expiry.

### Metrics and permissions

- **Metric.** `inspection_lar`, the lot acceptance rate: accepted ÷ judged lots received in the period. It is a new evaluation metric source next to `po_otd` and `receipt_ppm`.
- **Permissions.**
  - `quality:read` — buyers, managers, engineers, executives.
  - `quality:write` — the quality role: record inspections, write and issue NCRs, draft and request PPAPs.
  - `quality:manage` — quality role: inspection plans, dispositions, PPAP decisions. It is new; system roles are re-synced at bootstrap.
- **Tools.**
  - App-only in the `quality` view: recording, dispositions, issuing, closing, cancelling, attaching, requesting and judging.
  - Conversational: plans, NCR drafting and PPAP drafting.

## Consequences

- "브라켓 하우징 수입검사 AQL 1.0, 피치 42±0.1 치명 항목으로 등록해줘" sets up inspection. Receipts then queue lots with the right sample size.
- A defect is one record: lot → NCR → disposition → order quantities → 8D → close. The supplier sees the same record in the portal.
- PPAP approval qualifies the source in the AVL, so sourcing and orders see it.
- Lot acceptance rate is measured for evaluations.
- Not implemented yet:
  - switching rules (tightened/reduced inspection);
  - skip-lot;
  - SPC charts;
  - gauge R&R records;
  - customer-specific PPAP forms;
  - warranty claims and cost recovery accounting (with ERP integration).
