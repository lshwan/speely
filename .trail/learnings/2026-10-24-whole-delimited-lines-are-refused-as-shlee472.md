---
title: Whole delimited lines are refused as merchants
author: Shlee472
date: 2026-10-24
branch: lshwan/real-jev-only
cost: { minutes: 7, tokens: 50729 }
touches:
  - docs/validation/ios-validation.md
  - domain/extraction/csv-framing.ts
  - domain/extraction/extraction.ts
  - domain/extraction/jev-extraction.ts
  - tests/domain/jev-extraction.test.ts
  - tests/server/extraction.test.ts
---

## Decided
- splitSegments frames CSV and TSV sections that have a label row (delimitedSectionCells in csv-framing.ts: three or more digit-free labels, every row with as many cells) and refuses spans that cross cells.
- fitsField also refuses a merchant whose evidence holds 2 or more field separators (`,` `;` or tab, outside quotes, not counting a comma between digits). That covers headerless comma lines and semicolon files, which get no cell framing.
- A quoted cell's `""` reads as `"` in the segment text Jev sees and in the value. The evidence stays the raw slice, and validateEvidence accepts the merchant or issuer when it matches with `""` read as `"`.

## Watch out
- A real merchant with two or more commas (e.g. "Coffee, Tea, & More") now comes back empty for manual entry.
