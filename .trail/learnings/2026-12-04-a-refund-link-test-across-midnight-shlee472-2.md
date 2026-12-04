---
title: "A refund-link test across midnight must expect the date the form saved, not the clock's"
author: Shlee472
date: 2026-12-04
branch: lshwan/refund-link-midnight
cost: { minutes: 2, tokens: 14394 }
id: l-176c36b7
scope: repo
status: active
replaces: l-25ae6777
src: agent
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - app/import/ImportDialog.tsx
  - server/model/model-downloads.ts
---

## Decided
The manual entry form's date defaults to the Seoul day when it renders, and save takes whatever the field shows; the refund-link menu lists stored dates. So a test that opens the form before midnight and saves after it stores the earlier day, and an expected label built from the clock later misses it. The app is consistent with what the user sees; the test reads the form's 날짜 right before 기록 저장 and reuses it.

## Tried and ruled out
Reading the date right after filling the form: an unedited date input follows `today` on any re-render (React resets defaultValue), so selections made after midnight can move it to the next day before save.

## Watch out
- testTransactionPeople still fails if a run crosses midnight at the end of a month: its later diary totals assume this month's diary holds every row it saved (the same shape as the Seoul-month learning of Oct 19).
- Product behaviour: an untouched 날짜 field silently moves to the next day when the form re-renders after midnight, so a purchase entered at 23:58 and saved at 00:00 is stored on the next day.
- Playwright e2e and device helpers (`recordedRow`/`importedRow` defaulting `date: seoulToday()` at assertion time) have the same shape and can flake across midnight KST. The model-download monthly budget buckets by UTC month, not Seoul.

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift `shownManualDate` (parses the control's "2026. 12. 4." value); app/import/ImportDialog.tsx manual form `defaultValue={formText(manualDefaults.date, today)}`; server/model/model-downloads.ts `now.toISOString().slice(0, 7)`.
