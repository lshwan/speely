---
title: Read import drafts stay explicit-keep; closing the sheet over unkept ones asks first
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-draft-keep
cost: { minutes: 61, tokens: 272281 }
id: l-61052bd7
scope: repo
status: active
src: agent
touches:
  - app/import/ImportDialog.tsx
  - tests/device/android-statements.spec.ts
  - tests/device/helpers/import-screens.ts
  - tests/e2e/import-review-keep.spec.ts
  - app/import/ImportPreview.tsx
  - app/import/ImportDraftControls.tsx
  - app/import/UnkeptReviewPrompt.tsx
  - app/style.css
  - docs/features/import-drafts.md
  - domain/import-review.ts
---

## Decided
A blind session lost read drafts on an app restart. Read drafts are still kept only when the user chooses (the feature doc says import drafts are never kept automatically, and raw card text is stored only by choice). Auto-keep is an open product choice for the user. Instead, closing the import sheet over read rows that differ from the last kept draft asks 보관하고 닫기 / 보관하지 않고 닫기 / 계속 확인. "Kept" is the identity of the raw text and the rows array last stored, reset when a save clears the stored draft. Rows are checked against the save schema before sending, so each bad row can be marked with its fields and the count shown right above the register button.

## Tried and ruled out
Skipping the prompt whenever the duplicate review is open: a manual-tab save can raise a duplicate review while unkept preview rows sit outside the outbox, so the warning would be wrongly suppressed. A correct skip has to check that the review covers the preview's rows.

## Watch out
No prompt while a failed save waits in the outbox (recovery panel): those rows are already on the device. Tests that close the sheet after reading rows must press 보관하지 않고 닫기, or they leave the dialog open. The device helper that registers drafts must read the preview's own alerts (`.drafts [role=alert]`), not just the top error.

In the code: app/import/ImportDialog.tsx (requestClose, keptReview, canKeepImportDraft, visibleError), app/import/UnkeptReviewPrompt.tsx, domain/import-review.ts, tests/device/helpers/import-screens.ts registerDrafts, tests/e2e/import-review-keep.spec.ts.
