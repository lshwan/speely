---
title: "The device helpers wait for the auth form to keep one mode before switching it, because a case's start can mount it twice"
author: Shlee472
date: 2026-12-06
branch: lshwan/signup-race
cost: { minutes: 11, tokens: 159110 }
id: l-1c4a3363
scope: repo
status: active
src: agent
touches:
  - tests/acceptance/helpers/phone-acceptance-test.ts
  - tests/device/helpers/account-screens.ts
  - tests/device/helpers/app.ts
  - tests/device/helpers/devices.ts
  - tests/device/helpers/global-setup.ts
  - tests/e2e/device-start-state.spec.ts
---

## Decided
- signUp and signIn (and everything that signs in through submitSignIn) read the auth form's mode only after it has kept one mode for several reads in a row (6 reads, 250 ms apart). They press the mode switch only from the other mode, with a 3 s limit. If the press misses, they wait for the form to settle again, up to 3 switches.
- Cause of staging P09's flake on 22f83cd: the phone booted with the previous case's deleted session. /me returned 401, so the form mounted in sign-in mode with the refusal notice. Then the deletion-result check erased the device and remounted the form without the notice, in sign-up mode. signUp saw the first mount and pressed '처음인가요? 계정 만들기', which the second mount had removed, and then timed out after 30 s. The case's traced records show the order: /me 401, POST deletion-result 200, then more /me 401s.
- The page was not stale after #167's restart: device.page() is read after ensureSignedOut.

## Tried and ruled out
- Waiting only for a quiet period, then pressing with the default timeout. A remount slower than the window still removes the switch under a 30 s press. The reviewer flagged this, and an e2e case reproduces it with a remount on mouseover.
- Racing the switch press against the target submit button. A losing click keeps retrying in the background (see the #167 learning). A time limit on the click itself cancels the click when it runs out.

## Watch out
- A remount after the final settle, while the fields are being filled, is still not covered.
- Each sign-up and sign-in now costs about 1.25 s more, for the settle.

In the code: tests/device/helpers/account-screens.ts showAuthMode/settledAuthMode/pressAuthModeSwitch; Device.press options in tests/device/helpers/devices.ts and tap in app.ts; tests/e2e/device-start-state.spec.ts showRemountingAuthForm.
