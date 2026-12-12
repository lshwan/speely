---
title: "A field's problem text sits outside its label and is linked as the field's description"
author: Shlee472
date: 2026-12-12
branch: lshwan/field-label
cost: { minutes: 9, tokens: 142217 }
id: l-5769cccd
scope: repo
status: active
src: agent
touches:
  - tests/e2e/import-review-layout.spec.ts
  - app/import/AmountInput.tsx
  - app/import/LabelledInput.tsx
  - app/import/ManualEntryForm.tsx
  - app/styles/import.css
  - tests/e2e/manual-entry-feedback.spec.ts
---

## Decided
A field's problem or refusal text goes under the field but outside its `<label>`, and the input points to it with `aria-describedby`. Text inside the label becomes part of the field's accessible name. A screen reader then reads "날짜 날짜를 고르세요.", and lookups by exact name (Playwright `getByRole`/`getByLabel` with `exact`, iOS `choiceValue`) miss the field while the problem shows. The account forms already did this (`AuthField`). Manual entry now does it through `LabelledInput`, and `AmountInput` links whatever problem it shows.

## Watch out
In 직접 기록, an empty 금액 or 날짜 never reaches the form's own refusal, because the browser's `required` check stops the submit first. A test of the amount's description has to use the draft review's reading problem instead (type `5.000`). Merchant and issuer can be refused by typing whitespace.

In the code: app/import/LabelledInput.tsx, app/import/AmountInput.tsx (`refusedReason`, `showProblem`), app/styles/import.css `.field-cell`; tests in tests/e2e/manual-entry-feedback.spec.ts and import-review-layout.spec.ts.
