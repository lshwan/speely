---
title: "The calendar-date check follows a name bound to the clock, and leaves Seoul time-of-day formatters alone"
author: Shlee472
date: 2026-12-05
branch: lshwan/checks-followup
cost: { minutes: 41, tokens: 148567 }
id: l-94c91796
scope: repo
status: active
src: agent
touches:
  - scripts/review/architecture-rules.ts
  - tests/tooling/architecture-rules.test.ts
  - scripts/review/check-architecture.ts
---

## Decided
The clock-calendar-date rule was widened rather than documented: a const/let/var bound straight to a clock read is flagged at the binding when the same name is later cut into a day. The lookahead stops at a rebinding of that name. Aliases through parameters or properties stay judgment only (stated in the coding-style table).
A Seoul Intl formatter whose options literal names hour, minute, second or timeStyle is not flagged: it shows a stored instant's Seoul time, not a day.
The enforcement table cites the names the tools print, checked by running oxlint on probe files: hooks rules print as react-hooks(rules-of-hooks) / react-hooks(exhaustive-deps) although .oxlintrc.json configures them as react/…; architecture rules print architecture(<name>).

## Tried and ruled out
Including `now` in the binding branch: `const now = new Date()` then `now.getUTCFullYear()` was reported twice (binding and use), raising model-downloads.ts above its baseline. `now` is excluded there since the use is already flagged.
An unbounded lookahead to end of file: flagged a binding when a later function reused the name for a parsed date.

## Watch out
Production iOS code reads no clock; don't name a Swift clock API as the house pattern in rule messages.

In the code: scripts/review/architecture-rules.ts (clockRead, calendarCut, clock-calendar-date patterns), tests/tooling/architecture-rules.test.ts, .claude/rules/coding-style.md (What enforces each rule).
