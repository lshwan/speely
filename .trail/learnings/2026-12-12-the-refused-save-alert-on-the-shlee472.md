---
title: "The refused-save alert on the read-draft review sits on one row, its action beside the message"
author: Shlee472
date: 2026-12-12
branch: lshwan/review-alert-room
cost: { minutes: 1, tokens: 1255 }
id: l-4d225c5d
scope: repo
status: active
src: agent
touches:
  - app/styles/import.css
  - tests/e2e/import-review-layout.spec.ts
---

## Decided
- After a refused save, the save-problem alert is one row at every width: icon, message, then 첫 내역으로 이동. Copy and text size are unchanged. On a 390x844 sheet it went from 126px to 52px, and the draft list's share went from 0.48 to 0.56. The old wrapping flex row put the icon, the message and the button on three lines.
- We took the smallest change, CSS only. Moving the 원문과 확인 내역 보관 row into the draft list's scroller would give more room. It was left out because the iOS UI tests, the device specs and the acceptance scenarios look that button up where it sits now.

## Tried and ruled out
- Reducing the alert's font from text-md to text-sm: it gained nothing measurable once the alert was a grid, so the size stayed.

## Watch out
- The landscape rules cover only the paste input, not the review steps. A landscape review fix needs its own rules and its own check on the list's height.

In the code: app/styles/import.css (.save-problems grid), tests/e2e/import-review-layout.spec.ts (refusedSaveListShare = 0.54; base measured 0.525, after 0.564).
