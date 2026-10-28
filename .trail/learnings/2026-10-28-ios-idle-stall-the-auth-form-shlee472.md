---
title: "iOS idle stall: the auth form, not launch timing"
author: Shlee472
date: 2026-10-28
branch: lshwan/ios-auth-form-stall
cost: { minutes: 45, tokens: 5118 }
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
---

## Decided
- Over 12 suite runs (reports/ios-suite/*, parsed with readIdleStallStarts over every attempt's xcodebuild.log), keyboard-focus stall starts: auth form 32/1163 (2.8%; login email 6.0%, signup name 2.3%, email 1.7%, password 3.4%, login password 1.6%); every other field 2/~650 (0.3%). Non-auth fields focused in the first 20 s of a launch: 0/47. So it is the auth form, not the first seconds after launch.
- In 1793189761809 (the only run with layout records) every auth focus made WebKit reveal-scroll the field (fieldShift -44 to -247): the form sits low on the phone page. Stalled and non-stalled auth openings look identical (same tap time, same shift), so it is a race inside that presentation.
- Harness step raiseAuthForm (SpeelyUITests registerAccount/logIn) drags the auth page up before the first focus, so WebKit has no reveal scroll to run as the keyboard opens. It is a candidate fix and the experiment: next run, read fieldShift and stalls per field.

## Tried and ruled out
- Launch timing / page still settling: see the 0/47 above; 2nd and 3rd openings at 8-14 s stall too.
- Anything the app does on the auth screen: no fonts loaded, no CSS animation, no keyboard plugin, one /api/me ~1.8 s before the first tap, app idle in the spindump.

## Watch out
- The page scrolls only ~200 pt (signup) / ~115 pt (login), so the password field likely still gets a reveal scroll; judge reveal-scroll on name and email if so.
- The other auth-only difference is the inputs' autocomplete (nickname, email, new/current-password). Other fields with those values (password panel, deletion) were 1/~48, too few to split. If stalls persist with fieldShift near 0, that is the remaining reading; changing autocomplete takes AutoFill from real users and is a product decision.
- Auth focus idle waits run a bit longer than other fields' (p50 1.46 vs 1.42 s, p90 1.59 vs 1.44 s).
