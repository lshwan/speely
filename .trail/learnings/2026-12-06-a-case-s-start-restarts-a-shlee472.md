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
  - tests/tooling/permission-dialog-dump.test.ts
  - tests/device/helpers/account-screens.ts
---

## Decided
- `ensureSignedOut` restarts the device (phone relaunch, web reload) when it finds a signed-in screen, then signs out only if the fresh boot's /me still says signed in. The staging phone suite deletes each case's accounts through the API and never relaunches between cases, so the next case started on a dead ledger shell: settings' request got a 401, the app showed the sign-up form, and signOut waited for '이 계정에서 로그아웃'. Every other case failed (the failed one left the form, so the next passed).
- The cleanup's "refused every password" on those cases was a consequence: the case died before signing its account up. Only the message changed.
- P17 (SMS permission dialog): the failure screenshot shows One UI's dialog with '허용', yet no selector matched. No dump existed, so the matcher was left alone; on no match the harness attaches `permission-dialog-dump` (all packages on screen, texts only for *permissioncontroller).

## Tried and ruled out
- Racing the sign-out presses against the auth form: a losing click keeps retrying in the background and can hit '설정' after the next sign-up lands.

## Watch out
- A phone relaunch replaces the Page: never hold `device.page()` across signIn/signUp/ensureSignedOut on the phone.
- Strict `waitForStart` stays unchanged so session-survives-restart regressions still fail.
- Next staging run: read P17's `permission-dialog-dump` attachment before widening the matcher; if the dump shows id/text that the selectors match, the Playwright Android driver is not seeing the dialog.

In the code: tests/device/helpers/account-screens.ts ensureSignedOut, tests/e2e/device-start-state.spec.ts, tests/acceptance/helpers/permission-dialog-dump.ts, phone-acceptance-test.ts pressFirstSystemButton.
