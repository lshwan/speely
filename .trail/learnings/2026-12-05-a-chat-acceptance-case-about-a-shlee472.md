---
title: "A chat acceptance case about a person gives each role a different total, so a wrong role fails"
author: Shlee472
date: 2026-12-05
branch: lshwan/chat-person-case
cost: { minutes: 10, tokens: 142128 }
id: l-6441c106
scope: repo
status: active
src: agent
touches:
  - tests/acceptance/coverage-map.md
  - tests/acceptance/helpers/account-api.ts
  - tests/acceptance/helpers/ios-saved-records.ts
  - tests/acceptance/ios/ledger.spec.ts
  - tests/acceptance/phone/diary.spec.ts
  - tests/acceptance/scenarios/diary.ts
  - tests/acceptance/web/diary.spec.ts
---

## Decided
- Person-conditioned chat cases ([W26], [P19]) add a household through the API. Each purchase's recorder, card holder and spender are chosen so the partner's total differs for each role and from the household total. An answer filtered by the wrong role, or by nobody, then shows a wrong number. Asserting only "some total appears" would not catch it.
- The question types the partner's name. The chat offers Jev a member only when the question names them, so the case also stays inside the privacy rule.

## Watch out
- Widening one row of the coverage-map table makes Prettier re-pad the whole table. `trail check` then flags unchanged rows as conflicts. Say so in the commit message.
- `npm run acceptance:local-server` in an Orca worktree needs `.models/` (the design model). Symlink the main checkout's `.models` (it is git-ignored) and remove it afterwards.

In the code: tests/acceptance/scenarios/diary.ts (householdPurchases, answerPersonQuestion), tests/acceptance/coverage-map.md
