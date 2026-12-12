# ADR-0019: Approval delegation (대결)

## Status

Accepted

## Context

The approval engine (ADR-0009) lets anyone holding the step's role and `approval:act` decide a step. In a typical manufacturing purchasing team, one or two people hold each approver role: a team lead, an executive. When the lead is on leave, awards, contracts and orders wait. Today the only way around this is to hand the absent person's role to someone else in the console and remember to take it back. That grants every other permission of the role too, and leaves no record that a decision was made for somebody else.

Korean companies handle this with 대결 (decision on behalf of an absent approver) and 후결 (the approver reviewing afterwards). An auditor expects to see who decided, for whom, and under which authority.

## Decision

### A delegation is a dated grant of one person's approval authority

`approval_delegations` holds the delegator, the delegate, a period, an optional list of approval types, and a reason.

- **Period.** Periods are whole days in Korean time, end day included, at most 90 days, starting today or within 180 days. They are stored as instants (`startsAt` at 00:00 KST, `endsAt` at 00:00 KST the day after).
- **One at a time.** A delegator has at most one non-revoked delegation in any period. A per-delegator advisory lock serialises registrations, so the delegate who acts is never ambiguous.
- **Revocation.** Revoking ends a delegation at once; for a scheduled one, it cancels it. The delegator, the delegate (who hands it back) or an administrator may revoke. Decisions already made stay valid.
- **Status.** Status is derived, not stored: scheduled, active, ended or revoked.

### What the delegate can do

While a delegation is active, the delegate may decide any pending step whose role the delegator holds with `approval:act`. If the delegation names approval types, only those types count.

Only the delegator's own roles count. Delegated authority therefore cannot be passed on again, and it lapses when the delegator is disabled or loses the role.

The engine's rules apply to both people:

- Nobody decides a request they submitted. A delegate also cannot decide a request that the delegator submitted.
- One person's authority is used for at most one step of a request. Before a step is decided, the engine collects everyone named on the already-decided steps, as decider or as the approver decided for. The delegate must not be in that set. The approver they stand in for must not be in it either.
- When a delegate also holds the role themselves, they decide in their own name.

The delegator keeps their own authority during the delegation; whoever acts first decides.

### Who may delegate

- An approver delegates their own authority from the approvals view: `approval_delegation_create` needs `approval:act`.
- An administrator (`admin:users`) may register a delegation for an absent approver in the console, and the approver is told by mail.
- The delegate must be an active internal user who can use the approval screens (a role with `rfx:read`). They do not need `approval:act` themselves.

Because of that, `approval_decide` is listed for every user with `rfx:read`. The engine decides who may act on each step, and the tool stays app-only.

### Record and notifications

- **Step record.** A decided step stores `decidedBy` (the delegate), `onBehalfOf` (the approver) and `delegationId`.
- **Display and audit.** The view shows "최선임 (김팀장 대결)". The audit summary says `대결: 김팀장`, and the audit data carries both IDs.
- **Mail when registered.** The delegate is told when a delegation is registered, with the number of documents already waiting.
- **Mail when a step opens.** Each active delegate is mailed alongside the approver (`[결재 요청·대결]`).
- **Mail after a delegated decision.** The approver gets `[대결 승인]` or `[대결 반려]` mail, which serves as their 후결 review. The requester's mail names both people.
- **Mail when revoked.** The other party is told when a delegation is revoked.
- **Inbox and agenda.** The delegate's approvals inbox and agenda (ADR-0018) include the delegated documents, marked 대결.

### Screens

- **MCP approvals view.** Has a [결재 위임] page with the caller's delegations, given and received, and a registration form.
- **Assistant prefill.** The assistant can prefill the form from the conversation (`approval_delegation_list` with `draft`: delegate name, dates, reason). Registering and revoking are app-only.
- **Console.** The console's 결재 위임 page (`admin:users`) lists all delegations, registers one for an absent approver, and ends one.

## Consequences

- Approvals keep moving while approvers are away, without widening anyone's roles.
- Every delegated decision is traceable to the delegation and the absent approver, and the approver is told about it.
- A delegate sees the absent approver's whole queue for the delegated types. Organisations that need narrower delegation can limit it by approval type, not by amount or document.
- Parallel steps and amount-limited delegation are still not implemented.
