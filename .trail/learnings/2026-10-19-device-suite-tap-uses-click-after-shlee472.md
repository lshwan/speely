---
title: Device suite tap uses click() after closing the keyboard (unverified)
author: Shlee472
date: 2026-10-19
branch: lshwan/device-chunking
cost: { minutes: 4, tokens: 13421 }
touches:
  - app/import/ImportDialog.tsx
  - app/import/TableImportReview.tsx
  - app/import/read-statement-file.ts
  - app/import/workbook.worker.ts
  - app/model/local-model.ts
  - domain/extraction/extraction-batch.ts
  - domain/extraction/table-import.ts
  - domain/extraction/workbook-text.ts
  - package.json
  - scripts/review/lint-baseline.json
---

## Decided
- tests/device/helpers/app.ts `tap` closes the Samsung on-screen keyboard (blur the focused field) and then uses Playwright `click()`. Its author attributed the earlier "click lands on a parent" failures on the S24 to the keyboard covering the lower WebView, not to hit-testing.

## Watch out
- Not yet confirmed by a phone run (as of Oct 19 2026). If `npm run test:device` shows clicks landing on parents with the keyboard closed, switch `tap` to `dispatchEvent('click')` as the earlier S24 learning advises, and note the outcome.
