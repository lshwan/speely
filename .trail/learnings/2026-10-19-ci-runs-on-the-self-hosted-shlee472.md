---
title: "CI runs on the self-hosted Mac runner, isolated from the phone"
author: Shlee472
date: 2026-10-19
branch: lshwan/ci-self-hosted
cost: { minutes: 6, tokens: 143999 }
touches:
  - ".github/workflows/check.yml"
  - playwright.config.ts
  - tests/e2e/account-deletion.spec.ts
  - tests/e2e/core.spec.ts
  - tests/e2e/deletion-restart.spec.ts
  - tests/e2e/device-erasure.spec.ts
  - tests/e2e/helpers/local-only-requests.ts
  - tests/e2e/outbox-membership-recovery.spec.ts
  - tests/e2e/shared-classification.spec.ts
  - ".github/actions/self-hosted-isolation/action.yml"
---

## Decided
- Every job in `.github/workflows/check.yml` runs on `[self-hosted, speely]` (the user's Mac; Actions minutes were exhausted).
- Each job runs `./.github/actions/self-hosted-isolation` right after checkout: `adb`/`emulator`/`fastboot` shims that exit 1 are put first on PATH, ANDROID_HOME points at a per-job symlinked SDK view containing only the components the job names, whose platform-tools holds the host's package.xml/source.properties plus the failing adb shim, ANDROID_USER_HOME is per-job (not ~/.android, so no adbkey), and npm/pip/Playwright/Gradle caches live under `$RUNNER_TOOL_CACHE/speely`. Workflow env sets ANDROID_SERIAL to a nonexistent device.
- CI e2e uses SPEELY_E2E_PORT=14173 / SPEELY_E2E_API_PORT=18788 (same names as the e2e-speed branch); an `if: always()` step kills listeners on base..base+7 of both.
- No sdkmanager in CI: NDK 26.1.10909125, CMake 3.22.1, build-tools 35.0.0, platform android-36 must already be in the host SDK; the action fails with an error naming the missing component.
- Semgrep goes into a job-local venv (`SPEELY_SEMGREP_BIN`); Gradle runs with `--no-daemon -Pandroid.builder.sdkDownload=false`.

## Tried and ruled out
- actions/setup-python: on macOS it runs `sudo installer -pkg … -target /` (a system-wide install), which fails on the passwordless launchd runner. Jobs assert the host python3 is 3.12 and build job-local venvs from it.
- Pointing ADB_SERVER_SOCKET at an unused port: adb would start its own server there and still claim the USB phone.
- Changing only playwright.config.ts: specs that address the server by a literal `http://127.0.0.1:4173` URL (newContext baseURL, `${origin}/api/...`) must use `e2eOrigin()`; header-only literals keep working because the API also allows the fixed 4173 origin.

## Watch out
- AGP silently installs a missing SDK package into ANDROID_HOME: with no platform-tools in the view it downloaded a real adb 37.0.1 there, and an adb client of another version than the host server (35.0.2) restarts that server, dropping and reclaiming the S24. Keep sdkDownload=false and the platform-tools stub; a CI log line "Installing Android SDK" is a regression.
- The shims guard lookup by name only. Anything that runs the host adb by absolute path (scripts/device/android/*, tests/device/helpers) or connects straight to the host adb server on 127.0.0.1:5037 (Playwright `_android`) bypasses them. No CI job may ever run a device script or anything using `_android`.
- A composite action's `${{ env.X }}` does not see the runner's .env process variables; read them from the shell.
- A new job (e.g. a sharded browser-e2e job) needs the isolation action and the port-sweep step too.
- scripts/regression/eval-account-recovery.ts still listens on a fixed 4194.
