---
title: Device test server records and the capture issuer failure
author: Shlee472
date: 2026-10-22
branch: lshwan/device-logs
cost: { minutes: 23, tokens: 258724 }
touches:
  - playwright.device.config.ts
  - scripts/device/android/physical-device.ts
  - scripts/device/device-test-logs.ts
  - scripts/device/run-log-records.ts
  - tests/device/android-statements.spec.ts
  - tests/device/backup.spec.ts
  - tests/device/capture.spec.ts
  - tests/device/helpers/adb.ts
  - tests/device/helpers/device-settings.ts
  - tests/device/helpers/import-screens.ts
---

## Decided
- The device suite's servers log at debug (SPEELY_LOG_LEVEL) into per-run files beside the ledger: device-<id>-server.jsonl (webServer command redirects stdout with >>) and device-<id>-isolated.jsonl (startTestServer appends via an fd). Teardown erases them with the ledger, so each test copies its own records to test-results (server-records.jsonl, attached by path, never inlined in reports/).
- Per-test matching lives in scripts/device/run-log-records.ts: on the dedicated suite server, everything in the test's window plus later records of the same trace. On a shared/production server, only records seeded by the web device's x-trace-id values or LB requests whose user agent names the phone model, then linked through trace ids and account/ledger ids. scripts/device/device-test-logs.ts replays the matching from reports/device-results.json against `gcloud logging read`.
- The capture.spec failures on the Fold were the test's fault. The synthetic notification named "시험카드", which is not in knownIssuers (domain/extraction/jev-extraction.ts), so the draft had no issuer. transactionInputSchema requires one, so submitPreview threw a ZodError client-side and showed the error at the dialog top, off screen. The server records showed Jev's extraction/read and no save request. Fix: name 삼성카드 and assert the drafted issuer.

## Tried and ruled out
- Reading the failure screenshot from eachDeviceTest for capture tests: the spec's phoneCaptureState teardown relaunches the app first, so the screenshot showed the ledger. The fixture now attaches the screen before its own teardown.

## Watch out
- A zod `.loose()` object with `key: z.undefined()` rejects lines that lack the key; use `z.never().optional()`.
- On a folding phone, `screencap -p` without `-d` prints "Multiple displays were found" instead of a PNG; pick the ON display from `dumpsys display` (uniqueId local:<id>).
- Every local server start logs a WARNING log.rejected: @fastify/static says the .models root does not exist in a worktree without models. Production only shows the INFO "Server listening" one.
- The device suite needs SPEELY_DEVICE_STATEMENTS pointing at the main checkout's .orca/drops when run from a worktree.
