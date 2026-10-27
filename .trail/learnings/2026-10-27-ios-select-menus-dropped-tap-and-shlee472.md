---
title: "iOS select menus: dropped tap and stall budget"
author: Shlee472
date: 2026-10-27
branch: lshwan/ios-menu-option-flake
cost: { minutes: 8, tokens: 156328 }
touches:
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - docs/process/environments.md
---

## Decided
- 6e91e28 table-batch ("1열 · 가맹점" never appeared) was a dropped select tap, not a slow menu: the tap hit the control's center (Synthesized Event 196.5, 594.5), no menu cells in the AX tree right after it or 20 s later, recording frames identical for 1.6 s after it, ~210 ms after the 30 s live refresh's GETs. In passing runs the post-tap "Native selection accessibility" snapshot already holds the open menu (CollectionView > Cell > Button, the current choice marked Selected).
- selectChoice retries (3) only the dropped-tap steps: the menu never showed the option (re-tap the control), or the menu stayed open after the option tap (re-tap the option). Once the menu has closed the tap took, so a wrong value is the app's (a refresh or reset overwriting the choice) and fails at once after a 15 s wait; retrying it would let a lost-selection defect pass. The value alone proves nothing about the tap: Jev pre-fills the column selects, and the row-batch select resets to its placeholder.
- Across 96 AX snapshots of a full run, every Button labelled with a selectChoice value is a menu Cell's child, so app.buttons[value] existing means the menu is open.
- The picker-wheel branch was dead (runtime pinned to iOS 18.3) and cost 3 s per selection; removed.
- 6e91e28 categories 15-min overrun was the environment stall (idle wait abandoned every 60 s from the first registration keyboard focus), like all 10 recorded stalls (each starts at a TextField/SecureTextField tap, t < 85 s). The per-run cap of 2 retried cases stays: docs/process/environments.md set it knowing 1-5 stalls per run ("a release that stalls that often is investigated"); 0-3 per run since then is inside that.

## Tried and ruled out
- Using the menu's CollectionView as an "open but empty" signal: the document picker has one too ('File View'); the menu's has no identifier.

## Watch out
- A selection whose control already shows the target value passes a value-only check even when the menu never opened; confirm the menu closed as well.
