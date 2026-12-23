# ADR-0017: Spend, savings and supplier performance analytics

## Status

Accepted

## Context

Every figure purchasing reports already lives in the SRM: order lines, receipts, inspection lots, NCRs, RFx awards and auctions. Until now each module showed only its own numbers. Management asks the same questions every month:

- Where does the money go?
- How much did sourcing save?
- Who delivers late, and who ships defects?

Suppliers ask how they are measured.

Orders come in several currencies. ERP integration comes later (feature map), so no exchange rates arrive from outside. There is no server-side AI (ADR-0002). Every number must be computed by fixed rules a buyer can check against the source documents.

## Decision

### One cube, computed on read

The analytics are SQL aggregations over the transactional tables, run when a tool is called. There are no snapshot tables and no nightly job. A per-customer installation holds years of orders, not billions, and computing on read means a figure never disagrees with the document it came from.

- **Dates.** Dates are Korean calendar days (`Asia/Seoul`).
- **Period.** The default is the current year to date. A period may span at most three years.
- **Comparison.** Each period is compared with the same days one year earlier; 29 February becomes the 28th.

### Base currency and exchange rates

All amounts are converted to KRW (`BASE_CURRENCY`).

- **Rates.** `exchange_rates` hold one rate per currency and `validFrom` date: KRW per one unit of the currency. A transaction uses the latest rate valid on its date.
- **Missing rates.** An amount without a rate is not guessed. It is left out of the totals and reported per currency as "unconverted".
- **Maintenance.**
  - `fx_rate_list` flags currencies that orders use but that have no rate.
  - `fx_rate_set` (masterdata:write) upserts a rate.
  - `fx_rate_delete` (app-only) removes one.
  - Both writes are audited.

Rates are entered by hand until ERP or a bank feed supplies them.

### Spend

Spend has two bases:

| Basis             | What counts                                                                                                                                       | Date             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Ordered (default) | Open lines of issued, confirmed and closed orders, qty × unit price. A closed order counts what was received, so short-closed remainders drop out | Order issue date |
| Received          | Accepted receipt quantities × the order line price                                                                                                | Receipt date     |

- **Contracted.** A line is contracted when it was priced from the price master or an RFx award, or the order came from an RFx, an auction or a contract (`source` other than manual). Contracted share is the headline compliance figure.
- **Dimensions.** `analytics_spend` groups by supplier, category, subcategory, item, month, buyer or order source. It can split each row by a second dimension (the top 10 children). It filters by supplier, category (including its descendants) and item.
- **Ranking.** Rows are ranked with ABC classes: A up to 80 % of cumulative spend, B up to 95 %, C the rest. Rows past `top` fold into "기타".
- **Item rows** also carry quantity, unit of measure and average price.

### Savings

Savings are measured on awards in the period:

- RFx awards, priced at the awarded quote line;
- awarded auctions, priced at the winning supplier's lowest bid.

Savings are (baseline − award price) × awarded quantity. The baseline is the first of these that exists:

| Baseline                                                                                   | Type             |
| ------------------------------------------------------------------------------------------ | ---------------- |
| Last order price for the item and currency before the award, excluding this event's orders | hard (원가 절감) |
| Price master price valid the day before the award                                          | hard             |
| The line's target price                                                                    | soft (원가 회피) |
| Average first-round quote (RFx)                                                            | soft             |
| Auction baseline total, then ceiling total, spread over lines in proportion to the award   | soft             |

- **Hard savings** compare against a price the company was actually paying.
- **Soft savings** avoid a cost that was only quoted or targeted.
- **Negative savings** are kept, because a price rise is part of the result.
- **No baseline.** Awards without any baseline are listed but count as zero.

**Price effect (PPV).** The price effect compares this period's ordered quantity at the average price of the 365 days before with what it actually cost. It covers items bought in both windows, and comes with a price index (100 = unchanged).

### Delivery (OTD)

A line's due date is the supplier's promised date, else the need date. `PO_OTD_GRACE_DAYS` (1 day) applies, as in the `po_otd` evaluation metric, so both report the same figure.

- **On time.** The line was fully received by due + grace.
- **Late.** The line was received after due + grace, or is still open past it.
- **Pending.** The line is open and not yet due. Pending lines are shown but are not in the rate.
- **Short-closed.** Incomplete short-closed lines are excluded.

Overdue open lines are listed regardless of the period, so nothing late hides outside it.

### Quality

- **PPM.** Rejected ÷ received quantity × 10⁶, on receipts.
- **LAR.** Accepted ÷ inspected lots, by inspection date.
- **NCRs.** Non-cancelled NCRs by creation date, with claim amounts converted to KRW, and the top defect types.

### Targets

`KPI_TARGETS` are constants: OTD 95 %, PPM 500, LAR 98 %, contracted share 80 %. Charts draw them as a dashed line, and the text states whether each target was met. They become configurable when a customer asks.

### Permissions

| Permission        | Grants                                        | Roles                                         |
| ----------------- | --------------------------------------------- | --------------------------------------------- |
| `analytics:read`  | Overview, delivery, quality, supplier reports | buyer, purchasing manager, quality, executive |
| `analytics:spend` | Spend and savings amounts                     | buyer, purchasing manager, executive          |

Quality engineers see delivery and quality without purchase amounts. For them, `analytics_overview` and `analytics_supplier` omit the spend and savings sections and say so.

### Tools and views

- Conversational tools render the `analytics` view: `analytics_overview`, `analytics_spend`, `analytics_savings`, `analytics_delivery`, `analytics_quality`, `analytics_supplier`, `fx_rate_list` and `fx_rate_set`. ADR-0031 merged delivery and quality into `analytics_performance`.
- The view has period presets, drill-down (click a row to filter or split), bar charts with hover values, and a table beside every chart.
- The text result summarises the headline figures for the model.

### Portal

A supplier's own KPIs (`GET /portal/api/kpi`, page 성과 지표) are always scoped to its session's supplier. They show:

- OTD, PPM and LAR by month over 3–24 months, against the targets;
- open overdue lines;
- the last rejections and defect types.

They never show amounts, prices or other suppliers.

## Consequences

- "올해 지출 상위 협력사", "카테고리별로 협력사 나눠서", "상반기 절감 실적" or "대명금속 납기·품질 추이" are answered from live data, with a view to drill into.
- The evaluation metrics and the analytics share their definitions, so a supplier's scorecard and its report agree.
- Suppliers see the same delivery and quality figures that purchasing sees.
- Limits:
  - Exchange rates are manual.
  - Savings ignore volume and specification changes between the baseline and the award.
  - Spend is order-based; invoices arrive with ERP.
- Not implemented yet:
  - configurable targets;
  - export to Excel;
  - forecasts and budgets;
  - should-cost comparison against the cost breakdowns.
