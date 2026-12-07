---
title: "Settings is an index whose sub-screens are history entries, and the email row is checked once per settings visit"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u8
cost: { minutes: 33, tokens: 339493 }
id: l-86de6a3a
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/account/SettingsIndex.tsx
  - app/account/useEmailVerificationOffered.ts
  - tests/e2e/settings-layout.spec.ts
  - DESIGN.md
  - app/account/AccountDeletionPanel.tsx
  - app/account/SettingsBackHeading.tsx
  - app/account/useSettingsSection.ts
  - app/ledger/GroupCategoriesPanel.tsx
  - app/ledger/RulesPanel.tsx
---

## Decided
- Design unit 8 (user decision Q7, 2026-12-07): 설정 is an index of grouped rows (계정, 가계부, 개인정보) with 계정 탈퇴 last as a danger row; each row opens one sub-screen holding the existing panel unchanged (its h2 is still the panel's heading, so tests find panels by heading as before).
- A sub-screen is a history entry (pushState), so the browser's back and Android's hardware back (Capacitor's WebView goes back in history; the app registers no backButton listener) return to the index. Leaving settings any other way calls close(), which consumes that entry with history.back() so a later back is not a dead press.
- The email-verification row is hidden while the first status check runs and when the server says available:false; a failed check shows it, so its panel can still offer 인증 상태 다시 확인. The check lives in App and runs once per settings visit: a check in the index re-ran on every return from a sub-screen and the late row pushed 계정 탈퇴 under the user's finger.
## Watch out
- Every test or harness path into a settings panel taps its row first: e2e `openSettingsSection` (tests/e2e/helpers/settings.ts), device/acceptance `openSettingsSection` (tests/device/helpers/account-screens.ts), iOS taps the row label, eval-account-recovery taps 이메일 인증. Logout stays on the index; from a sub-screen go back first (설정 목록으로 돌아가기).
- The device `openSettings` now waits for the 계정 탈퇴 row, not the old 내 계정 heading.
- Rule optional fields (최대 금액, 시작/종료 시간) sit under 더 보기; tests press the summary first.
- Long category and rule lists scroll inside the panel (`.settings-list`, min-height for two rows); without the floor a banner squeezed the list to nothing on phones and its buttons became unclickable.
In the code: app/account/{SettingsIndex,SettingsBackHeading}.tsx, useSettingsSection.ts, useEmailVerificationOffered.ts, App.tsx renderSettings, app/styles/settings.css, tests/e2e/settings-layout.spec.ts.
