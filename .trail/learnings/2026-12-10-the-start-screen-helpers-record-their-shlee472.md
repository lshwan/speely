---
title: "The start-screen helpers record their restart through the caller, because worker fixtures and global teardown run outside any test"
author: Shlee472
date: 2026-12-10
branch: lshwan/phone-fixture
cost: { minutes: 9, tokens: 219988 }
id: l-c28c60d9
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/check.yml"
  - tests/acceptance/helpers/phone-acceptance-test.ts
  - tests/acceptance/web/accounts.spec.ts
  - tests/device/account-deletion.spec.ts
  - tests/device/accounts.spec.ts
  - tests/device/helpers/account-screens.ts
  - tests/device/helpers/global-setup.ts
  - tests/e2e/device-start-state.spec.ts
  - tests/tooling/device-start-recovery.test.ts
---

## Decided
`ensureSignedOut` takes a required recorder for its connection-error restarts: `annotateRunningTest` inside a test, `printOutsideTest` (console.warn to the run output) in the staging phone worker fixture's teardown and the device suite's global teardown. No default, so a new out-of-test caller cannot pick the one that throws.

## Tried and ruled out
Calling `test.info()` from the helper directly: it throws "test.info() can only be called while test is running" in a worker fixture or global teardown. On staging 0052d58 that crashed the phone worker after its 18 cases, and the dependent `phone-model` project (P16) was skipped.

## Watch out
Why the teardown saw a "connection error" (inferred from staging's Cloud Logging, 2026-12-10 11:21:20–23Z): the server answered the phone's /api/me with 401 (the last case's account had just been deleted), not an error, and the app then posted deletion-result and went through its erasure screen. `waitForStartScreen` waits for ledger-or-form-or-retry-button, then reads ledger and form and calls anything else 'connection-error' by elimination, so a remount between the wait and the reads reads as a connection error. With the recorder fix a misread costs one recorded restart; a positive classification is the open follow-up (no deterministic test found for the race).

In the code: tests/device/helpers/account-screens.ts (ensureSignedOut, recoverStart, waitForStartScreen); tests/acceptance/helpers/phone-acceptance-test.ts; tests/device/helpers/global-setup.ts; tests/tooling/device-start-recovery.test.ts is the first Vitest file to launch Chromium, so CI's domain-and-api job installs it before npm test.
