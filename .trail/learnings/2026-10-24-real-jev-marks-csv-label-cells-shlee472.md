---
title: Real Jev marks CSV label cells as their fields
author: Shlee472
date: 2026-10-24
branch: lshwan/real-jev-only
cost: { minutes: 9, tokens: 140608 }
touches:
  - domain/extraction/csv-framing.ts
  - domain/extraction/jev-extraction.ts
  - tests/e2e/csv-model.spec.ts
  - tests/e2e/import-draft-model.spec.ts
  - tests/server/extraction.test.ts
---

## Decided
In a framed CSV/TSV section (label row + value row), label-row segments carry `isLabel`. They stay in the state text Jev reads for column context, but no field question is asked about them and `selectedSpan` never counts them. Kind evidence reads only non-label words (`unitValueWords`).

## Tried and ruled out
Asking about every cell, labels included: real jev-1.14.0 marked 가맹점/금액/날짜/시간 as merchant/amount/date/time (0.55-0.81), so each field picked two non-contiguous segments, every pick was refused, and the row came back as "결제 내역을 찾지 못했어요".

## Watch out
`answers.noul` throws on an unasked key; skip label segments before calling `yes`. The real-Jev e2e specs date their rows 2026-09-09 and check the current-month home total, so they pin the page clock with `page.clock.setFixedTime`.
