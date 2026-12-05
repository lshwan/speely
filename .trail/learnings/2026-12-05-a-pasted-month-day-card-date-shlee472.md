---
title: "A pasted month-day card date gets the most recent past year on the client, never from Jev"
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-paste-dates
cost: { minutes: 53, tokens: 298582 }
id: l-06a5136f
scope: repo
status: active
src: agent
touches:
  - domain/extraction/review-notes.ts
  - tests/domain/review-notes.test.ts
  - domain/extraction/unread-lines.ts
  - tests/domain/unread-lines.test.ts
  - docs/status/beta-readiness.md
  - docs/validation/ios-validation.md
  - docs/validation/quick-usability-test.md
  - server/extraction/service.ts
  - tests/server/extraction.test.ts
  - app/import/ImportDialog.tsx
---

## Decided
Card SMS write dates as MM/DD. The import used to leave such drafts with an empty date (the "never completed by guessing" rule), which blocked saving a whole paste. Now the client dates a month-day by the rule ledger chat already used: the most recent such day not after the Seoul day the text is read (monthDayDate, moved to domain/ledger.ts so both share it). The server and Jev still never produce a year: parseFullDate stays strict and the extraction evals still expect null for a year the text never stated. The draft shows "연도 추정 · 원문 12/04"; an impossible month-day stays empty with "날짜 입력 필요".
Lines repeated word for word are asked of Jev once (line read and span choice) and returned for each repeat, marked source:repeated; real Jev tended to answer "no payment" for a repeat it had already seen in the same request. Lines with a digit that became no row are listed under "읽지 않은 줄" (dialog state only).

## Tried and ruled out
- Adding unread line numbers to the /extraction/read response: the response schema is strict on the client, so a newer server would break extraction on installed apps with an older bundle. Unread lines are worked out on the client from each row's evidence instead.
- Cues inside the 날짜 <label>: they change the input's accessible name, which device and iOS tests look up as "날짜".

## Watch out
- The year guard must look at the text right before the evidence too: Jev answers per whitespace segment, so it can pick "12월 4일" and leave "2025년" out of the span.
- A month-day glued to other text ("12,500원(일시불)12/04") is one segment; withMonthDayYear finds the single month-day piece and narrows evidence.date to it.

In the code: domain/extraction/review-notes.ts (withMonthDayYear, markRepeatedRows), domain/extraction/unread-lines.ts, server/extraction/service.ts (lineBatches, readLines, chooseInsideSpans), app/model/extraction-client.ts, app/import/ImportPreview.tsx; iOS case testNativeMissingYear now types 02/30.
