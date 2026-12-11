# ADR-0013: Supplier evaluation (QCDD+ESG scorecards) and corrective action requests

## Status

Accepted

## Context

Manufacturers rate their suppliers once or twice a year, and the large ones quarterly. The grade drives:

- sourcing preference (who is invited to the next RFQ);
- audits and development programmes;
- for the weakest suppliers, a corrective action request (CAR) with an improvement plan.

Today this runs on spreadsheets. Each department fills in its own sheet, and purchasing merges them by hand. Nobody can tell which numbers came from where, and suppliers get a PDF with no way to respond.

## Decision

**Templates.**

- A template (`evaluation_templates`) holds weighted criteria in five areas: quality, cost, delivery, development (technology/cooperation) and ESG. It also holds a grade scale and the grades that trigger a CAR.
- Weights must add up to 100. Each criterion is one of:
  - a **rating** (1–5 by evaluators, scaled to 0–100);
  - a **metric** whose value maps to a score through bands (first band reached wins, else a fallback score).
- Metric sources:
  - `manual` — the evaluator enters the value, e.g. PPM or on-time delivery, until the quality and PO modules feed them;
  - `quality_cert` / `esg_cert` — a verified certificate valid at the period end;
  - `contract_coverage` — a signed framework or quality agreement in force;
  - `rfx_response_rate` — share of RFx invitations answered in the period;
  - `rfx_price_index` — average quoted price relative to the lowest quote, opened rounds only.
- Two starter templates are seeded once (STD-ANNUAL with 12 criteria, STD-QUARTER with 3). Saving a template bumps its revision. A cycle copies the criteria, so a later edit never changes a running evaluation.

**Cycles.**

```
draft ──start──▶ scoring ──close──▶ review ──submit──▶ approving ──approved──▶ published
  │                 │                  ▲                    │ rejected/withdrawn
  └──── cancel ─────┴──────────────────┴────────────────────┘ (back to review)
```

- A cycle picks suppliers (a list, all approved ones, or a category) and evaluators per area. Evaluators must be internal users with `evaluation:write`.
- `start` measures automatic metrics and mails the evaluators. Evaluators score in a spreadsheet-like sheet (`evaluation_sheet` / `evaluation_score_save`), one row per supplier, only for their own areas.
- Several evaluators on one area are averaged. The hourly `performance-clock` job reminds evaluators with missing scores 3 days before the due date.
- `close` refreshes the metrics and fixes the totals. In **review**, a manager can **adjust** any criterion (a score or "not applicable") with a reason. The original value stays in the adjustment record.
- A total is Σ score × weight ÷ Σ weight over the applicable criteria. N/A items drop out instead of counting as zero. Ties share a rank.
- `submit` needs every scorecard complete and starts the approval engine with subject `evaluation`. Default line: purchasing manager → executive.
- The snapshot holds the grade distribution, top and bottom five, downgrades, CAR targets and the number of adjustments.

**Publication.** On final approval, in the same transaction:

- `suppliers.grade` is updated, and the previous grade and score are kept on the scorecard;
- every supplier is mailed a link to its result in the portal;
- a draft CAR is created for each supplier whose grade is a CAR grade. It is _major_ for the lowest grade, else _minor_, and is prefilled with the weak criteria (below 60, or else the two lowest);
- the owner gets a summary.

CARs are created as drafts on purpose: a person reviews the findings and due date before anything goes to the supplier.

**Portal: results and objections.**

- Suppliers see only published results of their own company: totals, area and criterion scores, grade scale, feedback and linked CARs.
- Internal evaluator names and comments are never sent. Suppliers acknowledge the result.
- Within `objectionDays` (default 14) a supplier can file one open objection at a time, on the whole result or one criterion.
- The manager accepts it, optionally adjusting the score, or rejects it with a response. An accepted adjustment recomputes the total and the supplier grade.

**Corrective action requests.**

```
draft ──issue──▶ issued ──plan──▶ plan_submitted ──accept──▶ in_progress ──completion──▶ completion_submitted ──accept──▶ closed
                   ▲                     │ reject                 ▲                              │ reject
                   └─────────────────────┘                        └──────────────────────────────┘
(any open state ──cancel──▶ cancelled)
```

- A CAR (`corrective_actions`) can come from an evaluation, a quality issue, an audit, delivery or other sources. It has a severity, findings and due dates for the plan and for completion.
- **Issue** needs an active portal user at the supplier. The plan due date defaults to 14 days.
- The supplier answers in the portal with an 8D-style plan: containment, root cause, corrective and preventive action, owner and target date. It then reports completion with evidence files (PDF/PNG/JPEG, uploaded first and attached on submit).
- Each answer is an immutable numbered round (`car_responses`). The buyer accepts or rejects each one with a comment. A rejected plan reopens with a new due date of at least 7 days; an accepted plan sets the completion due date.
- The clock reminds the supplier 3 days before the plan due date and 7 days before the completion due date. On the due day it mails the supplier and escalates to the owner. A stored stage keeps each reminder single.

**Permissions.**

- `evaluation:read`, `evaluation:write` (score), `evaluation:manage` (cycles, templates, adjustments, objections).
- `car:read`, `car:write`.
- Quality engineers score and raise CARs but cannot run cycles. Executives read.
- Status changes (start, close, submit, cancel, adjust, resolve, issue, review, cancel CAR) are app-only tools.

## Consequences

- A buyer can say "2026 상반기 정기평가 만들어줘, 승인된 협력사 전부, 품질은 김품질" and the cycle is drafted in conversation. Scoring, adjusting and approval happen in the `performance` view.
- Every number on a scorecard is traceable: measured, entered by whom, or adjusted with a reason. The approval snapshot is what the executive signed.
- Suppliers get a structured channel for objections and improvement plans instead of e-mail.
- Not implemented yet:
  - PPM and OTD were entered manually at first. Purchase orders and receipts now provide them as the `po_otd` and `receipt_ppm` sources (ADR-0014); incoming inspection adds the lot acceptance rate `inspection_lar` (ADR-0015);
  - supplier self-assessment questionnaires (P4 ESG);
  - automatic sourcing restrictions by grade (the consequence is text for now).
