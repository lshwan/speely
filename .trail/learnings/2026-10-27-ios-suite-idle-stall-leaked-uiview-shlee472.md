---
title: "iOS suite idle stall: leaked UIView animation at the AutoFill keyboard"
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
- Where stalls start (11 runs, 25 stalls): 22 at the auth form's name/email/password fields (2.2% of 982 taps), 1 at a password-confirm field, 1 in ~480 taps on the ledger form fields. Taps 4–6 after a launch: 0/316. The Done-bar tap point shows a 45 pt bar above the keyboard on email/password (y 494) that the name field lacks (y 539), with the prediction bar already off: the Password AutoFill bar.
- Not the app: no CSS animation or transition exists; inputs are 16px at phone width (no focus zoom); app and WebContent main threads idle in the xcresult spindump; no request during the stall. Fix: com.apple.WebUI AutoFillPasswords=false in quietKeyboard (the key appium-ios-simulator's setAutoFillPasswords writes, on a booted simulator).

## Tried and ruled out
- Focus zoom of sub-16px inputs: the mobile rule already sets them to 16px.
- App-side autocomplete changes: they would take AutoFill from real users, who never see XCTest's counter.

## Watch out
- Which UIView animation leaks is not proven; only that the stalls start at the AutoFill-classified fields' keyboard. If stalls persist after this change, compare the Done tap y (bar gone?) before suspecting anything else.
- Count stall starts per launch, not every 60 s wait: after a stall begins, every wait in that process times out, which inflates later fields.
- Spindumps of the stalled app are attached to the xcresult (export attachments).
