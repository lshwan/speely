---
title: Row-span merchant refusal ignores quotes
author: Shlee472
date: 2026-10-24
branch: lshwan/real-jev-only
cost: { minutes: 30, tokens: 58611 }
touches:
  - domain/extraction/jev-extraction.ts
  - tests/server/extraction.test.ts
---

## Decided
- fitsField's delimited-line check (fieldSeparatorCount in jev-extraction.ts) counts every `,` `;` and tab in the merchant evidence, quotes included. The only exception is the commas inside one well-formed grouped number, `(?<![\d,])\d{1,3}(?:,\d{3})+(?!\d)`. It refuses at 2 or more.
- The check is skipped when a CSV or TSV cell bounds the span (SelectedSpan.inCell, from Segment.cell being non-null). A quoted label-row merchant like "다정카페, 합정점, 2층" is kept, because the framing already confines the span to one cell.
- Accepted trade-off: in plain or headerless text, a merchant with 2 or more separators comes back empty even when it is quoted.

## Tried and ruled out
- Tracking quotes in the counter: open only at a cell start, and treat an unclosed quote as quoting nothing. The evidence is any slice of segments, so a quote that "closes" mid-cell (LG "울트라기어 모니터,"5,000원",…) still hid separators.
- A per-comma thousands test (`\d,\d{3}(?!\d)`): 15000,150,300 passes it comma by comma. Only a whole grouped-number match is safe.
