---
title: The signed-out form opens on 로그인 and switches modes through always-visible 로그인/가입 tabs
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u2
cost: { minutes: 31, tokens: 320377 }
id: l-d7c8e0f3
scope: repo
status: active
src: agent
touches:
  - domain/auth-fields.ts
  - app/account/Auth.tsx
  - app/account/AuthModeSwitch.tsx
  - app/styles/auth.css
  - tests/e2e/auth-layout.spec.ts
  - tests/e2e/helpers/registration.ts
  - tests/device/helpers/account-screens.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - android/app/src/main/res/drawable-port-xxhdpi/splash.png
---

## Decided
User decision Q6 (2026-12-07): a first visitor lands on 로그인, not 가입; the `?login=1` query param is gone. The mode switch is a two-tab ARIA tablist that shows in both modes, replacing the "처음인가요? 계정 만들기" / "이미 계정이 있나요? 로그인" text buttons. Field checks are Korean and inline (`noValidate`), from one pure function in domain; the server builds its email and password limits from the same constants.

## Tried and ruled out
Nothing was undone in substance: the "undo" in this session was only folding a WIP commit back and reverting Prettier's re-padding of an unrelated Markdown table.

## Watch out
- Every e2e sign-up now calls `showSignUp(page)` before filling 이름; a test that fills 이름 straight after `goto('/')` fails on a missing field.
- "Signed out" is now the 로그인 heading "다시 만나 반가워요" (or the 가입 tab's presence), not the 내 가계부 만들기 button.
- The tab named 로그인 and the submit button named 로그인 share a name: scope the submit to `.auth-form form` (Playwright) or take the last 로그인 button (XCUITest). The tab is role=tab, so `getByRole('button')` never matches it.
- Pressing a tab whose mode is already selected is a no-op, so the device helper's switch press after a remount no longer times out; the remount fixture now counts one press there.
- Tabs need an explicit 44px min-height: a class rule overrides touch.css's element floor.

In the code: app/account/{Auth,AuthLayout,AuthModeSwitch,AuthField}.tsx, domain/auth-fields.ts, tests/e2e/helpers/registration.ts `showSignUp`, tests/device/helpers/account-screens.ts `authModeSwitch`, ios/App/SpeelyUITests/SpeelyUITests.swift `authModeTab`.
