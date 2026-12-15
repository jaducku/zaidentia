# SRM Feature Map and Roadmap (manufacturing)

The policy is to "build every SRM function first, then remove what is unnecessary." The map below covers the full scope. Each function lists its MCP App view, the supplier portal touchpoint and its phase.

Status: ✅ implemented · 🚧 next · ⏳ planned

## P0 — Platform (✅)

| Function                                                     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OAuth login from MCP hosts (Claude, ChatGPT)                 | Keycloak DCR + audience-bound JWT; Okta supported. Personal access tokens (`zsrm_pat_`) for header-only clients such as Claude Code, the Claude API and scripts: self-service issuing in the console, admin inventory/revocation/policy, per-request owner checks (ADR-0021)                                                                                                                                                                                                                                                                                          |
| MFA (TOTP) for all users                                     | Internal users: enforced at the IdP. Supplier portal: built-in TOTP (ADR-0006)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Branded SSO login page                                       | Keycloak theme `zaidentia`: split layout with brand panel, Pretendard, light/dark, ko/en, styled OTP enrolment (QR + manual key) and password update (ADR-0022)                                                                                                                                                                                                                                                                                                                                                                                                       |
| Input forms for write tools                                  | `form_open` + `forms` view: 40 write tools get a form generated from their input schema, with Korean labels, record lookups and current-value loading for edits (ADR-0024)                                                                                                                                                                                                                                                                                                                                                                                            |
| RBAC: roles × permissions, tool filtering                    | 7 system roles + custom roles                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Admin console                                                | shadcn/ui design system with light/dark themes. Dashboard, MCP traffic observability (requests, error rate, p50/p95/p99, clients, methods, tools, users, view loads, error codes, recent errors; 1h–30d with previous-period deltas; ADR-0020), users (IdP provisioning, temporary password), roles, approval delegations, personal access tokens (policy, inventory, revoke; self-service page for non-admins), MCP tool catalog with on/off switches and 7-day usage stats, call log, mail outbox, connection guide, audit log with chain verification, system info |
| Supplier portal shell                                        | Own ID/password login (ADR-0006), company profile, contacts, account settings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Hash-chained audit log, MCP call log                         |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Single image, multi-role deployment, migrations with locking |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## P1 — Master data & supplier lifecycle

| Function                                                                                                                                            | MCP App / tools                         | Portal                     | Status |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------- | ------ |
| Supplier master (search with fuzzy name/biz no., detail, register with duplicate check, edit)                                                       | `suppliers` view; `supplier_*`          | Company profile            | ✅     |
| Supplier status lifecycle (잠재→심사중→승인→거래정지/거래불가) with reasons                                                                         | in-view confirmation                    | Status shown               | ✅     |
| Item master (raw, component, semi, finished, service, MRO) with category and UoM                                                                    | `items` view; `item_*`                  | —                          | ✅     |
| Reference codes (currencies, UoM, payment terms, categories)                                                                                        | `masterdata_reference`                  | —                          | ✅     |
| Supplier onboarding: invitation → self-registration → document upload (business license, bank account, certifications) → review → approval workflow | `onboarding` view; `onboarding_*`       | Registration + application | ✅     |
| Supplier documents with expiry tracking (ISO 9001/14001, IATF 16949) and reminders                                                                  | `onboarding` view; `supplier_documents` | Upload & renew             | ✅     |
| Approved Vendor List (AVL) per item/category, source share                                                                                          | `avl` view; `avl_*`                     | —                          | ✅     |
| BOM management: multi-level BOM, revisions/ECO, where-used, BOM ↔ AVL coverage                                                                      | `bom` view; `bom_*`                     | —                          | ✅     |
| Bulk import (Excel/CSV or pasted rows) for suppliers/items/BOM with dry-run validation report                                                       | `imports` view; `import_*`              | —                          | ✅     |

## P2 — Sourcing (RFx) and pricing

| Function                                                                      | MCP App / tools               | Portal              | Status |
| ----------------------------------------------------------------------------- | ----------------------------- | ------------------- | ------ |
| RFI / RFQ / RFP creation from items or BOM lines, supplier selection from AVL | `rfx` view                    | Invitations         | ✅     |
| Q&A and clarifications during the RFx                                         | `rfx` view (Q&A)              | Q&A                 | ✅     |
| Sealed bids, opening (`rfx:open`), multi-round negotiation                    | `rfx` view                    | Quote submission    | ✅     |
| Bid comparison: price, lead time, MOQ, TCO, should-cost reference             | comparison matrix             | —                   | ✅     |
| Award, split award, award approval (`rfx:award`, `approval:act`)              | comparison + `approvals` view | Award notice        | ✅     |
| Price master (unit price history, validity, price conditions, currency)       | `prices` view                 | Prices page         | ✅     |
| Cost breakdown (material/process/overhead) for components                     | `rfx` view (원가 분석)        | Cost breakdown form | ✅     |

## P3 — Auction, contracts, evaluation

| Function                                                                             | MCP App / tools    | Portal             | Status |
| ------------------------------------------------------------------------------------ | ------------------ | ------------------ | ------ |
| Reverse auction (English/rank-only, decrement rules, extension)                      | `auctions` view    | Live bidding       | ✅     |
| Contract management: templates, clauses, versions, e-signature hook, renewal alerts  | `contracts` view   | Review & sign      | ✅     |
| Supplier evaluation: periodic scorecards (QCDD+ESG), evaluators, weightings, grading | `performance` view | Result & objection | ✅     |
| Corrective action requests tied to evaluation                                        | `performance` view | Plan & completion  | ✅     |

## P4 — Execution, quality, risk, analytics

| Function                                                                                   | MCP App / tools                   | Portal                  | Status                                          |
| ------------------------------------------------------------------------------------------ | --------------------------------- | ----------------------- | ----------------------------------------------- |
| PO collaboration: confirmation, delivery schedule, ASN, change requests, goods receipt     | `orders` view                     | Orders, shipments (ASN) | ✅                                              |
| Quality: incoming inspection results, NCR/8D, PPAP/ISIR approval                           | `quality` view                    | NCR, PPAP submission    | ✅                                              |
| Risk & ESG: financial risk, single-source exposure, ESG self-assessment, conflict minerals | `risk` view                       | ESG self-assessment     | ✅                                              |
| Spend & performance analytics (spend cube, savings, OTD, PPM)                              | `analytics` view                  | Own KPIs (성과 지표)    | ✅                                              |
| Approval workflow engine (multi-step, delegation) used by RFx, contracts, onboarding       | approvals inbox                   | —                       | ✅ multi-step (ADR-0009), delegation (ADR-0019) |
| Notifications (email, in-portal), deadlines, reminders via the worker                      | `notifications` view (할 일·알림) | Home (할 일), 알림      | ✅ (ADR-0018)                                   |
| ERP integration (items, suppliers, POs, GR, invoices)                                      | —                                 | —                       | Deferred by decision                            |

## Cross-cutting rules

- Every mutating tool requires an explicit permission and writes an audit event in the same transaction.
- Approve, award and status changes need a reason and are app-only tools, invoked from a view after confirmation. The model cannot call them directly.
- Supplier-visible data is always filtered by the caller's supplier ID on the server.
