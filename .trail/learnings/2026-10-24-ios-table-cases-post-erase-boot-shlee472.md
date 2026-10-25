---
title: "iOS table cases: post-erase boot screen and select menus"
author: Shlee472
date: 2026-10-24
branch: lshwan/ios-table-cases
cost: { minutes: 75, tokens: 303189 }
touches:
  - docs/validation/ios-validation.md
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - scripts/device/ios/ios-simulator.ts
  - tests/tooling/ios-suite-stall-retry.test.ts
  - scripts/device/ios/post-erase-boot-screen.ts
  - tests/tooling/post-erase-boot-screen.test.ts
---

## Decided
- The 2b6b1dd table-batch/table-cancel retry failures were lost taps: after `simctl erase`+boot, iOS 18.3 redraws the Apple-logo boot screen once, ~35–55 s after `bootstatus -b` returns, for ~2 s, over the running app. Reproduced 3/3 with no app; plain reboots (no erase) never show it. `prepareSuiteSimulator` now polls `simctl io screenshot --type=bmp -` (mean brightness < 0.1 = boot screen) until it has come and gone, bound 3 min (scripts/device/ios/post-erase-boot-screen.ts).
- Stalls ("App animations complete notification not received") start at a keyboard focus in registration; the app main thread is idle in the spindump — environment, handled by the stall retry.
- iOS 18 opens a <select> as a menu of Buttons, never a picker wheel; tapMenuOption must wait for the Button.
- Single cases on a worker's own simulator: change `suiteSimulatorName` locally (uncommitted) and run `--only`; the verifiers assert the simulator name, so a separate name option was dropped.

## Tried and ruled out
- Booting twice after erase: the boot screen still comes, ~53 s into the second boot.
- Finding a log marker for the boot screen: nothing reliable (healthappd activity coincides, not a usable signal).

## Watch out
- Ruled out as a cause: the app's 30 s live refresh does not close an open select menu (held open across a refresh 3/3 on the simulator), even though React 19 re-assigns option.selected on each commit. The 765746e menu came up empty and late under load.
- simctl BMP screenshots are ~12 MB: execFile needs encoding 'buffer' and a large maxBuffer.
- Screen recordings in xcresults are the fastest evidence for lost taps: extract frames with AVAssetImageGenerator (no ffmpeg on this Mac).
