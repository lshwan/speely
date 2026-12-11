---
title: "The read-draft review scrolls its tools with the drafts, and its total leaves out amounts that would not save"
author: Shlee472
date: 2026-12-11
branch: lshwan/paste-review
cost: { minutes: 15, tokens: 240735 }
id: l-c5233fe6
scope: repo
status: active
src: agent
touches:
  - DESIGN.md
  - app/import/AmountInput.tsx
  - app/import/ImportPreview.tsx
  - app/import/SourceImport.tsx
  - app/styles/import.css
  - domain/import-review.ts
  - tests/domain/import-review.test.ts
  - tests/e2e/import-entry-layout.spec.ts
  - tests/e2e/import-review-layout.spec.ts
  - app/App.tsx
---

## Decided
- On the read-draft review, 한 번에 바꾸기, 읽지 않은 줄 and the category agreement sit inside the scrolling draft region, not above it. When they were fixed above the list, opening them shrank the list to its 72px floor (blind session 2026-12-11, findings 8–11). An open draft's summary is sticky inside its own draft, so the fields being edited always show whose they are.
- The header total counts only amounts the save schema accepts. Missing, invalid and over-limit amounts are left out and flagged beside the total as 금액 없음 N건, never read as 0. An unreadable amount's field is empty with 입력 필요 and marked aria-invalid before any save.
- Phone landscape (orientation landscape, height 500px or less): the sheet goes full-screen, the paste box is the part that shrinks, and the file picker with 표 구조 확인 and the two actions each share a row.
- In one worktree, start a Playwright run only when no other is running, whether yours or a reviewer subagent's. Both runs share `test-results/`. When one run starts it clears that folder, so the other run's tests fail at teardown with ENOENT on `.playwright-artifacts-N/traces/*.trace`. The tests themselves passed.

## Tried and ruled out
- Capping the open disclosures' height above the list. With two open plus the consent block, a phone still had too little room for the list.

## Watch out
- `toBeInViewport` passes for a control hidden under the sticky pinned actions or under an overflowing textarea. Layout specs hit-test the control's centre with `elementFromPoint` (expectUncovered in import-entry-layout).
- In the flex-column landscape sheet, the paste box's label needs `min-height: 0`. Without it the textarea keeps its rows=5 height and paints over the file picker.
- iOS UI tests: the bulk-tools controls now live inside the '가져온 내역' scroller. This is unverified on the simulator.

In the code: domain/import-review.ts (sumReviewedRows), app/import/ImportPreview.tsx (DraftsTotal, scroller contents), app/import/AmountInput.tsx (placeholder prop), app/import/SourceImport.tsx (.source-tools), app/styles/import.css (landscape media block, sticky .draft-summary); tests/e2e/import-review-layout.spec.ts, tests/e2e/import-entry-layout.spec.ts.
- If the failures list only `browserContext.close: ENOENT` errors, the cause is the collision, not the change. Rerun those specs alone before you treat them as regressions.
- A reviewer brief should say whether a Playwright run is still active in the worktree.

In the code: playwright.config.ts (outputDir test-results), tests/e2e/.
