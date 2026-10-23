---
title: "iOS suite: a tap under the status bar scrolls to top"
author: Shlee472
date: 2026-10-23
branch: lshwan/ios-refresh
cost: { minutes: 25, tokens: 46387 }
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - docs/features/device-erasure.md
  - docs/features/import-outbox.md
  - docs/features/ios-session-cookies.md
  - docs/features/transaction-people.md
  - scripts/build/native-patches/README.md
  - scripts/device/ios/ios-suite.ts
  - scripts/device/ios/xcode-tests.ts
  - scripts/device/ios/verify-ios-installed-native.py
  - docs/validation/ios-validation.md
---

## Decided
- testSharedCategories lost its tap on "소비 가져오기" because tapRevealed stopped dragging as soon as XCUITest called the button hittable, while its center sat under the status bar. iOS took the tap as a status-bar tap and scrolled the page to the top; the button never got the click. The recording shows the page still before the tap and jumping to the top right after it.
- tapRevealed now also requires the element's center to sit below the status bar (statusBarClearance) before tapping.

## Tried and ruled out
- Waiting for the element's accessibility frame to stop changing before the tap: categories still failed. The frames show no scrolling at the tap; the jump is the status-bar scroll-to-top.
- Comparing element screenshots for stillness: also failed, for the same reason.

## Watch out
- isHittable is true for a control under the status bar or Dynamic Island: the status bar is not part of the app's hit test.
- A "page jumps at the tap" in a recording is the status-bar scroll-to-top, not momentum scrolling.
