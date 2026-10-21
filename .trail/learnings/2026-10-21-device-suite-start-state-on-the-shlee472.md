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
- tests/device/helpers/account-screens.ts `waitForStart` accepts three screens: loaded ledger, auth form, or the startup connection-error screen ("연결 다시 시도"). On the error screen it calls `device.restart()` up to `connectionErrorRestartLimit` (2) times, then throws a message naming the device. Every signUp/signIn/ensureSignedOut goes through it, so each spec reaches a known start state.
- Restart (fresh page) rather than pressing "연결 다시 시도": after a press, waiting for the error to hide races a fast re-failure; a relaunch starts from the loading screen, so there's no race.

## Tried and ruled out
- Blaming launch order for the fresh-install failure: Playwright runs webServer → globalSetup (adb reverse redirect) → workers, and the phone worker fixture relaunches the app after that. The error screen came from a failed first session check, not a launch before the redirect.

## Watch out
- tests/device/offline.spec.ts asserts the error screen itself and must not call waitForStart while offline, or the restarts would hide what it checks.
- `trail check` on this branch compares against main (~500 files), so most hits are in files the branch never touched.
