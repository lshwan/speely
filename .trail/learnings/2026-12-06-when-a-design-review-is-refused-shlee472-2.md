---
title: "When a design review is refused, find which document part the echoed request sits in before fixing the planner"
author: Shlee472
date: 2026-12-06
branch: lshwan/design-review-2
cost: { minutes: 7, tokens: 53570 }
id: l-c28768f9
scope: repo
status: active
replaces: l-b44342fa
src: agent
touches:
  - domain/design-plan.ts
  - tests/domain/design-generation.test.ts
  - domain/design-generation.ts
  - domain/jev-design-guard.ts
  - server/diary/service.ts
  - server/telemetry/log-records.ts
---

## Decided
- P16 failed again on staging 1ffb5b0 after #169. The review was sent one text exactly the request's size (LB diff 108 = path +1, `,"texts":[""]` +13, the 94-byte request). The staging APK's bundled design-client JS contains #169's title regex (checked with `unzip -p` on the built APK), so the echo was not a setTitle value the rule could rewrite. Measured: bundle and size. Inferred: the echo sat in an appended note (the prompt's appendNote example uses "제목") or a respaced setTitle.
- An echo is rewritten field by field, and no widget is ever dropped. setTitle that contains the named title and is a longer span of the request becomes the title. A widget text is an echo only when it is a span of the request (spacing ignored) that covers the title's last occurrence, which is the clause's, and reaches past it. An echoed widget title becomes the named title, echoed content is blanked, and an echoed merchant is cleared.
- The rewrite runs on the planner output and again after the note-copy steps. setTitle is appended only after the copies, when an echo was rewritten and none was set: the copy steps skip any plan that sets a title.
- `design.reviewed.textShapes` records each reviewed text's source (sent by the client as `sources`), sizeBytes and requestEcho. Enums and sizes only.

## Tried and ruled out
- Dropping a widget whose text contains the named title, and always appending setTitle. It silently removed requested notes and charts, which is worse than a visible refusal.
- "Contains the title and is followed by a particle": a note such as "봄 소비 다이어리로 아껴 보자" was blanked, and a title repeated earlier in the request hid the real echo.
- Appending setTitle before the copy steps: it stopped the copy step from filling a requested note body.

## Watch out
- If P16 still fails, read `textShapes` first. A diary_title with not_in_request means the model changed more than spacing.
- The review request schema is strict: an older server answers 400 to a client that sends `sources`. Deploy the server first.

In the code: domain/design-plan.ts (withoutTitleEchoes, isTitleClauseEcho, withNamedTitle), domain/design-generation.ts (generateDesign), domain/jev-design-guard.ts (newDesignTexts, requestEchoKind), server/diary/service.ts, server/telemetry/log-records.ts.
