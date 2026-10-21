---
title: Building the S24 beta APK
author: Shlee472
date: 2026-10-21
branch: dev
cost: { minutes: 654, tokens: 1564676 }
touches:
  - tests/server/jev-category.test.ts
  - experiments/server-model/eval-jev-category.ts
  - scripts/review/lint-baseline.json
  - tests/e2e/account-deletion.spec.ts
  - tests/e2e/amount-evidence.spec.ts
  - tests/e2e/core.spec.ts
  - tests/e2e/csv-model.spec.ts
  - tests/e2e/deletion-restart.spec.ts
  - tests/e2e/design-conflict.spec.ts
  - tests/e2e/design-draft.spec.ts
---

## Decided
Build the S24 USB-beta APK with `SPEELY_NATIVE_PLATFORM=android SPEELY_API_ORIGIN=http://127.0.0.1:4183 npx tsx scripts/build/native-debug.ts`, then `android/gradlew -p android :app:assembleDebug` (JAVA_HOME = Android Studio's jbr). native-debug.ts prepares the native libraries, builds the web assets with `VITE_API_ORIGIN` set, and runs `cap sync`.

## Tried and ruled out
`npm run build && npx cap sync android && gradlew assembleDebug`: that APK has no API origin, so every device spec stalls on "서버에 연결하지 못해 로그인 상태를 확인할 수 없어요." (80 of 82 failed).

## Watch out
- Any change to the native build inputs (including a ruff reformat of scripts/build/*.py) makes Gradle's verifySpeelyNativePrivacy fail until prepare-native-android.py runs again. native-debug.ts runs it.
- A failed gradle step in a `&&`/`;` chain can still copy and install the stale app-debug.apk. Check the exit code before installing.
