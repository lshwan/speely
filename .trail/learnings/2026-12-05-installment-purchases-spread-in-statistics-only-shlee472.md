---
title: "Installment purchases spread in statistics only, and a linked refund is subtracted before the split"
author: Shlee472
date: 2026-12-05
branch: lshwan/installments
cost: { minutes: 20, tokens: 189947 }
id: l-6bd71854
scope: repo
status: active
src: agent
touches:
  - docs/status/mvp-plan.md
  - tests/device/helpers/ledger-views.ts
  - tests/e2e/helpers/ledger-views.ts
  - PRODUCT.md
  - app/design/WidgetBody.tsx
  - domain/installments.ts
  - domain/ledger.ts
  - scripts/review/lint-baseline.json
  - server/ledger/service.ts
  - server/model/ai.ts
---

## Decided
- Statistics (widgets, /query summary, chat total) count a purchase of N ≥ 2 months as N equal whole-won parts from its own Seoul month, on its day of month or the month's last day; leftover won go to the first month (how Korean issuers bill). Ledger rows stay one per purchase.
- A refund linked to an installment purchase makes no share of its own: the purchase minus all its linked refunds is split by the same rule. Full cancellation leaves every month at 0; a partial one never makes a month negative (the server already refuses refunds above the purchase).
- Filters run on shares after spreading, so a linked refund follows its purchase's merchant/category/people. Rows a view hides must be removed before spreading.
- count/pending in summarize are distinct recorded rows behind the shares, so a linked refund of an installment purchase no longer adds to "N건".
## Tried and ruled out
- Splitting each refund by the purchase rule on its own: two partial refunds that sum to the purchase left months at -2/+1/+1, and amounts under N made months negative.
- Spreading each refund proportionally over the purchase's months: exact, but several partial refunds rounded independently could still push a month below zero.
## Watch out
- The e2e and device view oracles (ledger-views.ts helpers) add each row in full on its own date; seed only one-month rows through them, or teach them installments first.
In the code: domain/installments.ts (splitIntoMonths, installmentDate), domain/ledger.ts (ledgerShares, selectShares, shareTransactions, summarize), app/design/WidgetBody.tsx receipt "할부 k/n" cue, PRODUCT.md Capabilities and Constraints.
