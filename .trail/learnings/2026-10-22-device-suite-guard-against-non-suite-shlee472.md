---
title: Device suite guard against non-suite installed builds
author: Shlee472
date: 2026-10-22
branch: lshwan/device-guard
cost: { minutes: 7, tokens: 107835 }
touches:
  - tests/device/helpers/device-settings.ts
  - tests/device/helpers/global-setup.ts
  - tests/tooling/physical-device.test.ts
  - scripts/device/android/installed-app-origin.ts
---

## Decided
- The device suite's isolation is `adb reverse tcp:4183 → suite server`, which only works when the installed app has `http://127.0.0.1:<appApiPort>` built in. Global setup now pulls the installed base.apk (`pm path` → `adb pull`) and checks the origin before any test or adb reverse (scripts/device/android/installed-app-origin.ts).
- The origin is read from the APK's own files: `assets/capacitor.config.json` → `plugins.NativeModelFiles.apiOrigin` (native-debug.ts and native-release.ts write it from the same origin as VITE_API_ORIGIN), plus the inlined origin literal in `assets/public/*.js` (Vite emits it backtick-quoted, e.g. let n=`https://speely.app`).
- Reading the APK beats observing a request on the temp server: that needs the app launched, and a production build would already have reached production.

## Tried and ruled out
- A debuggable/flavor check: the build that hit production was a *debug* APK baked with https://speely.app, so `run-as` worked and assertCaptureIdle passed.

## Watch out
- The guard uses the host's `unzip` (`unzip -p apk 'assets/public/*.js'`; unzip's `*` matches across `/`).
- Installing the suite build over a differently signed one fails with INSTALL_FAILED_UPDATE_INCOMPATIBLE; uninstalling erases on-device data.
- The emulator eval-android-* harnesses build and install their own APK; verify-physical-jev.ts sends explicit URLs, so neither goes through this guard.
