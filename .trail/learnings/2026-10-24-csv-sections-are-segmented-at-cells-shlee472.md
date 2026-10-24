---
title: CSV sections are segmented at cells for Jev extraction
author: Shlee472
date: 2026-10-24
branch: lshwan/real-jev-only
cost: { minutes: 7, tokens: 56571 }
touches:
  - docs/research/jev-evaluation.md
  - docs/validation/ios-validation.md
  - domain/extraction/csv-framing.ts
  - domain/extraction/jev-extraction.ts
  - tests/domain/jev-extraction.test.ts
  - tests/server/extraction.test.ts
---

## Decided
- The client sends a CSV as "labels\r\nrow" sections (csvInputs). The server's splitSegments now splits such a section at its cells (records() reports each cell's span, inside its quotes), then at whitespace within each cell. Plain text is still split at whitespace only, with every segment in cell 0.
- selectedSpan refuses a span whose segments lie in different cells. A row-wide answer leaves that field empty for manual entry instead of filling in the whole row.

## Tried and ruled out
- Splitting every comma, including in plain text. It would break unquoted amounts like 5,000원 and merchants that contain ", ".

## Watch out
- The synthetic Jev hid this bug for months: it parsed rows by its own rules. The real Jev returned the whole row as the merchant.
- A very wide CSV now has one segment per cell, so it can exceed paymentSegmentLimit and fall to line-by-line reading, or be refused with the existing message.
