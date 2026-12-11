# ADR-0009: Sealed RFx and a generic approval engine

## Status

Accepted

## Context

P2 adds sourcing: RFI/RFQ/RFP, supplier quotes through the portal, comparison, multi-round negotiation and award. Two needs shape the design:

- **Fair bidding.** Manufacturing buyers must be able to show that nobody saw a quote before the deadline and that suppliers never saw each other's prices or the internal target price.
- **Approval.** An award commits money. It needs a documented decision by someone other than the buyer, with more approvers above an amount. Contracts, onboarding and POs will need the same thing later.

The constraints from earlier decisions still apply: business screens are MCP Apps (ADR-0001), there is no server-side AI (ADR-0002), and decisions run as app-only tools that a person invokes from a view.

## Decision

**RFx lifecycle**

`draft → published → closed → opened → [next round → published → closed → opened]* → awarding → awarded`. A draft or published RFx can be cancelled, but one under award approval cannot (withdraw the approval first).

- Drafts can be written by the model (`rfx_create`, `rfx_update`). Lines come from items or from a released BOM's purchased (`buy`) materials. Suppliers come from the AVL (usable sources) or are named. RFQ/RFP invite approved suppliers only; an RFI may also invite prospects and suppliers under review.
- Anything that reaches suppliers or decides something is app-only: publish, open, next round, award proposal, cancel. Q&A answers and deadline changes are model-visible, because they are text the user dictates. Their descriptions tell the model to confirm the wording first.
- A worker job (`rfx-deadlines`, every minute) closes rounds whose deadline passed. The deadline is checked again under a row lock.

**Sealing**

- RFQ/RFP are sealed by default. Until a round is opened, the buyer API returns only who submitted and when. Amounts are `null`, and `rfx_compare` refuses to run.
- Opening needs `rfx:open` (purchasing manager by default, not the buyer). It is allowed after the deadline, or earlier when every invited supplier in the round has quoted or declined. The opening is audited with the opener.
- Suppliers can revise their quote until the deadline (revision counter). The audit entry stores a SHA-256 fingerprint of the submitted content, not the prices. This proves what was submitted without putting prices in a log that more people can read.
- The portal only answers for RFx the supplier was invited to. Other RFx look like they do not exist. The portal never returns target prices, other suppliers, or who asked a question that got a public answer.

**Comparison and award**

- The comparison is computed, not stored. For each line × supplier it shows the latest opened quote, the total cost of ownership (unit price × max(qty, MOQ) + one-time cost), its rank, the difference to the target price, the price in the previous round and the last award price for the item.
- An award proposal names a supplier per line. A line can be split between suppliers, but the split quantities cannot exceed the requested quantity. The proposal is submitted to the approval engine with a **snapshot** of the decision basis: lines, ranks, lowest price, target price and last award price. Approvers sign off on what the buyer saw, even if data changes later.

**Approval engine**

- `approval_policies` set the approval steps per subject type and amount threshold (same currency). The defaults for `rfx_award` are one step (purchasing manager) below KRW 100M and two steps (purchasing manager → executive) from KRW 100M up. When no threshold in the request's currency applies, the strictest policy is used.
- Each step names a role. Anyone holding that role and `approval:act` can decide it, except the requester. One person cannot decide two steps of the same request. A rejection needs a comment. The requester can withdraw a pending request.
- Subjects register a handler (`onApproved`, `onClosed`) that runs in the decision's transaction. For RFx: approval marks the awards final, sets the RFx to awarded and mails winners and non-winners. Rejection or withdrawal returns the RFx to opened.
- `approval_list` / `approval_get` are readable with `rfx:read` (requesters must see their requests). Only `approval_decide` needs `approval:act`. A new `executive` system role holds read access and `approval:act`.

## Consequences

- Buyers cannot see prices early, even through the model, and cannot approve their own awards.
- Contracts, onboarding and POs can reuse the engine by registering a subject type and seeding a policy.
- Delegation and parallel steps are not implemented yet. Policies are seeded and changed in the database, and the console editor is still to come.
- The comparison reads quotes on every call. That is fine for hundreds of lines × tens of suppliers. Larger events would need a materialised view.
