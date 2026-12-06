---
title: A title named in a design request is copied only when the grammar makes it certain; otherwise the review decides
author: Shlee472
date: 2026-12-06
branch: lshwan/design-review
cost: { minutes: 12, tokens: 72918 }
id: l-3098a58c
scope: repo
status: active
replaces: l-120d821e
src: agent
touches:
  - domain/design-plan.ts
  - tests/domain/design-generation.test.ts
  - domain/design-generation.ts
  - server/diary/routes.ts
  - tests/device/helpers/diary-screens.ts
---

## Decided
- P16 (staging 938c8e1) failed because the 0.6B planner echoed the whole request as the diary title, and Jev's output review refused it. This is measured from LB requestSize: the review was exactly `texts: [<request>]` larger than the guard. Real Jev, synthetic text: the named title alone scored 0.82–0.86, the whole request 0.15.
- The echo is replaced by the named title only when certain:
  - a quoted title;
  - an unquoted capture of 2+ words with no hedging first word, followed by …라고 or ending in a diary noun (다이어리, 가계부, 기록…);
  - 이라고/으로 are read by the last syllable's final consonant (vowel, consonant or not Hangul).
- Everything else keeps the planner's value, and the review decides as before (a visible refusal).
- `design.reviewed` logs outcome and textCount, refusals included.

## Tried and ruled out
- Blacklists (connectives, instruction words like 대로/걸로/느낌). Each review round found phrasings they missed (원래 제목으로, 큰 글씨로).
- Taking a named title when the model's title merely contains it. That cut creative titles down to a descriptor.

## Watch out
- An accepted residual: an unlisted leading adverb (얼른 가계부로) can still reach a title. It produces an unsaved, editable preview.
- 고양이라고 is ambiguous after a consonant (고양+이라고). It is taken only before a diary noun.
- Agents can't run the 0.6B model. The next real check is the staging phone step.

In the code: domain/design-plan.ts (withNamedTitle, plainTitleBefore), domain/design-generation.ts, server/diary/routes.ts, tests/device/helpers/diary-screens.ts.
