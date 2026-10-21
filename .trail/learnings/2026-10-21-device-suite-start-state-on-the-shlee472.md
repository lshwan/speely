---
title: Device suite start state on the connection-error screen
author: Shlee472
date: 2026-10-21
branch: lshwan/device-first-launch
cost: { minutes: 3, tokens: 80442 }
touches:
  - tests/device/helpers/account-screens.ts
  - tests/device/offline.spec.ts
---

## Decided
- tests/device/helpers/account-screens.ts has two start waits. `waitForStart` is strict: a loaded ledger or the auth form, and the startup connection-error screen ("연결 다시 시도") fails the test at once. `recoverStart`, used only by `ensureSignedOut` (so by signUp/signIn/expectSignInRefused at a spec's start), restarts the app up to `connectionErrorRestartLimit` (2) times past that screen, adds a `connection-error-restart` annotation per restart, then fails.
- Checks that run after a deliberate restart (accounts.spec.ts: restart, then expect 'signed-in') use the strict `waitForStart`. The error screen appears for any non-401 /me failure (5xx, 429, schema mismatch; App.tsx loadMe), so recovering there would relaunch past a real session defect.
- Restart (fresh page) rather than pressing "연결 다시 시도": after a press, waiting for the error to hide races a fast re-failure; a relaunch starts from the loading screen.

## Tried and ruled out
- Recovering in every `waitForStart` call: it would hide session-survives-restart regressions.
- Launch order as the cause of the fresh-install failure seems unlikely: Playwright runs webServer → globalSetup (adb reverse redirect) → workers, and the phone worker fixture relaunches the app after that. The real cause is undiagnosed; a `connection-error-restart` annotation in reports/device-results.json shows it recurring.

## Watch out
- tests/device/offline.spec.ts asserts the error screen itself and must not reach `ensureSignedOut` on the offline device while offline, or the restarts would hide what it checks.
- A spec that calls `restart()` and then `signIn`/`signUp` directly goes through `recoverStart`; check the start state with `waitForStart` first if the restart itself is under test.
