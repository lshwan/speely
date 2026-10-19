---
title: Jev category quota counts Seoul (KST) days
author: Shlee472
date: 2026-10-19
branch: lshwan/server-bugs
cost: { minutes: 6, tokens: 26990 }
touches:
  - docs/research/jev-evaluation.md
  - docs/status/store-submission.md
  - scripts/review/lint-baseline.json
  - server/model/jev-category.ts
  - tests/server/jev-category.test.ts
  - server/store.ts
  - tests/server/store.test.ts
---

## Decided
- The project lead chose Seoul time: the Jev category quota (`category_usage`) now keys its days with `seoulDate`, like the AI quota (`ai_usage`). This settles the open question in the earlier "Jev quota day boundary is contested" learning. The mail budget and the model-download budget stay on UTC on purpose.

## Watch out
- Any test that seeds `category_usage` by date should pin the clock with `vi.useFakeTimers({toFake:['Date']})` to an hour where the UTC and Seoul dates differ (00:00–09:00 KST). Otherwise the test can't tell the two boundaries apart.
