---
title: "Ledger boot flash: derive ledger loading from the settled scope"
author: Shlee472
date: 2026-10-23
branch: lshwan/ledger-boot-flash
cost: { minutes: 9, tokens: 93446 }
touches:
  - app/App.tsx
  - tests/e2e/core.spec.ts
---

## Decided
- The unavailable-ledger flash on every boot came from `ledgerLoading` as state: the mount-time ledger effect ran with no group and set it false, then `/me` set the group and one render hit the `loadedLedgerScope !== scope` branch before the effect re-armed loading. Fix: keep `settledLedgerScope` (the scope whose initial load finished, success or failure) and derive `ledgerLoading = group !== '' && settledLedgerScope !== scope.current` during render. The ledger effect's cleanup ignores a superseded load and un-settles the scope it leaves; without that, returning to the last settled scope before the one in between settles (A→B→A, e.g. a poll's 401 makes the scope ':A' and the same user signs back in) showed the alert for the whole reload. live-refresh.spec.ts drives that path with a fake-clock poll.
- Boot-flash regression check: an `addInitScript` MutationObserver marks `<html data-ledger-unavailable-shown>` if `.ledger-unavailable` ever mounts; assert the attribute count is 0 after the ledger shows. It fails on both projects without the fix.

## Tried and ruled out
- An offline "cached ledger" start does not exist: `app/offline/` holds drafts and outboxes only. An offline boot shows the session-unavailable screen, and reconnecting re-runs the normal boot, so test the reconnect path (abort `/api/me`, unroute, click 연결 다시 시도).
- core.spec.ts "card holder and spender" (the 40 s stall on the 나의 다이어리 click): it is not this flash. The stall comes after saves within the same scope, and the flash needs a change of scope.

## Watch out
- Any new state reset on a scope change belongs to the derived check, not a `setX(true)` inside the effect: effects run after the first render with the new scope.
- `withErrorReference` adds 오류 번호 only for status ≥500 with a 32-hex `x-trace-id` header; a fulfilled route needs that header to show it.
