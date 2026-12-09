---
title: "iOS UI tests find web radios by label and value, and framed pages follow the layout viewport so the keyboard cannot blank them"
author: Shlee472
date: 2026-12-09
branch: lshwan/ios-suite
cost: { minutes: 12, tokens: 247449 }
id: l-807a0447
scope: repo
status: active
src: agent
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - app/App.tsx
  - tests/e2e/app-shell.spec.ts
---

## Decided
- Measured on the dev 04a85f91 simulator run: WKWebView exposes every `<input type=radio>` to XCUITest as a plain `Other` element (label = aria-label, value "0"/"1"), never a RadioButton, so `webView.radioButtons[...]` matches nothing. The UI tests find a radio by label plus a 0/1 value; the wrapping `<label>` has the same label but no value.
- Measured: focusing a field low on a framed page (설정 → 함께 쓰는 카테고리 rename) blanked the page above the iOS keyboard. Inferred cause: the frame height came from visualViewport.height while WebKit pans the visual viewport down the layout viewport to reveal the field. The frame now follows the layout viewport (documentElement.clientHeight), which Android adjustResize still shrinks.
- The people sheet stays open after its save, also when the save conflicts, and covers the conflict panel's buttons on phones. The iOS conflict cases close it with an outside tap (on the conflict heading). Whether the app should close it itself is an open UX question.

## Tried and ruled out
- Tapping the drop zone's "파일 선택" text: the transparent file input ("내역 파일") lies on top, so XCUITest calls the text not hittable. Tap the input.

## Watch out
- Test steps written after a passing simulator run are unverified until the next run; several of these (radio queries, the 파일 선택 tap) had never run on a simulator.
- The manual amount field groups thousands on blur ("7,300"); read it that way after the field loses focus.

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift (radioOption, closePeopleSheet, importSyntheticCardFile), app/App.tsx (--visible-height effect), tests/e2e/app-shell.spec.ts (keyboard visual-viewport case).
