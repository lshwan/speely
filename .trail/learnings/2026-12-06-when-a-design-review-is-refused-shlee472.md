---
title: "When a design review is refused, find which document part the echoed request sits in before fixing the planner"
author: Shlee472
date: 2026-12-06
branch: lshwan/design-review-2
cost: { minutes: 11, tokens: 198769 }
id: l-b44342fa
scope: repo
status: active
src: agent
touches:
  - domain/design-generation.ts
  - domain/design-plan.ts
  - tests/domain/design-generation.test.ts
  - app/model/design-client.ts
  - domain/jev-design-guard.ts
  - server/diary/service.ts
  - server/telemetry/log-records.ts
  - tests/client/design-client.test.ts
  - tests/server/request-telemetry.test.ts
---

## Decided
- P16 failed again on staging 1ffb5b0 after #169. The review was sent one text exactly the request's size (LB diff 108 = path +1, `,"texts":[""]` +13, the 94-byte request). The staging APK's bundled design-client JS does contain #169's title regex (checked with `unzip -p` on the built APK), so the bundle was current. The echo was not a setTitle value the rule could rewrite. Measured: bundle and size. Inferred: the echo sat in an appended note (the system prompt's appendNote example uses "제목") or a respaced setTitle.
- The title rule now acts only on a verbatim echo: a span of the request, ignoring spacing and closing punctuation, that contains the named title and is longer than it. In setTitle the echo becomes the title. A widget action carrying the echo is dropped. setTitle is appended only when an echo was dropped and none remains. The rule runs again after the note-copy completions, because they can echo too.
- `design.reviewed.textShapes` records each reviewed text's source (diary_title/widget_title/widget_content/merchant, sent by the client as `sources`), sizeBytes and requestEcho (whole_request/request_span/not_in_request). Enums and sizes only.

## Tried and ruled out
- Dropping any widget whose text is the named title, and always appending setTitle. Review caught it: 메모를 추가하고 제목을 "외식 줄이기"로 해 줘 lost its requested note and renamed the diary with no echo at all.

## Watch out
- If P16 still fails, read `textShapes` first: the source and echo kind show where the echo is. A diary_title echo with not_in_request means the model changed more than spacing.
- The review request schema is strict, so an older server answers 400 to a client that sends `sources`. Deploy the server first.

In the code: domain/design-plan.ts (withNamedTitle, isTitleClauseEcho), domain/design-generation.ts, domain/jev-design-guard.ts (newDesignTexts, requestEchoKind), server/diary/service.ts, server/telemetry/log-records.ts.
