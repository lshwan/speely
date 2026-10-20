---
title: Driving the S24 in the device E2E suite
author: Shlee472
date: 2026-10-20
branch: lshwan/device-full-e2e
cost: { minutes: 72, tokens: 675085 }
touches:
  - playwright.device.config.ts
  - tests/device/android-statements.spec.ts
  - tests/device/helpers/app.ts
  - tests/device/helpers/device-settings.ts
  - tests/device/helpers/global-setup.ts
  - tests/device/helpers/phone-session.ts
  - tests/e2e/helpers/e2e-servers.ts
  - tests/tooling/physical-device.test.ts
  - tests/device/account-deletion.spec.ts
  - tests/device/accounts.spec.ts
---

## Decided
- Phone API calls go through CapacitorHttp (native), so `page.route` cannot intercept or block them. Isolation is done at the server level instead: the real-statements spec runs on its own keyless server (8793) so its merchants can never reach Jev.
- To take the phone offline while the web device stays online, the offline spec points adb reverse 4183 at a TCP relay (8794 → 8791) and cuts the relay. Re-pointing adb reverse alone leaves the app's keep-alive connections working.
- relaunchApp presses HOME and waits 1s before `am force-stop`. A force-stop in the foreground right after sign-in occasionally lost the WebView session cookie, while the server session stayed live.
- The Jev key reaches the suite server only through the inherited process env (TYPESAFE_API_KEY), never through webServer.env, because the JSON report records the config.
- Mail is captured by a `node --import` preload that replaces fetch for the Resend URL only. Mail links are opened on the web device, because the Android app has no app-link handler.
- Ports 8791-8794 are reserved in tests/e2e/helpers/e2e-servers.ts for the device suite.

## Tried and ruled out
- `page.route` to block Jev calls from the phone: it does not see native requests.
- `adb reverse` to a dead port to simulate offline: saves still succeeded over existing connections.

## Watch out
- Locators are bound to a Page. After phone.relaunch(), re-create them; don't reuse a stored locator.
- The review tab's accessible name includes its count badge ("분류 확인 3"). Match it with a regex.
- On the phone, the diary inspector is a bottom sheet covering lower widgets. Close it with '요소 편집 닫기' before pressing toolbar items.
- The editor stays open after a design save.
- Sign-in on another server (backup restore) replaces the phone's cookie, so it must sign in again back on the suite server.
- Long CSV files split into parts only past 12,000 characters, not by row count alone.
- Register/login are rate-limited at 10/min per IP, and the phone and the Mac share 127.0.0.1.
