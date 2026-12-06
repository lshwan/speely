---
title: Hidden transactions are dropped in the one member read function; a refund is hidden through its purchase; hiding is not an edit
author: Shlee472
date: 2026-12-06
branch: lshwan/selective-hiding-app
cost: { minutes: 34, tokens: 376631 }
id: l-8cffef98
scope: repo
status: active
src: agent
touches:
  - app/ledger/VisibilityToggle.tsx
  - tests/e2e/transaction-hiding.spec.ts
  - app/App.tsx
  - app/ledger/useLedger.ts
  - app/styles/ledger.css
  - docs/features/transaction-hiding.md
  - docs/status/mvp-plan.md
  - domain/unsaved-rows.ts
  - tests/domain/unsaved-rows.test.ts
  - server/account/account-deletion-impact.ts
---

## Decided
- MVP M15 hiding is a `transactions.hidden` column (migration 8), never part of the payload, so edits, departure rewrites and imports cannot clear it. Only the recorder (ownerId) may set it.
- Every member read goes through `listTransactions` (list, `/query`, chat, import's duplicate check; widgets compute from the list), so that is the one place others' hidden rows are dropped. A new member read path must go through it or repeat the rule.
- A linked refund is hidden while its purchase is hidden (`withRefundOrigin` ORs the purchase's flag); it cannot be shown alone (409), and the app's switch for it is disabled and named "원 결제와 함께 숨겨짐". A refund may be hidden on its own.
- Hiding keeps the revision: offline-outbox saves and edits started before it still land.
- The recorder's own totals still count their hidden rows; other members' totals exclude them.

## Tried and ruled out
- Filtering hidden rows out of the deletion preview's linked-refund count: `deleteAccount` refuses (409) on that same count, so filtering it let an account be deleted under another author's hidden refund. Only the people-reference count leaves hidden rows out.
- Reading the stored flag alone in the deletion preview: refunds hidden through their purchase have flag 0 and were still counted.

## Watch out
- `keepUnsavedRows` keeps a locally edited row whole; it now takes `hidden` from the server, since hiding is never a local edit.
- Inserts into `transactions` name their columns now; tests that insert positionally (8 values) only work on schemas before version 8.

In the code: server/ledger/service.ts (listTransactions, withRefundOrigin, setTransactionHidden), server/account/account-deletion-impact.ts, app/ledger/VisibilityToggle.tsx, docs/features/transaction-hiding.md.
