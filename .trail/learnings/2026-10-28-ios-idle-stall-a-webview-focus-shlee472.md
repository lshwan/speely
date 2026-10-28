---
title: "iOS idle stall: a WebView focus presentation, not the first keyboard"
author: Shlee472
date: 2026-10-28
branch: lshwan/ios-first-keyboard-stall
cost: { minutes: 18, tokens: 262719 }
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - scripts/device/ios/ios-suite.ts
  - scripts/device/ios/idle-stall-starts.ts
  - scripts/device/ios/idle-stall-files.ts
  - tests/tooling/ios-idle-stall-starts.test.ts
  - tests/tooling/ios-idle-stall-files.test.ts
---

## Decided
- AutoFill-off (PR #89) applied and did not help: in reports/ios-suite/1793142017148 the sign-in email and password Done taps sit at y 539 (no bar), and stalls went on (conflict-latest, table-batch, deletion, plus one at a select in design-conflict).
- Across 12 suite runs (881 launches, 35 stall starts), the first abandoned idle wait of a launch only ever followed a step that focuses a WKWebView form control: field taps 27/1723 (1.6%), native select-menu taps 6/632 (0.9%), and one at the deletion password field, which tapVisibleControl focuses by coordinate; button taps 0/3055, Done taps 0/1756. 34 of 35 began in the wait right after that step's own synthesized event.
- Not "the first keyboard after launch": stall rate by keyboard opening in a launch is 2.9%, 1.7%, 2.8%, 1.4%, then 0.9% for later ones, and select menus, which open no keyboard, stall too. The auth form (autocomplete fields, first ~15 s) runs 2-5%; ledger form fields about 0.2%.
- Next run's tally: each attempt writes idle-stalls.json from its xcodebuild log (scripts/device/ios/idle-stall-starts.ts, files in idle-stall-files.ts) and summary.json carries idleStalls (rates by step kind, keyboard-opening ordinal, Done-bar top at focus and at dismissal; unreadable records listed, never thrown). SpeelyUITests logs "Keyboard at focus" and "Keyboard at dismissal" activities (keyboard top, Done top, how far WebKit scrolled the field, seconds since the focusing tap) and names select taps "Open select menu" and coordinate field focuses "Focus field".

## Tried and ruled out
- A keyboard warm-up after boot: the evidence above does not single out the first keyboard, so it would not remove the trigger.
- Reading the bar from xcresults: passing tests drop their synthesized-event attachments, and a stalled attempt's screen recording is unfinished ("pending attachment"); only the log survives every attempt.

## Watch out
- Leading reading, not proven: one UIView animation start whose stop never arrives. When focus does not stall its idle wait is tight (p99 1.63 s, max 1.67 s) and the app is idle in the spindump, but an animation that keeps restarting would look the same from these records.
- The layout of a stalled opening is read only after its 60 s abandoned wait, a non-stalled one about 0.3-3 s after the tap, so a bar that appears late shows up more in stalled openings by timing alone. Compare openings by secondsSinceFocus (the dismissal reading comes after typing) before concluding "stalls only with the bar".
- Registration email lands at y 380, 417 or 462 after the name field's focus: WebKit's reveal scroll differs from launch to launch, and the name field itself sometimes shows the bar (Done 494). Read keyboardOpeningsByDoneTop and fieldShift before blaming one presentation.
