---
title: "Installment purchases spread in statistics only; linked refunds are subtracted first, unlinked multi-month refunds spread from their own date"
author: Shlee472
date: 2026-12-05
branch: lshwan/installments
cost: { minutes: 13, tokens: 23847 }
id: l-e6c53804
scope: repo
status: active
replaces: l-6bd71854
src: agent
touches:
  - PRODUCT.md
  - domain/ledger.ts
  - tests/domain/installments.test.ts
  - domain/installments.ts
---

## Decided
- Statistics (widgets, /query summary, chat total) count a purchase of N ≥ 2 months as N equal whole-won parts from its own Seoul month, on its day of month or the month's last day; leftover won go to the first month (how Korean issuers bill). Ledger rows stay one per purchase.
- A refund linked to an installment purchase makes no share of its own: the purchase minus all its linked refunds is split. Full cancellation → 0 every month; partial never negative.
- An unlinked refund carrying its own installments N ≥ 2 is split by the same rule from its own date, negative. Unlinked is RefundLink's default, so a lump sum there left a negative month plus phantom later spending. Same-month cancellation nets to 0; a later-month one shifts, and only a link makes it exact. An unlinked refund with installments 1 stays a lump sum.
- Filters run on shares after spreading; rows a view hides must be removed before spreading.
## Tried and ruled out
- Splitting each LINKED refund by the purchase rule on its own: two partial refunds summing to the purchase left months at -2/+1/+1. (Unlinked refunds have no purchase to subtract from, so they do split on their own.)
- Spreading linked refunds proportionally: independent rounding of several partial refunds could still push a month below zero.
## Watch out
- The e2e and device view oracles (ledger-views.ts helpers) add each row in full on its own date; seed only one-month rows through them.
In the code: domain/installments.ts, domain/ledger.ts ledgerShares, PRODUCT.md Capabilities and Constraints.
