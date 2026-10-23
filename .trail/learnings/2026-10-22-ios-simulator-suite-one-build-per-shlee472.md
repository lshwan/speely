---
title: "iOS simulator suite: one build, per-test servers behind a switchboard"
author: Shlee472
date: 2026-10-22
branch: lshwan/ios-refresh
cost: { minutes: 42, tokens: 379721 }
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - scripts/build/prepare-native-ios.py
  - scripts/device/ios/eval-ios-crypto.ts
  - scripts/device/ios/eval-ios.ts
  - scripts/device/ios/verify-ios-categories.ts
  - scripts/device/ios/verify-ios-conflict-latest.ts
  - scripts/device/ios/verify-ios-conflict.ts
  - scripts/device/ios/verify-ios-deletion.ts
  - scripts/device/ios/verify-ios-design-conflict-latest.ts
  - scripts/device/ios/verify-ios-design-conflict.ts
---

## Decided
- The iOS suite (scripts/device/ios/ios-suite.ts) builds the app once, pointed at a fixed loopback switchboard (port 8796), and reroutes it per test to that test's own server/fault fixture. Each test gets a fresh server + SQLite, the synthetic Jev preloaded (scripts/device/synthetic-jev-preload.ts, TYPESAFE_API_KEY=synthetic placeholder), SPEELY_LOG_LEVEL=debug to reports/ios-suite/<run>/<case>/server.log.
- Between tests: simctl uninstall app + UI runner, and `simctl keychain reset` (the keychain survives uninstall; outbox/draft keys live there).
- Dedicated simulator Speely_iOS_Suite (iPhone 16, iOS 18.3), erased before and after a run.
- Verifiers (verify-ios-*.ts / .py) take `<report> <output>` from the runner and read the case name from report.suite instead of SPEELY_IOS_SUITE.
- The app has no single-transaction delete; "ledger delete" coverage is account deletion; duplicate review got its own XCUITest (testDuplicatePaymentReview).

## Tried and ruled out
- Rebuilding the native app per test (old eval-ios.ts): the API origin is baked in at build, and each build costs minutes.
- Turning a dropped fixture response into a 502 in the switchboard: the app must see a lost connection, so forward errors destroy the client socket.

## Watch out
- prepare-native-ios.py required an "upstream control" iOS framework that @cantoo/capacitor-llama 0.1.6 never ships; fresh checkouts failed with "Original upstream control unavailable". It is now optional; only checkouts with an old .cache/native-ios-upstream have it.
- The first clean native build compiles llama.cpp for two slices and takes a long time.
- The extraction-failure case relies on the synthetic Jev finding no payment in a row whose merchant names no kind (합성가맹); the real model's failure on long tables is no longer what it tests.
