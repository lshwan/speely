---
title: "A case's start restarts a signed-in device before signing out, because the last case may have deleted its account"
author: Shlee472
date: 2026-12-06
branch: lshwan/phone-acceptance
cost: { minutes: 11, tokens: 212983 }
id: l-7c89e5d5
scope: repo
status: active
src: agent
touches:
  - tests/e2e/device-start-state.spec.ts
  - tests/tooling/system-buttons.test.ts
  - tests/device/helpers/account-screens.ts
---

## Decided
- `ensureSignedOut` restarts the device (phone relaunch, web reload) when it finds a signed-in screen, then signs out only if the fresh boot's /me still says signed in. The staging phone suite deletes each case's accounts through the API and never relaunches between cases, so the next case started on a dead ledger shell: settings' request got a 401, the app showed the sign-up form, and signOut waited for '이 계정에서 로그아웃'.
- Why failures alternated with passes: a failed case leaves the sign-up form on screen, and Playwright replaces the worker after a failure, whose phone fixture teardown relaunches and runs ensureSignedOut; either way the next case starts signed out and passes.
- The cleanup's "refused every password" on those cases was a consequence: the case died before signing its account up. Only the message changed.
- System buttons (P17's SMS permission '허용') are found and tapped through `uiautomator dump` + `adb shell input tap`, not Playwright's AndroidDevice.wait/tap. The phone is opened with `omitDriverInstall` (no Playwright driver apps on the user's phone), so native selectors had no driver and every wait timed out, although the screenshot showed '허용'. On no match the dump's permission-dialog part is attached as `permission-dialog-dump`.

## Tried and ruled out
- Racing the sign-out presses against the auth form: a losing click keeps retrying in the background and can hit '설정' after the next sign-up lands.
- A uiautomator dump while Playwright's Android driver runs: the two collide over UiAutomation (exit 137 or an ERROR line), recorded in docs/validation/real-card-sample-validation.md. Never mix them.

## Watch out
- A phone relaunch replaces the Page: never hold `device.page()` across signIn/signUp/ensureSignedOut on the phone.
- Strict `waitForStart` stays unchanged so session-survives-restart regressions still fail.
- uiautomator output without `<hierarchy` is unreadable, not an empty screen; the attachment says so with its first line.
- Unverified on the S24 when written: that `input tap` at the dump's bounds grants the permission. The next staging P17 shows it.

In the code: tests/device/helpers/account-screens.ts ensureSignedOut, tests/e2e/device-start-state.spec.ts, tests/acceptance/helpers/system-buttons.ts, phone-acceptance-test.ts pressFirstSystemButton, tests/device/helpers/app.ts connectDevice.
