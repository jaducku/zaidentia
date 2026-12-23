# ADR-0012: Contracts — clause library, versions, approval and portal signature

## Status

Accepted

## Context

Manufacturers sign framework agreements (기본거래계약), quality agreements, NDAs and subcontracting contracts with their suppliers. Today these are Word files sent back and forth by e-mail, so nobody can say:

- which wording the supplier actually signed;
- which clauses deviate from the legal team's standard;
- when a contract renews by itself or must be renegotiated.

The Korean Subcontracting Act also requires the contract in writing before work starts, and a retained copy.

## Decision

**Clause library and templates.**

- Standard clauses (`contract_clauses`) carry a code, category and body. Bodies can contain `{{placeholders}}` (supplier, buyer, dates, amount, terms, `{{var.*}}`).
- Templates (`contract_templates`) are ordered lists of clause ids with a default term, renewal and placeholder values.
- A clause marked _mandatory_ cannot be removed from a contract made from a template that lists it.
- Clauses are never deleted, only deactivated. Editing one bumps its revision but never changes an existing contract: contracts copy the text.
- A starter library (19 clauses, 3 templates) is seeded once on install. It is sample wording; each customer's legal team reviews it.

**Contracts and versions.**

- A contract belongs to one supplier and is signed once. Each negotiation round is an immutable **version** (`contract_versions`) holding the full rendered text and header.
- The version's SHA-256 over the canonical content (header and clause titles and texts in order) is what approvals and signatures refer to.
- Edits (`contract_update`) are clause operations (edit, add, remove, move) and term changes. Each one renders a new version unless the text is unchanged.
- Clause keys are stable within a contract and never reused, so diffs (`contract_diff`, line-level) and supplier comments point at the right clause.
- The detail flags clauses that differ from the library ("표준과 다름") and placeholders without a value. A contract with unresolved placeholders cannot be submitted.

**Flow.**

```
draft ──submit──▶ approving ──approved──▶ signing ──supplier signs──▶ active ──▶ expired / terminated / superseded
  ▲                  │ rejected/withdrawn     │ supplier requests changes
  └──────────────────┴────────────────────────┴──▶ changes_requested ──revise + submit──▶ approving
```

- Approval runs through the approval engine as subject `contract`. Defaults: under 100M KRW, the purchasing manager. From 100M KRW, or with no amount (framework agreements), the purchasing manager and an executive.
- The snapshot holds the version, hash, terms, deviating clauses, and what changed since the version the supplier last saw.
- On final approval:
  - The buyer's signature is recorded (method `approval`, the final approver, the same hash).
  - The supplier is asked to sign, by mail and in the portal.

**Portal review and signature.**

- Suppliers see only contracts sent to them, and only the sent text. Internal drafts, raw templates and library codes stay on the server.
- They can sign or request changes per clause.
- Signing requires:
  - the version number and hash the page showed, so a text changed in between cannot be signed;
  - the signer's name;
  - an explicit consent.
- The signature records user, IP, user agent, time and hash, plus an audit event.
- This is click-to-sign evidence, which is enough for B2B contracts under the Korean Electronic Documents and Transactions Act. Certificate-based or third-party e-signature (e.g. 모두싸인, DocuSign) can be added later as another signature `method` without changing the flow.
- The portal page prints to PDF.

**Renewals and amendments.**

- `contract_renew` starts a new contract for the next period; `contract_amend` starts one that replaces the current text. Both are now `contract_derive` (ADR-0031).
- Both are linked by `previousContractId` and go through the same approval and signature.
- A signed amendment marks the old contract `superseded`. A signed renewal turns off the old contract's automatic renewal.

**Clock.** An hourly worker job (`contract-clock`) handles active contracts:

- **Reminders.** It mails the owner 90, 30 and 7 days before the date that matters. For an auto-renewing contract, that is the notice deadline (end − notice days), after which renewal can no longer be refused. Otherwise it is the end date. A stored reminder stage keeps it idempotent.
- **Renewal.** An auto-renewing contract past its end moves its end date by the renewal term, and the owner and supplier are mailed.
- **Expiry.** Other contracts past their end become `expired`, and the owner is mailed.

**Buyer name.** The buying company's legal name (party "갑") comes from `COMPANY_NAME` (installed per customer).

## Consequences

- Buyers draft and revise contracts in conversation ("보증기간 6개월로 바꾸고 금형 조항 추가해줘"). Submitting, cancelling and terminating stay in the view.
- Approvers see exactly which clauses deviate from the standard and what changed after supplier feedback.
- Supplier, approver and audit trail all point at the same hash, so the executed text is provable.
- Not implemented:
  - redlining by the supplier inside the text (suppliers comment, the buyer edits);
  - attachments to contracts;
  - certificate-based e-signature;
  - per-clause approval routing (e.g. legal review when a mandatory clause changes).
