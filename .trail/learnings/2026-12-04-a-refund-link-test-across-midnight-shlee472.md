---
title: "A refund-link test across midnight must expect the date the form saved, not the clock's"
author: Shlee472
date: 2026-12-04
branch: lshwan/refund-link-midnight
cost: { minutes: 1, tokens: 4247 }
id: l-25ae6777
scope: repo
status: active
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
Playwright e2e and device helpers (`recordedRow`/`importedRow` defaulting `date: seoulToday()` at assertion time) have the same shape and can flake across midnight KST. The model-download monthly budget buckets by UTC month, not Seoul.

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift `shownManualDate` (parses the control's "2026. 12. 4." value); app/import/ImportDialog.tsx manual form `defaultValue={formText(manualDefaults.date, today)}`; server/model/model-downloads.ts `now.toISOString().slice(0, 7)`.
