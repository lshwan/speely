---
title: "Device suite: checking every view from both devices"
author: Shlee472
date: 2026-10-20
branch: lshwan/device-full-e2e
cost: { minutes: 69, tokens: 355338 }
touches:
  - tests/device/account-deletion.spec.ts
  - tests/device/accounts.spec.ts
  - tests/device/backup.spec.ts
  - tests/device/categories.spec.ts
  - tests/device/diary.spec.ts
  - tests/device/helpers/account-screens.ts
  - tests/device/helpers/devices.ts
  - tests/device/helpers/import-screens.ts
  - tests/device/helpers/ledger-screens.ts
  - tests/device/helpers/sharing-screens.ts
---

## Decided
- tests/device/helpers/ledger-views.ts derives every dependent view (diary widgets, 소비 내역, 분류 확인) from one expected ledger state and compares exactly; specs call it after every state change, on both devices (`expectLedgerViewsOnBoth` restarts the observer first).
- Every flow loops over `startingDevices` (phone, web) via `devicesFor`; only real statements and the Android system-bar check stay phone-only.
- Web offline = `context().route('**/api/**', abort)`; web on another server = `route.fetch` to the other port + `fulfill` (cookies are per host, so both servers share the jar). The other server must list the web origin in SPEELY_ORIGINS.

## Tried and ruled out
- Matching the recorder in a 소비 내역 detail with `\S+`: synthetic names contain spaces.

## Watch out
- The phone keeps the chosen ledger in sessionStorage, so a relaunch opens the account's first (own) ledger; re-select a shared ledger after every restart (`observerLedgerId`). The web keeps it across reloads.
- A flow that runs twice on one run ledger must clear its own derived files first (backup.ts refuses to overwrite).
- `ensureSignedOut` waits for the ledger or the sign-in form; a device left on the forgot-password form is neither and hangs.
- A full run is ~45 min, mostly waiting out the shared 180/min and auth 10/min limits.
