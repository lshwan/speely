---
title: "iOS import-draft keep and resume taps can be dropped by the live refresh, so the tests tap again until the result shows"
author: Shlee472
date: 2026-12-11
branch: lshwan/ios-table-keep
cost: { minutes: 8, tokens: 205368 }
id: l-15fd8345
scope: repo
status: active
src: agent
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
---

## Decided
- Staging I17 (testNativeTableDraftRestart, dev ea881be, 2026-12-11) failed at the table review's "원문과 확인 내역 보관": the keep notice never appeared. Not a product regression: none of PRs #204–#207 touched the keep flow, and the web keep from the table review passes (Playwright mobile: table-draft-regression, workbook-import).
- Measured: the tap was synthesized at 11:12:45.20 UTC; the app's 30 s live-refresh GETs (transactions, dashboards, members, categories) reached staging at 11:12:45.30–.37. The recording shows the button took `.secondary:hover` but never a busy phase (button and close X never dimmed), no notice and no error, so the click never reached `keepDraft`.
- The keep and resume taps in I17 and I13 now repeat only while their result has not appeared (`tapUntilShown`, pulled out of `tapStep`). Keep and resume are idempotent: a retap while saving hits a disabled button, a later one re-saves the same draft; resume is synchronous.

## Tried and ruled out
- A covered or clipped keep button: the accessibility snapshot puts it at (16,207) 121×45, inside the "가져오기 초안 보관" region, and the tap landed on its centre.
- A silent `currentDraft()` null: nothing in the four PRs changed `storableSource`, and the web run keeps.

## Watch out
- I05's manual draft keep/resume and I18's diary design keep/resume are still single taps with the same exposure; give them `tapUntilShown` if they ever fail this way.
- Staging request times: `gcloud logging read 'httpRequest:*' --project speely-staging`, lined up with the xcresult "Start Test at" (KST, minus 9 h).

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift `tapUntilShown`, `tapStep`, `resumeTableDraftAfterRestart`, `editAmountAndResumeDraft`.
