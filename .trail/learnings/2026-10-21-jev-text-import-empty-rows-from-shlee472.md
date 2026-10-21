---
title: "Jev text import: empty rows from message header lines"
author: Shlee472
date: 2026-10-21
branch: lshwan/import-empty-rows
cost: { minutes: 9, tokens: 157517 }
touches:
  - app/import/ImportDialog.tsx
  - app/model/category-client.ts
  - app/model/extraction-client.ts
  - domain/extraction/jev-extraction.ts
  - scripts/review/lint-baseline.json
  - tests/client/category-client.test.ts
  - tests/client/extraction-client.test.ts
  - tests/server/extraction.test.ts
---

## Decided
- Empty review rows on multi-message card SMS came from the server: readLines splits a multi-payment section into one unit per line, so each "[Web발신]" header line is a unit; Jev may answer `_payment` yes for it and readPaymentUnit built a row with every value null.
- readPaymentUnit now returns null when no merchant/amount/date/time was picked (value or evidence), via `holdsPaymentValue`; the client extraction-client drops such rows too (older servers).
- Category suggestions are matched by merchant name (classifyExtractedRows) and the re-suggest button applies them by clientId, never by array index.

## Tried and ruled out
- A position shift in classifyExtractedRows on today's dev: a Playwright probe replaying the 6-row server response placed every category on its own merchant row. The reported shift on the phone was not reproduced from dev code.

## Watch out
- holdsPaymentValue checks evidence as well as value on purpose: the span-choice step (findSpanChoices) recovers amount/date from evidence whose value is null; checking values alone would drop those rows.
- A scripted Jev that answers by segment text (tests/server/extraction.test.ts syntheticJev) reproduces server-side row shapes cheaply; use it before suspecting the client.
