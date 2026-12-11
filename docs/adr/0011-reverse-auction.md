# ADR-0011: Reverse auctions

## Status

Accepted

## Context

Sealed RFQs (ADR-0009) find the market price. For commodity parts with several qualified suppliers, buyers then run a live reverse auction to push the price further.

The auction must be fair and auditable:

- Rules are known and accepted before bidding.
- Suppliers do not see each other's identity.
- Late "sniping" cannot win against suppliers who had no chance to answer.
- The result goes through the same approval as an RFx award.

## Decision

**Lot auction.**

- An auction covers one lot of lines. Each bid prices every line, and the lot total ranks the bidders.
- Ties go to the supplier who reached the total first.
- Line-level (cherry-picking) auctions are not supported: a lot keeps the award to one supplier and keeps the comparison obvious.

**Rules, fixed when the auction is announced**

- **Ceiling (start price).** No bid may exceed it.
- **Decrement.** Each new bid must undercut the supplier's own previous best by a minimum step, as a percentage or an amount. Bids cannot be withdrawn.
- **Visibility.**
  - `rank`: a supplier sees its own rank and the number of bidders.
  - `price`: a supplier also sees the best total.

  In both modes, competitor names and internal target prices never leave the server.

- **Soft close.** A bid within the last _N_ minutes moves the end to now + _N_, up to a maximum number of extensions. The buyer can also extend manually with a reason, for example when a supplier has connection problems; suppliers are mailed.
- **Rule acceptance.** Suppliers must accept the rules in the portal before their first bid. The acceptance is audited.

**From an RFQ.** `auction_create` with `fromRfxId` takes an opened RFQ and copies:

- its lines;
- the suppliers that priced every line.

The best sealed total becomes both the **baseline**, which savings are measured against, and the default **ceiling**.

**Clock.**

- The status (`scheduled → running → closed`) is computed from `startsAt` and `endsAt` on every read.
- A worker job (`auction-clock`, every 20 s) persists it and mails the owner the result at closing.
- Bids lock the auction row and check the clock under the lock. This serialises bids, so ranks and extensions are decided one bid at a time.

**Live updates by polling.**

- The portal page polls every 3 s while the auction is live; the buyer's MCP view polls every 10 s.
- Both correct the countdown with the server time returned in each response.
- Polling works through MCP hosts, proxies and the existing rate limit (600 requests/min per client). Server-sent events can replace it later without changing the API.

**Award.**

- After closing, a holder of `rfx:award` chooses the winner, normally rank 1. Any other choice is flagged in the approval document.
- The award goes through the approval engine as `auction_award`, with the same default thresholds as RFx awards.
- On approval, the winner's unit prices go to the price master with source `auction`, and all invited suppliers are mailed.

**Audit.** Bids are stored immutably in `auction_bids`. Each bid also writes an audit event with a SHA-256 fingerprint of its content.

## Consequences

- Buyers can take an RFQ into a live auction with one sentence, and approvers see the ranking, savings and extensions in the approval document.
- Japanese and Dutch auctions, line-level awards and per-supplier ceilings are not implemented.
- Polling costs one small query set per client every few seconds. That is fine for the expected tens of suppliers per auction.
