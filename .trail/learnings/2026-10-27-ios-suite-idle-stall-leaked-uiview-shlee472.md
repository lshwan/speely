---
title: "iOS suite idle stall: leaked UIView animation at an early keyboard"
author: Shlee472
date: 2026-10-27
branch: lshwan/ios-app-idle-stall
cost: { minutes: 14, tokens: 243947 }
touches:
  - scripts/device/ios/ios-simulator.ts
  - tests/tooling/ios-simulator-prepare.test.ts
---

## Decided
- What XCTest's idle wait counts (strings in XCTAutomationSupport): it swizzles UIViewAnimationState animationDidStart:/animationDidStop:finished: and waits until no UIView animation is in progress. A start that never gets its stop leaves the process "animating" until it exits, so every later wait times out at 60 s ("App animations complete notification not received"). In reports/ios-suite/1793130672975/password the stall began at a sign-in email tap and ended only at the app's terminate and relaunch.
- Where stalls start (11 runs, 25 stalls): first idle timeout on 이름 6, 이메일 8, 비밀번호 9 (the auth form, 2.2% of its taps), 1 at a password-confirm field, 1 in ~480 taps on the ledger form fields. Nearly all fall on the first or second keyboard opening after a launch; taps 4-6 after a launch: 0/316.
- Both readings fit, (b) without exception: (a) the Password AutoFill bar, which email/password show with the prediction bar off (Done tap y 494) but the name field does not (y 539), so it cannot explain the 6 name-field stalls; (b) the first keyboard appearance after a launch, whatever its bar.
- Not the app: no CSS animation or transition exists; inputs are 16px at phone width (no focus zoom); app and WebContent main threads idle in the xcresult spindump; no request during the stall.
- Tried first, as the cheapest hypothesis to test, not an established cause: com.apple.WebUI AutoFillPasswords=false in quietKeyboard (the key appium-ios-simulator's setAutoFillPasswords writes, on a booted simulator).

## Tried and ruled out
- Focus zoom of sub-16px inputs: the mobile rule already sets them to 16px.
- App-side autocomplete changes: they would take AutoFill from real users, who never see XCTest's counter.

## Watch out
- Which UIView animation leaks is not proven. If stalls persist with AutoFill off, first check the bar is gone (email/password Done tap near y 539), then test reading (b): whether stalls stay on the first keyboard opening after launch, e.g. by opening and closing a keyboard once before the first measured step.
- Count stall starts per launch, not every 60 s wait: after a stall begins, every wait in that process times out, which inflates later fields.
- Spindumps of the stalled app are attached to the xcresult (export attachments).
