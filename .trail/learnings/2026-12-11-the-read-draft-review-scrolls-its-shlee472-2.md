---
title: "The read-draft review scrolls its tools with the drafts, and its total counts only won amounts that would save"
author: Shlee472
date: 2026-12-11
branch: lshwan/paste-review
cost: { minutes: 15, tokens: 61185 }
id: l-edbdbd5d
scope: repo
status: active
replaces: l-c5233fe6
src: agent
touches:
  - DESIGN.md
  - app/import/ImportPreview.tsx
  - app/styles/import.css
  - domain/import-review.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - tests/domain/import-review.test.ts
  - tests/e2e/helpers/import-steps.ts
  - tests/e2e/import-entry-layout.spec.ts
  - tests/e2e/import-review-layout.spec.ts
  - app/import/AmountInput.tsx
  - app/import/SourceImport.tsx
  - playwright.config.ts
---

## Decided
- On the read-draft review, 한 번에 바꾸기, 읽지 않은 줄 and the category agreement scroll inside the draft list ('가져온 내역'), not above it.
  - When they sat above the list, opening them shrank it to its 72px floor (blind session 2026-12-11, findings 8–11).
  - An open draft's summary is sticky inside its own draft. The list's scroll padding uses the same custom property as the summary's height, so a focused field is never under it.
- The header total counts only rows whose amount AND currency (KRW) the save schema accepts. Rows with a missing amount, an invalid or over-limit amount, or a non-won currency are left out and flagged beside the total as 합계 제외 N건, never read as 0 or added as won.
  - A row's own summary still says 금액 없음 when its amount is missing.
  - An unreadable amount's field is empty with 입력 필요 and marked aria-invalid.
- On wide sheets (over 700px), the save-problem alert shares the footer row with 이전/등록. Stacked, they left the list at half the sheet with 44px touch targets (CI, mobile project at 1440x900).
- Phone landscape (orientation landscape, height 500px or less), on the paste input only (`.modal:has(> .source-text-field)`):
  - the sheet goes full-screen and the paste box is the part that shrinks;
  - the two actions share a row.
  The file picker and 표 구조 확인 share a wrapping row at every size.
- Start a Playwright run in a worktree only when no other run, yours or a reviewer subagent's, is active there. Every run shares `test-results/`, and a run that starts clears it under the other run.

## Tried and ruled out
- Capping the open disclosures' height above the list: still too little room on a phone.
- Landscape rules on every `.modal`: they restyled manual entry's footer.

## Watch out
- `toBeInViewport` passes for a control hidden under a sticky footer or an overflowing textarea. Use `expectUncovered`, which hit-tests the control's centre.
- Chromium centres a field when it focuses it, but WebKit only scrolls it to the nearest edge. To test the sticky-header case, use `scrollIntoView({ block: 'nearest' })`, not `focus()`.
- In the landscape flex sheet, the paste box's label needs `min-height: 0`, or the textarea paints over the file picker.
- iOS UI tests: reveal bulk-tools controls inside `reviewList(webView)` (`tapStep` takes the region).
- If the only failures are `browserContext.close: ENOENT` on `.playwright-artifacts-N/traces/*.trace`, the cause is a collision between two runs, not the change; the tests themselves passed. Rerun those specs alone.
- A reviewer brief says whether a Playwright run is active in the worktree.

In the code: domain/import-review.ts (sumReviewedRows), app/import/ImportPreview.tsx (DraftsTotal), app/import/AmountInput.tsx (placeholder), app/import/SourceImport.tsx (.source-tools), app/styles/import.css (--draft-summary-height, landscape block, .step-actions:has(> .save-problems)), tests/e2e/helpers/import-steps.ts (expectUncovered), ios/App/SpeelyUITests/SpeelyUITests.swift (editIssuersInBulk), playwright.config.ts (outputDir test-results).
