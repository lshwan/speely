---
title: "Synthetic card notifications must be cleared after each capture test, and a remote-deletion test waits for the erasure after the form shows"
author: Shlee472
date: 2026-12-05
branch: lshwan/device-cleanup
cost: { minutes: 12, tokens: 222228 }
id: l-859181d3
scope: repo
status: active
src: agent
touches:
  - tests/tooling/capture-device.test.ts
  - tests/acceptance/web/account-deletion.spec.ts
  - tests/device/account-deletion.spec.ts
  - tests/acceptance/helpers/phone-global-setup.ts
  - tests/acceptance/phone/capture.spec.ts
  - tests/device/capture.spec.ts
  - tests/device/helpers/capture-device.ts
  - tests/device/helpers/global-setup.ts
---

## Decided
- Android caps a package's active notifications at 50 and silently drops new posts past it. The capture specs post as com.android.shell and nothing removed them, so after enough runs every post vanished and capture cases failed at the post check. Each capture case now force-stops com.android.shell in an auto fixture's teardown (Android cancels a force-stopped package's notifications) and waits until none remain; both phone suites' global setups refuse to start above 40.
- Counting uses `cmd notification list` filtered with grep on the phone; only the number reaches the host. The script exits non-zero when listing fails, so an unsupported command never reads as zero.
- A remote deletion can reach the open app first as a refused request (the 30 s live ledger refresh) instead of through the 30 s deletion check. The app then shows the sign-in form and only afterwards the signed-out check erases. The device-erasure rules allow this order (a 401 alone never erases), so device and acceptance tests poll storage after the form shows instead of reading it once.

## Tried and ruled out
- `pm clear com.android.shell` as the routine cleanup: it works but deletes the shell app's data (saved bug reports) on the user's own phone. It stays only as the manual fallback the teardown error names.
- `cmd notification` has no cancel; `service call notification` transaction codes vary by build.

## Watch out
- Unverified on the S24 when written: that `am force-stop com.android.shell` cancels the notifications and that `cmd notification list` exists there. If either fails, the teardown or the global setup fails loudly with a command to run.
- The phone's own requests were missing from the failed deletion case's server-records extract (only the web browser's), so the records alone could not show which 401 came first.

In the code: tests/device/helpers/capture-device.ts (assertShellNotificationRoom, clearShellNotifications), the syntheticNotifications fixtures in tests/device/capture.spec.ts and tests/acceptance/phone/capture.spec.ts, tests/device/account-deletion.spec.ts, tests/acceptance/web/account-deletion.spec.ts (W21).
