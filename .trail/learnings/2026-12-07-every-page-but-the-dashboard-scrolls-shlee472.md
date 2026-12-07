---
title: "Every page but the dashboard scrolls inside its body, and the import action lives only on the pages a record changes"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u4
cost: { minutes: 48, tokens: 300590 }
id: l-8f8007e9
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - tests/e2e/app-shell.spec.ts
  - DESIGN.md
  - app/ledger/LedgerChip.tsx
  - app/offline/useOnlineStatus.ts
  - app/styles/base.css
  - app/styles/dashboard.css
  - app/styles/shell.css
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - tests/device/helpers/ledger-screens.ts
---

## Decided
- Design unit 4 (user decisions Q1, Q4, 2026-12-07): the app shell frames every page except the dashboard to the visible height (`--visible-height`, set for every framed page) and only `.page-body` scrolls; the dashboard alone scrolls the window. Later units put their month lists (sticky day headers) inside `.page-body` or a child scroller.
- Page headings are the title plus actions; no Latin eyebrow, no subtitle. "소비 가져오기" renders only on 나의 다이어리, 소비 내역 and 분류 확인; on phones the same button is a fixed round button above the tab bar (its text visually hidden, so its accessible name and every test locator stay "소비 가져오기").
- The ledger is named by its own server name (default "나의 가계부"), with a member count when `members.length > 1`; "나의" is kept for per-account things (나의 다이어리, 나의 분류 규칙). The fixed "우리만의 가계부" pill is gone.

## Tried and ruled out
- An always-mounted `role="status"` wrapper for the offline chip (so screen readers announce it): every unscoped `page.getByRole('status')` in e2e, device and eval scripts then matches two elements and fails strict mode. The wrapper is `aria-live="polite"` with no role.
- Keying `.page-body` by ledger as well as page to reset its scroll on a ledger switch: unnecessary, since `ledger.loading` derives from the scope and App renders its loading screen in the same render, unmounting the shell.

## Watch out
- Any test or harness flow that opens the import from 함께 쓰기, 소비 이야기 or 설정 must go to 나의 다이어리 first. The device `openImport` helper does this itself; iOS `testSharedCategories` and two core.spec cases do it explicitly.
- `window.scrollTo`/`scrollBy` only move the dashboard now; on framed pages scroll `.page-body`.

In the code: app/App.tsx (renderPageHeading, importPages, PageView.heading, .page-body), app/styles/shell.css (page frame, .import-action), app/ledger/LedgerChip.tsx, app/offline/useOnlineStatus.ts, tests/e2e/app-shell.spec.ts, tests/device/helpers/ledger-screens.ts (openImport).
