---
title: Jev quota counts Seoul days; Store.leave checks inside its transaction
author: Shlee472
date: 2026-10-19
branch: lshwan/server-bugs
cost: { minutes: 11, tokens: 119353 }
touches:
  - scripts/review/lint-baseline.json
  - server/store.ts
  - tests/server/store.test.ts
  - server/model/jev-category.ts
  - docs/research/jev-evaluation.md
  - docs/status/store-submission.md
  - tests/server/jev-category.test.ts
---

## Decided
- The Jev category quota (`category_usage` in server/model/jev-category.ts) counts Seoul (KST) calendar days through `seoulDate`. It matches the sibling AI quota (`ai_usage`), and its 429 message tells users to try again tomorrow ("내일 다시 시도하세요"), which means a Korean tomorrow. The project lead decided this after the repo turned out to contradict itself: the docs said UTC. The mail budget (UTC days) and model downloads (UTC months) stay on UTC on purpose.
- Store.leave runs its membership and owner check inside the same Store.atomic as its deletes, as one joined groups/members query. The FK members.group_id→groups is enforced, so a membership row means the group exists, and the code needs no `!`.
- Tests for transaction races inject the competing commit by spying on `store.atomic`, so the commit lands just before the transaction opens. The helper is `commitBeforeNextTransaction` in tests/server/store.test.ts.

## Tried and ruled out
- Interleaving a real second connection mid-method: node:sqlite is synchronous, so another connection can't run partway through a Store method.

## Watch out
- Any test that seeds `category_usage` by date must pin the clock with `vi.useFakeTimers({toFake:['Date']})` to an hour where the UTC and Seoul dates differ (00:00–09:00 KST). Otherwise the test can't tell the two boundaries apart.
