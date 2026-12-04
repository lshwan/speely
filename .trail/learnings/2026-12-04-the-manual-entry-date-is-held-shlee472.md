---
title: "The manual entry date is held per dialog session, and only a remount of the form could move it at midnight"
author: Shlee472
date: 2026-12-04
branch: lshwan/manual-date-freeze
cost: { minutes: 17, tokens: 157863 }
id: l-ce5373fb
scope: repo
status: active
src: agent
touches:
  - tests/e2e/manual-entry-date.spec.ts
  - app/import/ImportDialog.tsx
---

## Decided
The 직접 기록 form's untouched 날짜 used to default to the Seoul day read on every render. Now the date is fixed the first time 직접 기록 opens in an import dialog and holds across tab switches until the entry is saved (the dialog unmounts on save, so the next entry starts fresh). Closing an untouched form resets it to the dialog's fresh state (paste tab, no held date), so a form left untouched for days does not reopen on a stale day. A typed form keeps its values and date as before.

## Tried and ruled out
- Re-render as the midnight trigger: in Chromium and WebKit an untouched date input does NOT follow a changed defaultValue on re-render, because React sets .value at mount and that marks the field dirty. Only a remount re-reads defaultValue, and in practice that is a tab switch (붙여넣기 · 파일 → 직접 기록). So a test must remount the form to reproduce the bug. The earlier refund-link learning's "React resets defaultValue on re-render" claim does not hold in either engine.
- Close/reopen as the trigger: the dialog stays mounted while retained, so close/reopen does not remount the form.
- Keeping the 직접 기록 tab when an untouched form is closed: the reopened form would need a date without reading the clock in render (react purity lint), without setState in an effect, and without a new App prop at three open sites.
- A Vitest test: the repo has no DOM renderer (no jsdom or testing-library). The test is a Playwright spec that uses page.clock.setFixedTime.

## Watch out
Any form change, including select changes, fills manualValues, and from then on the date is held by that value, not by the start date.

In the code: app/import/ImportDialog.tsx `manualStartDate`, `openManualEntry`, `closeDialog`; tests/e2e/manual-entry-date.spec.ts.
