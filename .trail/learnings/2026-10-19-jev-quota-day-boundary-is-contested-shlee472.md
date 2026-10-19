---
title: Jev quota day boundary is contested; Store.leave race test seam
author: Shlee472
date: 2026-10-19
branch: lshwan/server-bugs
cost: { minutes: 5, tokens: 92363 }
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
- Jev category quota (server/model/jev-category.ts, `category_usage`) day boundary was NOT changed: the repo contradicts itself. The quota it mirrors (AiService.reserve, `ai_usage`) counts by `seoulDate` (KST), and its 429 text says "내일 다시 시도하세요". But docs/research/jev-evaluation.md and docs/status/store-submission.md, written in the same commit as the Jev quota (aea2aeb), say "per UTC day" / "UTC 날짜". The mail budget is UTC days and model downloads are UTC months. The user has to pick the boundary.
- Store.leave now does its membership and owner check inside the same Store.atomic as the deletes, using one joined groups/members query. The FK members.group_id→groups is enforced, so a membership row means the group exists, and the code needs no `!`.

## Tried and ruled out
- node:sqlite is synchronous, so a test can't interleave a real second connection mid-method. Tests instead inject the concurrent commit by spying on `store.atomic` (the helper `commitBeforeNextTransaction` in tests/server/store.test.ts).

## Watch out
- Changing the Jev boundary also means updating the two docs above and tests/server/jev-category.test.ts:97, which seeds usage with a UTC `toISOString().slice(0,10)` date.
