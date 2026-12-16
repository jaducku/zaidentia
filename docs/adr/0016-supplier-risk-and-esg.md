# ADR-0016: Supplier risk scoring, ESG self-assessment and conflict minerals

## Status

Accepted

## Context

Purchasing learns that a supplier is in trouble from the news, after the fact. The signals were already in the SRM:

- late deliveries and rejected lots;
- open NCRs and a falling grade;
- an expiring certificate;
- the fact that the supplier is the only approved source of a part.

What was missing is the outside view: financial statements, a credit rating, events such as a fire or an insolvency filing. Manufacturing customers also ask their suppliers for ESG evidence and for conflict-minerals declarations (CMRT/EMRT) to pass up their own supply chain.

There is no server-side AI (ADR-0002). The score must be computed from data by fixed rules that a buyer can read line by line.

## Decision

### Risk score

Each scored supplier gets a 0–100 risk score, where higher is riskier. Scored suppliers are those `approved` or `suspended`. The score is kept in `supplier_risk_scores` with:

- one score and its drivers for each of five dimensions;
- the level;
- the previous level and when it changed.

Every factor maps to a score through fixed bands (`modules/risk/scoring.ts`).

| Dimension (weight)        | Factors                                                                                                                                                                                                                                                                                                                                                                  | Combination          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Financial (25)            | Latest statement: debt ratio (≤100 % → 0, ≤200 → 30, ≤400 → 60, more or capital impairment → 100). Current ratio (≥150 % → 0, ≥100 → 30, ≥70 → 60, else 90). Operating margin (≥5 % → 0, ≥0 → 30, ≥−10 → 70, else 100). Revenue change against the prior year (≥−10 % → 0, ≥−30 → 50, else 80). Credit rating (A or better 0, BBB 20, BB 50, B 70, CCC or worse 100)     | ½ worst + ½ average  |
| Supply concentration (20) | Single-source items: active items with exactly one valid `approved`/`conditional` item-level AVL entry (0 → 0, 1–2 → 40, 3–5 → 60, more → 80). Share of the last 12 months' issued order value, in the base currency at the latest exchange rate; a currency without a rate is compared on its own and the highest share counts (<10 % → 0, <20 → 30, <30 → 50, else 70) | worst, +10 when both |
| Quality & delivery (25)   | 12-month OTD, receipt PPM and lot acceptance rate (the evaluation metrics), the supplier grade (A 0 … E 90), open NCRs (0, 1 → 30, 2–3 → 60, more → 90)                                                                                                                                                                                                                  | ½ worst + ½ average  |
| Compliance & ESG (15)     | Expired certificate or document (60), one expiring within 30 days (20). Latest accepted ESG score (≥80 → 0, ≥60 → 25, ≥40 → 55, else 85). An unanswered ESG request past its due date (60). Conflict minerals: a non-conformant smelter (80), 3TG used without a smelter list (50), an unknown smelter (40)                                                              | worst                |
| Risk events (15)          | Open or monitored events: the worst severity (critical 100, high 70, medium 40, low 15), +10 for each further event                                                                                                                                                                                                                                                      | —                    |

**Overall.** The overall score is the weighted average of the dimensions that have data. It is never more than 15 points below the worst dimension, so one critical area is not averaged away. A dimension without data drops out; it is not counted as zero risk.

**Levels.** Low below 25, medium below 50, high below 75, critical from 75.

**Recompute.** The `risk-clock` job recomputes every scored supplier every six hours. A supplier is also recomputed at once when:

- a risk event is created, changed or closed;
- a financial statement is saved;
- an ESG response is reviewed;
- a campaign closes.

When a level rises to high or critical, every active internal user holding `risk:manage` is mailed the drivers.

### Events and financials

`risk_events` (`RSK-YYYY-####`) record what happened to a supplier: category, severity, impact, mitigation, a note trail and status (open → monitoring → closed). Buyers create and update them in conversation. Closing an event needs a comment and is done in the view.

