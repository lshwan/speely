---
title: Read import drafts stay explicit-keep; anything that would drop unkept ones asks first
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-draft-keep
cost: { minutes: 27, tokens: 58401 }
id: l-6ff68bf7
scope: repo
status: active
src: agent
touches:
  - app/import/ImportDialog.tsx
  - app/import/UnkeptReviewPrompt.tsx
  - docs/features/import-drafts.md
  - tests/e2e/import-review-keep.spec.ts
  - app/import/ImportPreview.tsx
  - tests/device/android-statements.spec.ts
  - tests/device/helpers/import-screens.ts
  - app/import/ImportDraftControls.tsx
  - app/styles/import.css
  - app/styles/tokens.css
  - domain/import-review.ts
---

## Decided
A blind session lost read drafts on an app restart. Read drafts are still kept only when the user chooses (the feature doc says import drafts are never kept automatically, and raw card text is stored only by choice). Auto-keep is an open product choice for the user. Instead, anything that would drop read rows that differ from the last kept draft asks 보관하고 닫기 / 보관하지 않고 닫기 / 계속 확인: closing the sheet from either tab, and a successful 직접 기록 save, whose completion is held until the user answers because completing unmounts the sheet. On the web, a beforeunload guard runs while unkept rows exist. "Kept" is the identity of the raw text and the rows array last stored, reset when a save clears the stored draft. Rows are checked against the save schema before sending, so each bad row is marked with its fields, and the summary right above the register button names the count and every field.

## Tried and ruled out
Skipping the prompt whenever a failed save waits in the outbox, or whenever duplicate review is open. A manual-tab save can be the thing staged, while the read rows sit nowhere. The skip applies only when every read row's clientId is in the staged transactions.

## Watch out
Tests that close the sheet after reading rows must press 보관하지 않고 닫기, or they leave the dialog open. The device helper that registers drafts must read the preview's own alerts (`.drafts [role=alert]`), not just the top error. The summary must name the field (the amount-evidence spec expects 금액 near the action). The held-entry path (an offline start) still clears preview rows when the user records more.

In the code: app/import/ImportDialog.tsx (requestClose, previewStagedOnDevice, finishImport, heldCompletion, keptReview, canKeepImportDraft, visibleError), app/import/UnkeptReviewPrompt.tsx, domain/import-review.ts, tests/device/helpers/import-screens.ts registerDrafts, tests/e2e/import-review-keep.spec.ts.
