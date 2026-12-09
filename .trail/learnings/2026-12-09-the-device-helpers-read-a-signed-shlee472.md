---
title: "The device helpers read a signed-in start from the app's menu, not from the import button"
author: Shlee472
date: 2026-12-09
branch: lshwan/device-start
cost: { minutes: 7, tokens: 120747 }
id: l-94122b3a
scope: repo
status: active
src: agent
touches:
  - tests/device/helpers/account-screens.ts
  - app/App.tsx
---

## Decided
The device helpers (tests/device and the staging acceptance phone step) treat the signed-in shell's sidebar, `complementary` "가계부 메뉴", as "a signed-in ledger has loaded". Since design unit 4 the import button "소비 가져오기" shows only on 나의 다이어리, 소비 내역 and 분류 확인. A case's start reads whatever screen the last case left, so a phone left signed in on 함께 쓰기 or a settings sub-screen showed none of the three start signals, and `ensureSignedOut` timed out after 30 s. That was 6 of 91 failures on dev 04a85f9. The app was right: a restart lands on the dashboard.

## Tried and ruled out
Blaming the settings history entries (#190) for restoring settings after a restart. `useSettingsSection` starts at null and the page starts at 'dashboard'. The failing wait was the first `recoverStart`, which runs before any restart.

## Watch out
Any helper that waits for a "signed in" or "landed" state must use something every signed-in page renders. The sidebar renders only after the session check and the ledger load, on every layout (narrow screens restyle it as the bottom tab bar). The e2e stand-in in device-start-state.spec.ts must carry a visible "가계부 메뉴" aside with some content, because an empty aside never counts as visible.

In the code: `ledgerReady` in tests/device/helpers/account-screens.ts; `importPages` in app/App.tsx.
