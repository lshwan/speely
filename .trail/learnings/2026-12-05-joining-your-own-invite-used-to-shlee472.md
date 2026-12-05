---
title: "Joining your own invite used to consume it, so the next paste looked expired"
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-invites
cost: { minutes: 26, tokens: 286176 }
id: l-acb1a727
scope: repo
status: active
src: agent
touches:
  - app/ledger/JoinLedgerForm.tsx
  - app/ledger/PendingInvites.tsx
  - app/ledger/Sharing.tsx
  - app/ledger/useSharingRequests.ts
  - app/styles/ledger.css
  - db/migrations.ts
  - docs/features/sharing-invites.md
  - domain/contracts.ts
  - experiments/server-model/eval-jev-chat.ts
  - scripts/regression/eval-backup-deletion.ts
---

## Decided
A join now refuses, without consuming the code, when it is your own invite or you already belong to the ledger (409), and tells unknown / used / cancelled / expired apart (400). The blind session's "fresh code says expired or used" was not an expiry bug: the first paste of the owner's own code returned 200 (members insert ON CONFLICT DO NOTHING) and marked it used, so every later paste failed.
Pending invites are listed back to their creator by an opaque invite id with only the expiry; the code itself cannot be shown again because the server stores only its SHA-256.
Distinguishing the refusal reasons leaks nothing useful: a code is 192 random bits, so only someone already holding it learns its state.
The Sharing screen re-reads the invite list when a create or cancel finished while a list load was in flight, instead of merging by id. The server's list is the truth, and re-reading also keeps a cancelled invite from coming back, which merging by id would not.
To reproduce "the server read the list before the create, and the answer arrived after it", the e2e test calls `route.fetch()` first, signals that the server has read the list, creates the invite, and only then fulfils the route with the earlier response.

## Tried and ruled out
Keeping the code on the device to show it again after reopening: it would put an invite secret in web storage, more broadly than before.
Holding the request in `page.route` before it reaches the server: when it is released, the server reads the list after the create, so the list already includes the new invite and the test passes without the fix.

## Watch out
Revoke still accepts the old { token } body: installed apps from earlier releases ship their own bundle and send it. Remove that branch only once those apps are gone.
Cancelled is its own column now (revoke and member departure set it); `used` means a join used the code. Rows revoked before migration 7 read as used.

In the code: server/groups/service.ts (joinLedger, inviteRefusalReason, cancelInvite), server/groups/invites.ts, db/migrations.ts version 7, app/ledger/PendingInvites.tsx, app/ledger/JoinLedgerForm.tsx.
Without waiting for the server's read before the create, the test can still pass by luck when the GET reaches the server after the POST. It can pass falsely but never fail falsely.

In the code: app/ledger/Sharing.tsx (inviteChangeCount, loadCurrentInvites), tests/e2e/sharing-invites.spec.ts ("arrives late without dropping the new code").
