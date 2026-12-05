---
title: "The device suite forgets its own accounts' erasure keys at global teardown, matched through the run's ledgers"
author: Shlee472
date: 2026-12-05
branch: lshwan/erasure-key-leak
cost: { minutes: 13, tokens: 159422 }
id: l-0f249434
scope: repo
status: active
src: agent
touches:
  - tests/device/helpers/phone-erasure-keys.ts
  - tests/tooling/phone-erasure-keys.test.ts
  - tests/device/helpers/global-setup.ts
  - tests/device/helpers/test-ledger.ts
---

## Decided
- The device suite removes the phone's saved erasure keys for the accounts it created, once per run, in global teardown while the adb redirect still points at the test server: relaunch the app, sign it out (a signed-in app re-saves its account's key next tick), put back any set-aside keys, then remove the run's keys.
- A key is the run's when its ownerId is in a run ledger's users, or sha256(receiptToken) is in that ledger's device_erasure_keys or deletion_receipts. Deleting an account copies its key hashes into deletion_receipts, so accounts created and deleted inside one test are still found. The user's own key is registered only with the live beta server, so it can never match.
- Global setup, after the redirect, puts back keys a killed run left set aside (idempotent).

## Tried and ruled out
- Signing out and cleaning in the worker-scoped phone fixture teardown: it runs on every worker restart after a failure, and specs such as android-statements rely on the restarted worker finding the app still signed in.
- Matching only ownerId against the ledger's users at the end: accounts deleted during the run are gone from users by then.

## Watch out
- A run killed before global teardown still leaves its keys, and the next run erases its ledgers before anything could identify them.
- account-screens' recoverStart calls test.info() on the connection-error restart path, which throws outside a test, so a teardown that meets the connection-error screen fails its cleanup (the redirect still restores).

In the code: tests/device/helpers/global-setup.ts (withPhoneApp, forgetRunAccounts), tests/device/helpers/phone-erasure-keys.ts (runCreatedErasureKeys, forgetRunErasureKeys, set-aside helpers moved from account-deletion.spec), tests/device/helpers/test-ledger.ts (erasureRegistrations).
