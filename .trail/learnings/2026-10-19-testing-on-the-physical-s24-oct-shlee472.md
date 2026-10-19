---
title: Testing on the physical S24 (Oct 2026)
author: Shlee472
date: 2026-10-19
branch: main
cost: { minutes: 15, tokens: 178786 }
touches:
  - README.md
  - docs/features/android-capture-ownership.md
  - docs/features/android-capture-retries.md
  - docs/features/android-notification-access.md
  - docs/features/android-permissions.md
  - docs/features/backup-recovery.md
  - docs/features/community-patterns.md
  - docs/features/design-drafts.md
  - docs/features/device-erasure.md
  - docs/features/group-categories.md
---

## Decided
- The S24 beta talks to a server on port 4183 over `adb reverse tcp:4183 tcp:4183`. Its ledger is `.cache/physical-beta.sqlite`, not `.data/local-beta.sqlite`.
- Start that server with `server/index.ts` directly, with `SPEELY_ORIGINS=http://127.0.0.1:4183,https://localhost`. `scripts/operations/local-beta.ts` overwrites SPEELY_ORIGINS with the PC origin only, so the app's sign-up is refused with "허용되지 않은 요청 출처입니다." (403).
- Build with `SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN=http://127.0.0.1:4183 npx tsx scripts/build/native-debug.ts`, then `android/gradlew -p android :app:assembleDebug` with JAVA_HOME set to the Android Studio JBR. Check the result with `scripts/build/verify-android-beta-artifact.py`. The debug signing certificate matches the installed app, so `adb install -r` keeps the app's data.
- For hands-off tests, sign in with a synthetic test account; never use the user's own account. Import drafts are encrypted per owner in IndexedDB, and the native capture store only clears when the capture owner changes (it was empty).
- To drive the app, forward `localabstract:webview_devtools_remote_<pid>` to tcp:9227 and use Playwright `connectOverCDP`. The pid changes on every app restart, so forward again.

## Tried and ruled out
- Playwright `click()` in the S24 WebView: hit-testing lands on a parent element. Use `dispatchEvent('click')`, or `press('Enter')` for forms.
- `page.screenshot()` over CDP times out. Use `adb exec-out screencap -p`.
- tsx-compiled `page.evaluate` callbacks that contain named functions fail with `__name is not defined`. Pass the code as a string instead.

## Watch out
- Sessions last 7 days, so after a long gap the app opens on sign-up. That is expiry, not a regression.
- The first start of the new code runs migration v1 against the real ledger (user_version 0 → 1). Rehearse it on a `.backup` copy first.
- Logging in prunes expired sessions, and Jev prunes past-day `category_usage` rows. Expect those two tables to differ from a backup.
