---
title: "The duplicate review names rows from the same import by their place in the batch, and saved records as new versus existing"
author: Shlee472
date: 2026-12-11
branch: lshwan/dup-labels
cost: { minutes: 4, tokens: 25571 }
id: l-f9781a0c
scope: repo
status: active
replaces: l-3a25f30d
src: agent
touches:
  - app/import/DuplicateReviewForm.tsx
  - tests/e2e/import-review-layout.spec.ts
  - app/ledger/TransactionRow.tsx
  - app/styles/import.css
  - app/styles/ledger.css
  - tests/e2e/transaction-list.spec.ts
---

## Decided
In the duplicate review shown when saving, a match against another row of the same import labels both sides by their place among the entries being saved ("N번째 내역"). A match against an already-saved record keeps "새 기록 / 기존 기록". The old labels named the source, not the row, so two identical pasted lines both read as "this import" and the user could not tell them apart. This came from the blind staging session on dev 30d9c39.
A review that names a row missing from the batch is skipped, the same way one whose own row is missing is skipped. It never falls back to the ambiguous label.

## Watch out
The place counts only the entries being saved, in the draft list's order. If the user removed drafts before saving, the numbers skip them. The server sets an in-batch target's id to the earlier row, so the flagged row is always the later number.
Tests on iOS, Android and the browser match the saved-record labels, so do not change those without updating the tests.
Browser tests in another worktree hold the same API port (8888). Wait for that run to finish rather than killing it.

In the code: app/import/DuplicateReviewForm.tsx (batchRowLabel, targetLabel, reviewHeadings); tests/e2e/import-review-layout.spec.ts ("repeats a line" test).
