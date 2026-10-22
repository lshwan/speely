---
title: Testing Android auto-read capture on the physical S24
author: Shlee472
date: 2026-10-22
branch: lshwan/device-capture
cost: { minutes: 33, tokens: 606788 }
touches:
  - docs/features/android-notification-access.md
  - tests/device/capture.spec.ts
  - tests/device/helpers/capture-device.ts
  - scripts/device/android/physical-device.ts
  - tests/device/helpers/app.ts
  - tests/device/helpers/capture-screens.ts
  - tests/device/helpers/test-ledger.ts
  - tests/tooling/capture-device.test.ts
---

## Decided
- Synthetic card notifications come from `adb shell cmd notification post -t TITLE TAG TEXT`. NotificationManagerService posts them as `com.android.shell` and the app's real listener receives them. Nothing is installed on the phone and nothing test-only goes into any APK.
- Shell is not a launcher app, so the settings picker cannot select it. The spec selects it through the app's own `FinancialCapture.configure` bridge, called with `page.evaluate`.
- Re-delivery is forced by toggling `cmd notification disallow_listener` / `allow_listener`. Reconnecting runs `recoverActiveNotifications`.
- The consent-version gate is reached by stopping the app, then running `run-as ... sed -i` on `autoReadDisclosure` in `shared_prefs/speely_capture_config.xml`.
- The fixture backs up both `speely_capture_config.xml` and `speely_private_capture.xml` to `*.device-suite.bak`. It restores them with the app stopped, because the running app writes its cached preferences back. It refuses to start if a `.bak` is left over.

## Tried and ruled out
- SMS injection on a non-rooted phone. `SMS_RECEIVED` is a protected broadcast and the receiver requires `BROADCAST_SMS`, so the shell's `am broadcast` gets a Permission Denial. On the device the spec covers permission and UI state and asserts that denial. `onReceive` and PDU parsing are untested anywhere; `SmsSelectionTest` only covers what sits below the receiver.

## Watch out
- The encrypted capture queue is not tagged per owner. Leftover records from the test become the user's records unless the store file is restored.
- Never print `dumpsys notification`: it lists the user's real notifications. Assert on it as a boolean.
- Synthetic notifications stay in the notification shade and also reach the user's other listeners, such as a watch.
