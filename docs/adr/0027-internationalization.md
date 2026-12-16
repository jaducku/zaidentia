# ADR-0027: Languages (Korean source, per-account language)

## Status

Accepted

## Context

The product was written for Korean buyers: every tool description, tool result, view, portal and console screen, error message and e-mail was Korean text in the code. It is going to be offered to global manufacturers and their suppliers. A buyer in Austin, a supplier in Suzhou and a quality engineer in Seoul use the same installation. Each of them must see their own language, wherever they meet the product:

- in Claude or ChatGPT, through the MCP connection: the server instructions, tool titles and descriptions, input schema descriptions, tool results (the text the model reads, and the labels in structured content) and the MCP App views;
- in the supplier portal and the admin console;
- in notifications and e-mails.

The MCP connection belongs to one SRM account (OAuth or a personal access token). Hosts do not reliably tell a server which language the person uses, so the language is a setting of the account, not of the client.

## Decision

### Per-account language

- `users.locale` holds each person's language (`ko` | `en`). New accounts get `DEFAULT_LOCALE` (default `ko`).
- People set it themselves:
  - in the MCP conversation: `srm_preferences_set` ("show this in English") — `srm_whoami` shows the current one;
  - in the admin console: the theme/language menu (`PUT /console/api/me/preferences`);
  - in the supplier portal: the language picker in the sidebar (`PUT /portal/api/account/preferences`). The sign-in page has one too; before sign-in the choice is kept in the `zsrm_locale` cookie.
- Administrators (`admin:users`) can also set any account's language in the console's Users page (the Language column and the field in the add/edit dialog, `POST`/`PATCH /console/api/users`), for example for people who have not signed in yet.
- The MCP server is built per request for the signed-in principal (ADR-0001), so each request already knows the language:
  - the server instructions, tool titles/descriptions and the JSON Schema of tool inputs are translated when tools are listed;
  - tool handlers run with the account's locale, so result text, labels and errors come out in it;
  - each result carries `_meta.locale`, and the view HTML is served with `<html lang>`, so views render in the same language from their first paint.
  - Hosts may cache the tool list for a conversation. Descriptions then change from the next conversation; results and views change at once.
- Console and portal requests use the signed-in user's language; before sign-in, the cookie or `Accept-Language`.
- Mail and in-app notifications are rendered in the recipient's language: callers pass `subject`/`body` as functions, and `queueMail` runs them with the recipient's locale. People without an account (invitations) get the sender's language.

### Korean is the message id

The code stays written in Korean. The Korean text is the message id (gettext style), and each other language is a catalog that maps it to a translation:

| Where text is                                                   | How it is written                                                                       |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Text computed at run time (results, errors, JSX)                | `` t`협력사 ${n}건` `` (id `협력사 {0}건`)                                              |
| Short words that translate differently by use                   | `` tx('verb')`승인` ``                                                                  |
| Label records (status → label)                                  | `localized({ ... })`; reads return the current locale                                   |
| Tool titles/descriptions, `.describe()`, zod messages           | plain literals, translated where shown (`tr`)                                           |
| Other static constants                                          | `msg('...')`, and `tr(value)` where shown                                               |
| Reference data seeded by the product (currencies, units, roles) | `msg('...')` when seeding, `tr(name)` when shown; data people enter is shown as entered |

- Catalogs: `packages/shared/src/i18n/en.ts` (labels, permissions, schemas), `apps/server/src/i18n/en/*`, `apps/mcp-ui/src/i18n/en/*`, `apps/portal/src/i18n/en.ts`, `apps/console/src/i18n/en.ts`, `packages/ui/src/i18n/en.ts`. Each app registers only the catalogs of the text it shows.
- Placeholders are numbered, so a translation can reorder them (`총 {0}건 · {1}/{2} 페이지` → `{0} total · page {1} of {2}`).
- Numbers and dates use `intlLocale()` instead of a fixed `ko-KR`.
- zod's own messages follow the request's locale (`z.config({ localeError })`).
- `node scripts/i18n.mjs check` fails when Korean text in product code is not marked for translation, when a message has no English, or when a translation's placeholders differ from its id. CI runs it.

### Seeded content in the installation's language

The content libraries (contract clauses and templates, evaluation templates, the ESG questionnaire), reference data (currencies, units, payment terms, categories) and the demo dataset become records people edit, so they are written once, in `DEFAULT_LOCALE`, when the database is seeded:

- Their Korean source text goes through `t`/`tr` from `apps/server/src/i18n/content.ts`, which reads a separate catalog (`apps/server/src/i18n/content/en/*`, check scope `content`). Record names therefore never change how a product label reads.
- Changing `DEFAULT_LOCALE` later does not rewrite existing records. A demo install can be emptied and seeded again once with `DEMO_RESET` (a new value per reset, together with `SEED_DEMO_ON_START`).

### Glossary (Korean → English)

협력사 supplier · 발주(서) purchase order (PO) · 견적 요청 RFQ / RFx · 역경매 reverse auction · 개찰 bid opening · 낙찰 award · 결재 approval · 대결 delegated approval · 품목 item · 단가 unit price · 기준정보 master data · 승인 협력사 목록 approved vendor list (AVL) · 시정조치 corrective action (CAR) · 부적합 nonconformance (NCR) · 수입검사 incoming inspection · 로트 합격률 lot acceptance rate (LAR) · 초도품 승인 PPAP · 실적평가 performance evaluation · 납기 준수율 on-time delivery (OTD) · 출하 통지 advance shipping notice (ASN) · 입고 goods receipt · 할 일 to-do · 분쟁광물 conflict minerals · 자가진단 self-assessment · 등록 신청 registration application · 심사 review · 적정 원가 should-cost · 절감 savings · 지출 spend · 갑/을 buyer/supplier · 사급 consigned · 자작 make (in-house).

## Consequences

- Changing a Korean sentence changes its id: its translations must move with it. The check reports the new id as missing.
- Text stored when it was written stays in the language of the person who caused it: audit summaries, notification titles already sent, and generated document titles (e.g. a CAR raised by a Korean buyer has a Korean title). Data people enter (supplier and item names, comments) is never translated.
- The seeded libraries are written in the installation's language at first start; afterwards they are data. An installation in another language changes `DEFAULT_LOCALE` before its first start.
- Adding a language means adding it to `LOCALES` and writing its catalogs; the check then reports every missing message.
- Time zone and currency stay installation settings (`Asia/Seoul`, KRW reporting).
