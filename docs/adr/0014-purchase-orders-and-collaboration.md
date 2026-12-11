# ADR-0014: Purchase orders and supplier collaboration (confirmation, changes, ASN, goods receipt)

## Status

Accepted

## Context

After an award, buyers place purchase orders, chase confirmations by phone and keep delivery dates in spreadsheets. Suppliers change dates by e-mail. The receiving dock learns what is coming when the truck arrives. ERP integration is deferred by decision, so the SRM has to hold the order itself. It also has to measure on-time delivery and the reject rate, which the evaluation module (ADR-0013) needs.

## Decision

**Orders.** A purchase order (`purchase_orders`, `po_lines`) has one of three sources:

- **an awarded RFx** — the awarded lines of one supplier, for the quantity not yet ordered against each award, at the award price;
- **an awarded reverse auction** — the winner's lowest bid prices, one order per auction;
- **manual** — the supplier must be approved, and each line takes the price-master tier valid today for that quantity, or an explicit unit price.

The supplier must be `approved`. Numbers are `PO-YYYY-#####`. A draft is edited freely (`po_update`).

```
draft ──submit──▶ approving ──approved──▶ issued ──supplier confirms──▶ confirmed ──all received──▶ closed
  │   (covered by award) ─────────────────▲   │                             │ short close
  └────────── cancel ◀──────────────────────────┴─────────────────────────────┘ (nothing shipped or received)
```

**Approval.**

- `submit` needs an active portal user at the supplier.
- If every line stays within an award — same supplier, quantity within the awarded remainder, price not above the award — the award approval stands and the order is issued directly.
- Otherwise the generic approval engine runs with subject `purchase_order`:
  - default line: purchasing manager, plus an executive from 100M KRW;
  - the snapshot shows each line against the price master and the award, with the counts above master and without a master price.
- A rejected or withdrawn approval returns the order to draft.

**Issue and confirmation.**

- Issuing mails the supplier a portal link and sets an acknowledgement due date of 3 days.
- In the portal the supplier confirms every open line with a promised date. They may also change the quantity or the price, or split a line into dated deliveries.
- If nothing deviates (promised ≤ requested date, same quantity and price, no split), the order is confirmed at once.
- Otherwise the answer becomes a **confirmation proposal** that the buyer accepts or rejects. Rejecting needs a response.

**Change requests** (`po_change_requests`) are numbered, immutable records of operations:

- `update` — quantity, price, requested date (buyer), promised date (supplier);
- `split` — parts must add up to the line quantity;
- `cancel`;
- `add` — buyer only.

Each request carries the order revision it was made against and is rejected if the order has moved on. One open request at a time:

- A buyer change to an **issued** order (not yet confirmed) applies at once, bumps the revision, resets the acknowledgement date and asks the supplier to confirm again.
- On a **confirmed** order the other party must accept. Suppliers can propose dates, quantities, splits and cancellations, but never move the requested date.
- Lines that have shipped or received goods cannot be cancelled or split, and their quantity cannot drop below what has moved.

**Shipping notices (ASN).**

- On a confirmed order the supplier registers what ships: per-line quantity ≤ ordered − received − in transit, LOT, carrier, tracking and an optional packing list (PDF, image or xlsx).
- The ship date must be within ±30 days.
- The owner is mailed, and an ASN can be cancelled until it is received.

**Goods receipt.**

- `po_receive` records accepted and rejected quantities per line. It works against an ASN, which must cover the lines, or directly.
- Accepted quantity cannot exceed the remainder, and rejects need a reason. Receipts are `GR-YYYY-#####`.
- A line is complete when accepted ≥ ordered, which records `completedOn`. The order closes automatically when every open line is complete.
- The supplier is mailed about rejects and completion.
- Rejected quantity stays open for replacement. A short close (`po_close`) ends the remainder with a reason, but only when nothing is in transit.

**Clock.** The hourly `po-clock` job sends three kinds of reminders. Each has a stored stage per order or line, so it is sent once:

- an acknowledgement reminder after the due date, to the supplier and the owner;
- a "due soon" reminder 3 days before a line's due date, unless received plus in-transit already covers it;
- a "late" notice on the day after, to the supplier and the owner.

The due date is the promised date, or the requested date when none is promised.

**Metrics for evaluation.** Two new automatic metric sources:

- `po_otd` — share of order lines due in the period that were completed by the due date plus 1 day of grace. Lines short-closed without completion are excluded.
- `receipt_ppm` — rejected ÷ (accepted + rejected) × 10⁶ over receipts in the period.

**Permissions.**

- `po:read` for buyers, managers, quality (incoming quality needs to see orders) and executives; `po:write` for buyers and managers.
- Submit, cancel, close, deciding supplier proposals and receiving are app-only tools in the `orders` view. Drafting, editing and change requests are conversational.

## Consequences

- "RFQ-2026-0012 낙찰분으로 발주 만들어줘" drafts an order with award prices; one click in the view issues it without a second approval.
- Delivery dates live in one place, with each revision and who agreed to it. `po_delivery` answers "what arrives this week" and "what is late".
- The receiving dock sees incoming shipments with LOTs before they arrive.
- OTD and PPM in supplier evaluations are measured instead of typed.
- Not implemented yet:
  - incoming inspection with sampling plans and NCRs (P4 quality); rejects are recorded with a reason only;
  - invoices and three-way match (with ERP integration);
  - blanket orders and scheduling agreements;
  - partial-line delivery schedules other than splits.
