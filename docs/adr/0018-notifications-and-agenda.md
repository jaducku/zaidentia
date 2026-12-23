# ADR-0018: In-app notifications, e-mail preferences and the to-do list

## Status

Accepted

## Context

Every module already e-mails people when something needs them: approval requests, RFx questions, order confirmations, late deliveries, NCRs, PPAP and CAR deadlines, ESG reminders. All of it goes through the outbox (ADR-0007), and the hourly `*-clock` jobs send reminders.

E-mail alone falls short in three ways.

- **No record in the product.** A buyer who deletes a mail, or works on an install without SMTP, has nothing to look back at.
- **No control.** A busy buyer gets dozens of mails a day and cannot choose which ones.
- **No overview.** "What do I have to do today?" means opening every module. The question is the same for internal users and for suppliers.

Business screens are MCP Apps (ADR-0001), and there is no server-side AI (ADR-0002). The answer has to come from data, through tools the assistant can call.

## Decision

### Every message to a user is a notification

`queueMail` (`platform/mail.ts`) stays the single entry point; no module changed. It resolves the recipient's address, case-insensitively, against `users`.

- **Active users** (internal or supplier portal) always get a row in `notifications`. The row holds the title, body, topic and related document.
- **The e-mail** then follows the user's preference for that topic:

  | Preference            | Notification row    | E-mail                    |
  | --------------------- | ------------------- | ------------------------- |
  | `immediate` (default) | `email = immediate` | queued at once            |
  | `digest`              | `email = digest`    | in the next daily summary |
  | `off`                 | `email = off`       | none                      |

- **Unknown addresses** are only e-mailed, as before. These are invited companies without an account.

It all happens in the caller's transaction, so a rollback leaves neither a mail nor a notification.

**Topics.** The topic is derived from the related document type (`topicOf`):

- approval;
- RFx and auction → sourcing;
- contract;
- order;
- NCR, PPAP and lot → quality;
- evaluation and CAR → performance;
- documents and applications → onboarding;
- ESG and supplier risk → risk;
- everything else → general.

Suppliers can only set the topics that reach them, so approval is not offered to them. Preferences are kept in `notification_preferences` (user, topic); a missing row means immediate. Changes are audited.

**Daily digest.** The hourly `notification-clock` job sends each user one summary of their pending digest items, grouped by topic. It sends at the first run after 08:00 (`DIGEST_HOUR`, Asia/Seoul), covering items created before that cut-off. Items that arrive later wait for the next day, so nobody gets two digests a day. Rows are locked with `skip locked` and marked `digestedAt`.

**Retention.** The same job deletes read notifications older than 180 days. Unread ones are kept.

### To-do list ("내 할 일")

`AgendaService` builds the list on read from the documents themselves, so it is never out of date and needs no extra table.

Each item has:

- the topic;
- who has to move: me, the supplier, the buyer, or an approver;
- a title and the document;
- a due day or time;
- a state: overdue, today, within 7 days, later, or no deadline.

**Internal users** see items by permission and ownership:

- approvals pending for one of their roles;
- their own requests still in approval, after 3 days;
- their RFx: closing (with the round deadline), to open, to award, award in approval;
- their auctions: start, end, to award;
- their contracts: changes requested, awaiting the supplier's signature (after 7 days), and ending within the horizon;
- their orders:
  - drafts and orders in approval;
  - orders awaiting the supplier's confirmation (by `ackDueDate`);
  - supplier proposals to review;
  - late lines and lines due within 7 days, one item per order;
- lots awaiting incoming inspection, as one item, for `quality:write`;
- their NCRs to disposition or awaiting the supplier's acknowledgement;
- their PPAPs to judge, awaiting submission, or with interim approval expiring;
- their CARs to issue, to review or awaiting the supplier;
- evaluation cycles they score, close or have objections on;
- ESG responses to review, for `risk:manage`;
- supplier applications and documents to review, for `supplier:write`.

**Supplier users** see what their company has to answer:

- quotes for the current round not yet submitted;
- auctions;
- contracts to sign;
- orders to confirm and buyer change requests;
- late and upcoming deliveries;
- NCRs to acknowledge;
- PPAPs to submit;
- CAR plans and completion reports;
- ESG self-assessments;
- certificates expiring within at least 30 days;
- published evaluations not yet acknowledged;
- an application to submit.

Everything is scoped to the session's supplier.

The horizon defaults to 14 days. Overdue items and items waiting on the user are always listed; items waiting on others appear once their deadline is within the horizon. Late deliveries use the same `PO_OTD_GRACE_DAYS` as OTD (ADR-0017).

### Where people see it

- **MCP (internal users).** The view is `notifications`; every tool needs only `masterdata:read`, which every internal role holds.
  - `agenda_get` (내 할 일) is described so that "오늘 할 일" or "밀린 일" calls it first.
  - `notification_list`, `notification_read`, `notification_settings` and `notification_settings_set` complete the set. ADR-0031 merged the last two and made `notification_read` app-only.
  - Opening a to-do or a notification asks the assistant in the conversation (`ui/message`, for example "발주 PO-2026-0412 보여줘"). The document then opens in its own view; views cannot embed each other.
- **Portal.** Suppliers land on **홈 (할 일)**, which shows the to-do list and new notifications. The **알림** page holds the inbox and e-mail settings, and its menu entry shows the unread count, refreshed every minute. "관련 화면 열기" opens the order, RFx, NCR or other document page.
- **Console.** **메일 발송함** (`admin:system`) lists the outbox by status. Failed or undelivered messages (no SMTP) can be queued again after SMTP is fixed; the retry is audited.

## Consequences

- No module had to change. Every existing and future mail becomes an in-app notification and honours preferences.
- Installs without SMTP are usable: users read everything in the assistant or the portal.
- "오늘 할 일 뭐야?" gives an internal user one list across sourcing, orders, quality, evaluation and approvals, and a supplier the same on the portal home page.
- Limits:
  - Notifications are text; there are no push or browser notifications.
  - The digest hour is a constant.
  - The to-do list is computed per request; it is cheap at the expected volumes, but it is not paginated.
- Not implemented yet:
  - Slack or Teams delivery;
  - per-document muting;
  - a configurable digest hour.
