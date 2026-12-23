# ADR-0010: Price master and cost breakdowns

## Status

Accepted

## Context

Awards from P2-1 produce agreed prices, but nothing kept them. Buyers need four things:

- The price that applies to an item and supplier on a given day.
- Its history: what it was before, who changed it and why.
- A reference for new quotes: the current price, and what the part should cost.

Manufacturing buyers also negotiate on cost structure (material, process, overhead, logistics, profit), not only on the final unit price.

## Decision

**Price master (`price_records`)**

- The key is item × supplier × currency × quantity tier (`min_qty`, 0 = every quantity). The validity range is `valid_from`…`valid_to`, where an open end means "until replaced".
- Each record also holds the unit of measure, lead time, MOQ and payment/delivery terms, plus where it came from (`rfx` award, `manual`, `import`) and a reason.
- Keys have at most one active record per day. A new record:
  - **closes** an earlier open record the day before it starts;
  - **supersedes** records that start inside its range.

  Nothing is deleted. Ending a price sets its last day, and ending a future price before it starts cancels it. Every change is audited (`price.set`, `price.end`, `price.cancel`) with its reason.

- The state (`current`, `future`, `expired`, `superseded`, `cancelled`) is computed for an `asOf` date (default: today in the plant's time zone). This answers "what did we pay on date X".
- **An approved award writes prices** in the approval transaction (`recordFromAward`), valid from the approval day, with the RFx and award as source. The buyer has nothing extra to do.
- Tools:
  - `price_set` is model-visible. It is used for annual negotiations and contract changes; its description asks the model to confirm the amount, the period and the reason first.
  - `price_end` is app-only.
  - Suppliers see their own active and recent prices in the portal, without internal reasons or the names of the people who entered them.

**Cost breakdowns**

- An RFx chooses `costBreakdown`: `none`, `optional` or `required`.
- When requested, suppliers enter per-unit cost lines by category in the portal quote form. The lines must add up to the quoted unit price, with a tolerance of 0.5 % or one minor unit. A mismatch is rejected with the line number.
- Breakdowns are stored per quote line (`cost_breakdowns`). They follow the same sealing as prices: nobody reads them before the round is opened.

**Should-cost (`should_costs`)**

- This is the internal per-unit reference cost of an item, by the same categories, with a free-text basis (for example a material index or standard hours).
- New entries do not overwrite; the latest one applies and older ones stay as history.

**Comparison**

- `rfx_compare` shows two references for each line:
  - the lowest current base-tier price in the RFx currency;
  - the should-cost.

  This replaces the "last award price" shown in P2-1. Each quote cell adds its difference to the should-cost and a marker when it has a breakdown.

- `rfx_cost` (now `rfx_compare` with a `lineId`, ADR-0031; view `rfx`, kind `rfx_cost`) compares each supplier's category totals with the should-cost and flags categories more than 10 % above it. These are the negotiation points.
- Award approval snapshots now carry the current price and the should-cost.

## Consequences

- Buyers and approvers always see the agreed price next to new quotes, and suppliers see the same agreed prices in the portal.
- Purchase orders (P4) can price lines from the master by `asOf` and quantity tier without asking anybody.
- The comparison does not convert currencies. References only appear when they are in the RFx currency. Exchange rates are out of scope until the ERP integration.
- Price import from Excel is not implemented yet. The `import` source value is reserved for it.
