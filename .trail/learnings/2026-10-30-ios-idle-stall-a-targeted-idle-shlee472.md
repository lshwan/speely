---
title: "iOS idle stall: a targeted idle-wait skip on auth taps cannot work"
author: Shlee472
date: 2026-10-30
branch: lshwan/ios-auth-idle-skip
cost: { minutes: 2, tokens: 70691 }
---

## Decided
- XCTest (Xcode 16.2) has no public API to skip the wait-for-idle for one interaction: the public headers expose only waitForExistence/waitForNonExistence/waitForState; every XCUIElement/XCUICoordinate tap and typeText waits for idle. The only route is swizzling private -[XCUIApplicationProcess waitForQuiescenceIncludingAnimationsIdle:...] (what WebDriverAgent does), which is unsupported.
- Skipping the auth tap's wait would not help anyway: the leaked animation starts with the tap's own synthesized event, and a keyboard-focus stall never clears inside the process. In reports/ios-suite/1793283426140/categories a 비밀번호 stall at 77 s made every later wait time out 60 s (Type, Done, buttons, then 카테고리 이름 — the "late non-auth stall" in that run was this same stall carried over).
- Across the 9 experiment runs (1793231177958..1793290981986), 39 stall starts; 7 cleared in-process and all 7 were select-menu stalls (they end when the menu closes). 0 keyboard-focus stalls cleared.

## Tried and ruled out
- "Targeted idle skip" on auth-form taps only: it would just move the 60 s timeouts to the next step (typeText, Done), which must keep the idle wait. Stopped and reported instead of implementing.

## Watch out
- Count a stall once per process: later abandoned waits in the same launch are the same stall, not new ones on other fields.
- Options still open (user's call): relaunch the app as soon as an auth stall is detected (e.g. a short keyboard waitForExistence instead of the 60 s idle wait); seed the session via the API so most tests skip the auth form; or the private swizzle with explicit approval.