`supplier_financials` hold one row per supplier and fiscal year, in millions of KRW. They cover revenue, operating profit, net income, total and current assets and liabilities, credit rating, rater and source. Figures come only from documents the user provides (audit reports, DART); the tool description tells the model not to estimate.

### ESG self-assessment

**Questionnaires.** `esg_questionnaires` are versioned (`code` + `version`). Each question has:

- a section (E/S/G) and a type (yes/no, choice, number, text);
- points, and whether "yes" is the good answer;
- whether it is required;
- an evidence rule: none, optional, on "yes", or required.

Saving a version that a campaign has used creates a new version, so past answers keep their meaning. Bootstrap seeds `STD-ESG`: 19 questions worth 100 points in total, built from the common items of the RBA code and the K-ESG guidelines, with the conflict-minerals declaration.

**Campaigns.** `esg_campaigns` (`ESG-YYYY-###`) send one questionnaire to a set of suppliers.

```
draft ──launch──▶ open ──close──▶ closed (unanswered → expired)
  └──────cancel───────┴──▶ cancelled
```

Launching mails each supplier's active portal users, with a due date (default 30 days). Suppliers without a portal account are flagged. Suppliers added to an open campaign are mailed at once.

**Responses.** `esg_responses` move through these states:

```
requested → draft → submitted → accepted
                        └─ returned (round + 1) → submitted
```

In the portal the supplier answers, uploads evidence per question and fills the minerals declaration. Submitting is refused until:

- every required question is answered;
- every required file is present;
- the minerals declaration exists, with a smelter list for each 3TG metal used.

The score (earned ÷ possible points × 100, overall and per section) and the rating (A ≥80, B ≥60, C ≥40, D) are computed on submission. Suppliers see them only once the response is accepted.

A holder of `risk:manage` accepts the response or returns it with a comment. Both happen in the view. The accepted score feeds compliance risk and the new evaluation metric `esg_score`.

**Reminders.** The hourly `esg-clock` job sends each reminder once: 7 days before the due date, and when it has passed.

### Conflict minerals

The declaration lists:

- the metals used (tin, tantalum, tungsten, gold, cobalt, mica);
- whether a responsible-sourcing policy exists;
- the smelters, each with RMI smelter ID, country and RMAP status (conformant, active, non-conformant, unknown).

`esg_minerals_report` rolls up the latest accepted (else submitted) declaration of each supplier. It shows:

- the suppliers with problems: no declaration, non-conformant or unknown smelters, metals without smelters, no policy;
- a smelter list in which the least favourable status reported for a smelter wins.

Buyers use it to prepare their own CMRT/EMRT answers to customers.

### Permissions and tools

| Permission    | Grants                                                         | Roles                                         |
| ------------- | -------------------------------------------------------------- | --------------------------------------------- |
| `risk:read`   | Reading risk and ESG data                                      | buyer, purchasing manager, quality, executive |
| `risk:write`  | Events, financials, recompute, campaigns                       | buyer, purchasing manager                     |
| `risk:manage` | Questionnaires and response review; receives risk-level alerts | purchasing manager                            |

**App-only in the `risk` view:**

- closing events;
- launching, closing and cancelling campaigns;
- reviewing responses.

**Conversational:**

- everything else, including drafting campaigns;
- updating a campaign. This is marked open-world, because adding suppliers to an open campaign mails them.

## Consequences

- "리스크 높은 협력사 보여줘" or "대한정밀 리스크" explains a score line by line. "세진사출 2공장 화재, 복구 6주" becomes an event and moves the score at once.
- Single sourcing is visible per item and per supplier, next to the supplier's risk.
- ESG evidence and minerals declarations come in through one portal page instead of e-mailed spreadsheets. Accepted scores feed evaluations.
- Limits:
  - Spend share ignores exchange rates: each currency is compared within itself.
  - Financial data is entered by hand.
- Not implemented yet:
  - external feeds (credit bureaus, DART, news, sanctions lists);
  - geographic and sub-tier (n-tier) risk;
  - importing CMRT/EMRT Excel files;
  - supplier-specific mitigation plans with tasks.
