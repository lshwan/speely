---
title: "A design request's title is copied out of a planner echo only when it is quoted or is short bare words before a diary noun"
author: Shlee472
date: 2026-12-06
branch: lshwan/design-review
cost: { minutes: 13, tokens: 58507 }
id: l-8375c4bc
scope: repo
status: active
src: agent
touches:
  - domain/design-plan.ts
  - tests/domain/design-generation.test.ts
---

## Decided
- P16 (staging 938c8e1) failed because the 0.6B planner echoed the whole request as the diary title, and Jev's output review refused it. Measured: the review's LB requestSize was exactly `texts: [<request>]` larger than the guard's. Real Jev, synthetic text: the named title alone scored 0.82–0.86, the whole request 0.15.
- The echo is replaced only when the title is certain, and the title clause must end the request with a plain positive request:
  - a quoted title;
  - or 2+ words: bare 1–2-syllable Hangul words followed by exactly one diary noun (다이어리, 가계부, 기록 …), before 로/으로/라고/이라고, with no hedge, demonstrative or alternative word and no particle-ended word;
  - 이라고/으로 after a vowel-final syllable fall back (final-consonant reading).
- `design.reviewed` logs outcome (no_new_text/allowed/refused) and textCount, refusals included.
- 제목 counts only at the start of the request, after [,.!?], after a 고/며/서 ending, or right after 다이어리/가계부; 메모/위젯/차트 제목 is another element's title.
- Everything else keeps the planner's value, and the review refuses visibly. P16's '…제목을 봄 소비 다이어리로 해 줘' is the shape that must keep working.

## Tried and ruled out
Two PR review rounds and nine of my own each found holes in every list-based rule. The fix that held each time was to narrow the structure, not grow a list.
- Blacklists of connectives, instruction words (대로/걸로/느낌), first-word hedges and negations (주지 마).
- Unquoted …라고 without a diary noun: 그냥 봄이라고. Alternatives such as 봄 아니면 여름 다이어리라고 fall to the 1–2-syllable limit.
- Chained clauses (…로 하고 테마는 …): a negation can follow them (하고 싶지 않아).
- Restoring a title's 이 before 이라고: it then reads as a particle.

## Watch out
- An accepted residual: any unlisted 1–2-syllable word before the noun (예쁜, 제발, 빨리 다이어리), a non-element noun ending in 고/서 before 제목 (보고서 제목), and 제목 after a 고/서/며 clause that adds another element (차트를 넣어서 제목을 …, 위젯을 추가하며 제목을 …), which may mean that element's title. Each needs a verbatim echo and lands as an unsaved, editable preview.
- Don't use regex lookbehind in domain code: older iOS WebViews fail to parse it.
- Agents can't run the 0.6B model. The next real check is the staging phone step.

In the code: domain/design-plan.ts (withNamedTitle, isPlainTitle, plainTitleBefore), tests/domain/design-generation.test.ts.
