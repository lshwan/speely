---
title: "iOS idle stall: the auth form, not the early keyboard; text-password experiment"
author: Shlee472
date: 2026-10-29
branch: lshwan/ios-early-keyboard-stall
cost: { minutes: 7, tokens: 142985 }
touches:
  - docs/validation/ios-validation.md
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - scripts/build/suite-auth-fields-plugin.ts
  - scripts/device/ios/ios-suite.ts
  - scripts/device/ios/stall-experiment.ts
  - tests/tooling/suite-auth-fields.test.ts
---

## Decided
- The auth form, not the early keyboard. Over all 22 runs in reports/ios-suite (1,623 launches, 3,246 keyboard openings, every attempt's xcodebuild.log through readIdleStallStarts): openings 1-3 of a launch stall 68/1,996 on auth fields, 0/124 on other fields (~4.2 expected at the auth rate, P(0) ~1.4%); 0/72 when it is the launch's first opening, all relaunched ledger/table fields (~2.5 expected, P(0) ~8%). Same picture by time: first 20 s, auth 68/1,995 vs other 0/74. Relaunched launches (index 1-2) stall on auth too (7/83), so it is not the fresh install either.
- Other forms with password inputs do not stall (password change 0/66, deletion 0/9); both lack an email/username field. Remaining auth-only suspect: WebKit seeing a credential form (email + password in one form).
- Experiment `--experiment text-auth-password` (authFields `bare-text-password`): bare hints plus type="password" → type="text" in the suite's iOS loopback native-debug build. SpeelyUITests reads SPEELY_SUITE_AUTH_FIELDS (passed by ios-suite.ts via TEST_RUNNER_) and then finds the password as textFields["비밀번호"]. Decision rule in docs/validation/ios-validation.md.

## Tried and ruled out
- A keyboard warm-up per launch: non-auth early openings never stalled, so it would only hide nothing.
- An element-type predicate query for the password (works for both types): XCTest may describe the step without "TextField"/"SecureTextField", and classifyStep would then count it as "other". An explicit env switch keeps the product run's query and log text unchanged.

## Watch out
- Older runs (before 1793189761809) log auth taps as `TextField (Element at index 0|1)`, `SecureTextField (First Match)`, `"hello@example.com" TextField` and `"가계부에서 사용할 이름" TextField` (the sign-up name's placeholder), not by label; a tally keyed on "이름|이메일|비밀번호" misses them and makes auth look like "non-auth early fields".
- Pre-1793189761809 coordinate taps `Tap Target Application ... -> (x, y)` that stall late (21-132 s) are select-menu opens, logged before the "Open select menu" activity existed.
- No auth focus ever happens after the 3rd opening or after 20 s, so "auth at any time" vs "auth early" is still unsplit.
- text-auth-password also changes the password field's keyboard traits (secure entry, autocapitalization). A run where only the password stalls vanish while name/email stalls stay is a split result, not "input type is not the trigger"; the doc's decision rule has that branch.
