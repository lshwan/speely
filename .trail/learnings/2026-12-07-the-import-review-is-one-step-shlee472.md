---
title: The import review is one step per view; collapsed preview rows stay mounted and the step body is a display-contents fieldset
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u6
cost: { minutes: 122, tokens: 725108 }
id: l-076aef02
scope: repo
status: active
src: agent
touches:
  - app/import/ImportPreview.tsx
  - app/import/AmountInput.tsx
  - app/import/RefundLink.tsx
  - app/import/SourceImport.tsx
  - app/import/TableReviewSteps.tsx
  - app/import/useSourceImport.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - tests/e2e/import-review-keep.spec.ts
  - tests/e2e/import-review-layout.spec.ts
  - DESIGN.md
---

## Decided
- Design unit 6 (Q1, Q3, 2026-12-07): the table review is three steps (columns with a 3-row live sample, rows, confirm) inside the existing ImportSteps indicator (입력 열 행 점검 확인); a read shows 입력 확인. Each step fits the sheet; only the long list (table rows, read drafts, duplicates) scrolls, in its own `.step-scroll` region, with 이전 and the primary action pinned in the step footer.
- Read drafts are compact rows that open in place. A row starts open when it has a save problem or needs a look (no date, inferred year, repeated line, thin evidence); the user's own open/closed choice wins after that, and an edit keeps the row open.
- Which view the source import shows (review vs the input the user stepped back to) and how the rows were made (read vs table path) live in useSourceImport, not the SourceImport child, so tab switches keep them. A restored draft shows the read path: a kept draft does not record how its rows were made.
- The column-suggestion disclosure stays on the columns step until the disclosure unit removes all such lines (user decision 2026-12-07); a step must not drop a disclosure the rules still require.
- A change that alters how the import preview renders its fields (a field's role, its shown value, whether it is mounted) runs the whole tests/e2e suite once on desktop and mobile before the PR.

## Tried and ruled out
- Unmounting collapsed editors: the typed amount text (kept as typed while focused) would be lost on fold; they stay mounted with the `hidden` attribute.
- Making the step's `<fieldset disabled>` a flex child: a fieldset's anonymous content box does not pass its flex height on, so the inner list never scrolled (the sheet overflowed by ~2,000px). The fieldset is `display: contents`.
- Picking specs by `trail grep` on the changed labels: specs that only read a value through another role (`getByRole('spinbutton', { name: '금액' })`) or render ImportDialog directly from page.evaluate (stored-model-output) were missed, and CI caught them.

## Watch out
- Hidden editors: Playwright `getByLabel`/`toHaveValue` still find them, but `fill`, `getByRole` and XCUITest do not. Open the row first (e2e `openPreviewRow(s)` in tests/e2e/helpers/import-steps.ts, device `openPreviewRow`, iOS `openPreviewRow`).
- Amount inputs show grouped text ('5,000') after blur; tests compare the grouped string.
- Changing step can leave focus on body (Escape stops closing the dialog); ImportSteps focuses its own list when that happens.
- iOS step taps (다음, 이전, summaries) retry only while the next view has not appeared (`tapStep`): a blind retry skips a step or folds a `<details>`.

In the code: app/import/ImportSteps.tsx, TableImportReview.tsx, TableReviewSteps.tsx, ImportPreview.tsx, AmountInput.tsx, useSourceImport.ts, app/styles/import.css (`.import-step-body`, `.step-scroll`); tests/e2e/import-review-layout.spec.ts.
- Fit checks pass locally and fail on CI by a few pixels (Linux fonts are taller). Give every step's middle content a `.step-scroll` region so it shrinks instead of overflowing the sheet.

In the code: tests/e2e/amount-evidence.spec.ts, tests/e2e/stored-model-output.spec.ts, app/import/TableReviewSteps.tsx (`approve-step`, `column-step`).
