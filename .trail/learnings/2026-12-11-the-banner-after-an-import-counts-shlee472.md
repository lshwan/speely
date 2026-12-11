---
title: "The banner after an import counts what waits in the classification inbox from the save reply, not from what the client sent"
author: Shlee472
date: 2026-12-11
branch: lshwan/manual-feedback
cost: { minutes: 10, tokens: 158692 }
id: l-d5d88fc0
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/import/ImportDialog.tsx
  - app/import/ManualEntryForm.tsx
  - app/import/transaction-save.ts
  - app/import/useManualEntry.ts
  - app/styles/import.css
  - domain/contracts.ts
  - domain/import-outcome.ts
  - domain/manual-entry.ts
  - tests/device/helpers/ledger-screens.ts
---

## Decided
The banner after a save points at 분류 확인함 only when a newly inserted row is still 'suggested'. That count comes from the server's save reply, which already returned each saved transaction; the client schema used to strip it and now keeps `transaction.classification`.

## Tried and ruled out
Counting 'suggested' rows in what the client sent: a server pattern rule can confirm a suggested row on save, so the client would still point at an empty inbox. Manual records are always 'confirmed' and never enter the inbox.

## Watch out
Device and e2e tests that wait for the banner after a manual record now expect "소비를 장부에 기록했어요."; reads and table imports keep "소비를 가져왔어요. 분류 확인함에서 확인하세요."

In the code: domain/import-outcome.ts (awaitingReviewCount, importOutcomeNotice), domain/contracts.ts transactionSaveResultsSchema, server/ledger/service.ts saveTransaction (rule confirms), tests/device/helpers/ledger-screens.ts recordManually.
