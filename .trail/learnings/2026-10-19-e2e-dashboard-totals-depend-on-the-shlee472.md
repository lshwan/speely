---
title: E2E dashboard totals depend on the current Seoul month
author: Shlee472
date: 2026-10-19
branch: lshwan/e2e-failures
cost: { minutes: 5, tokens: 86085 }
touches:
  - tests/e2e/import-draft-response-loss.spec.ts
  - tests/e2e/transaction-conflict.spec.ts
  - tests/e2e/transaction-response-loss.spec.ts
  - domain/ledger.ts
  - tests/e2e/shared-classification.spec.ts
---

## Decided
- CI e2e failures from 2026-10-01 (`.big-money` shows "0원") in import-draft-response-loss, transaction-conflict and transaction-response-loss were stale tests, not an app regression: the specs seeded rows dated '2026-09-09' while the total widget's default period is 'this-month' (domain/ledger.ts `bounds`). Fix: seed with `seoulDate(new Date())`, as tests/e2e/shared-classification.spec.ts already did. In a `page.evaluate` fixture, pass the date in as an argument.

## Tried and ruled out
- Changing the app or widening the widget period: the app correctly excludes last month from a this-month total.

## Watch out
- Any e2e spec that asserts `.big-money` or a this-month total must seed with today's Seoul date. Other specs still hardcode 2026-08/09 dates; they pass only because they don't assert period totals.
- A test computing the date just before Seoul midnight on the last day of a month could still disagree with the render; accepted, same as the precedent.
- Suite slowness: workers:1, and the per-spec beforeEach sleeps out the 180/min server rate limit; in the main run fe410bb, about 25 tests that normally take 3–8s took 30–46s (~16 of ~32 min).
