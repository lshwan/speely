---
title: Installment purchases spread in statistics only; a hand-typed cancellation is linked to its purchase for the person
author: Shlee472
date: 2026-12-06
branch: lshwan/installment-cancel
cost: { minutes: 1, tokens: 2673 }
id: l-2e0d54da
scope: repo
status: active
replaces: l-e6c53804
src: agent
touches:
  - PRODUCT.md
  - domain/ledger.ts
  - domain/installments.ts
  - app/import/useManualEntry.ts
  - tests/domain/installments.test.ts
  - tests/e2e/installment-statistics.spec.ts
---

## Decided
- Statistics (widgets, /query summary, chat total) count a purchase of N >= 2 months as N equal whole-won parts from its own Seoul month, on its day of month or the month's last day; leftover won go to the first month (how Korean issuers bill). Ledger rows stay one per purchase.
- A refund linked to an installment purchase makes no share of its own: the purchase minus all its linked refunds is split. Full cancellation -> 0 every month; partial never negative.
- An unlinked refund carrying its own installments N >= 2 is split by the same rule from its own date, negative. Same-month cancellation nets to 0; a later-month one shifts, and only a link makes it exact. An unlinked refund with installments 1 stays a lump sum.
- The trap that left: the manual form defaults a cancellation to installments 1 and unlinked, so an unlinked hand-typed cancellation of an N-month purchase showed a negative month then phantom spending in the purchase's later months. Remedy: the manual form links it for the person. When exactly one of their own purchases has the same merchant (trimmed, case-insensitive), is dated on or before the refund and has enough left, and it is an installment purchase, 원 결제 연결 starts on it. Uniqueness counts one-month purchases too: filtering them out first preselected a 3-month purchase for a refund of a same-merchant one-month one, skewing its months. The person's explicit pick (another purchase, or 연결하지 않음) always wins; none or several matches leave it unlinked.
- Filters run on shares after spreading; rows a view hides must be removed before spreading.
## Tried and ruled out
- Splitting each LINKED refund by the purchase rule on its own: two partial refunds summing to the purchase left months at -2/+1/+1.
- Spreading linked refunds proportionally: independent rounding could still push a month below zero.
- Guessing the link inside statistics (matching unlinked refunds to purchases in ledgerShares): every view would silently depend on a heuristic; the form suggests visibly instead and the saved row says what it is.
- Copying the purchase's installment count onto the refund instead of linking: still only exact for same-month cancellations, and needs a form remount to write the uncontrolled field.
- Suggesting one-month purchases too: out of scope; their unlinked refund already counts correctly as a lump sum.
## Watch out
- The suggestion is derived during render from the typed merchant, amount and date (state updated on the form's change event), never stored until save. A kept draft records whether the link was suggested or chosen (refundLink in the manual draft), since refundOf null alone cannot tell 연결하지 않음 from no choice; older drafts restore a set link as chosen.
- The e2e and device view oracles (ledger-views.ts helpers) add each row in full on its own date; seed only one-month rows through them. The hand-typed cancellation e2e reads each month by fixing the page clock and reloading.
In the code: domain/refund-link.ts cancelledInstallmentPurchase, app/import/useManualEntry.ts RefundChoice, domain/installments.ts, domain/ledger.ts ledgerShares, PRODUCT.md Constraints.
