---
title: Jev ledger chat and in-context category examples
author: Shlee472
date: 2026-10-20
branch: lshwan/jev-everything
cost: { minutes: 88, tokens: 751500 }
touches:
  - docs/features/android-capture-retries.md
  - docs/features/import-sections.md
  - docs/research/jev-evaluation.md
  - app/App.tsx
  - domain/extraction/jev-extraction.ts
  - domain/jev-chat.ts
  - domain/jev-model.ts
  - scripts/review/lint-baseline.json
  - server/app.ts
  - server/model/ai.ts
---

## Decided
- Ledger chat runs on Jev as one request. It asks an `answerable` noul plus choices for period, kind, category, `person` and `role` (spender/cardHolder/recorder). Group category and shop questions are added only when the user's question names one. Only the chosen role gets the person; the other roles stay `all`.
- Members and group categories are offered as options only when the redacted question already contains their name, so no household name the user did not type reaches Jev. Shop options (`shopWords`) are the typed words themselves; ledger merchants are never read for them.
- A custom date range is parsed from the question text, not answered by Jev. The widget title is built from the plan.
- Category requests send structured criteria `{what, not_for, examples}` from `domain/jev-category-examples.ts`, which holds only public brands and invented names, never ledger history. On 59 unseen public brands, 기타 fell from 30.5% to 20.3%. The 74-case synthetic eval is saturated (74/74 either way), so it cannot show this effect.

## Tried and ruled out
- Three separate person choices (recorder, cardHolder, spender). Real jev-1.14.0 filled the same person into every role: "내가 쓴 돈" also set cardHolder=me.
- Keeping category alongside a named shop. Jev guessed 카페 for 스타벅스; the shop is the narrower filter, so category is dropped when a merchant is chosen.

## Watch out
- A `TYPESAFE_API_KEY` exported in the shell made a default Vitest test reach the real Jev, because `JevClient.configured()` reads `process.env`. `vitest.config.ts` now blanks it; tests that need a key `vi.stubEnv` it.
- `checkedAnswer` requires the answer's probabilities to cover exactly the offered options. Jev doubles must return a distribution over every criterion key (`tests/server/jev-double.ts`).
