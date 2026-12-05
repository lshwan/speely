---
title: "Count a phone's active notifications with the notification list command, not by grepping the notification dump"
author: Shlee472
date: 2026-12-05
branch: lshwan/device-cleanup
cost: { minutes: 6, tokens: 35880 }
id: l-1f1a8ab1
scope: repo
status: active
src: agent
touches:
  - tests/device/helpers/capture-device.ts
  - tests/device/account-deletion.spec.ts
  - app/account/useDeviceErasure.ts
  - app/account/device-erasure-keys.ts
---

## Decided
- To know which notifications Android still holds (for example the shell package's synthetic card posts), read `cmd notification list`: it prints only active keys (`user|pkg|id|tag|uid`). Filter it on the phone and bring back only a count.
- Signed out, the app checks one saved deletion-check key per 30 s tick. The installed app keeps app data across suite installs, and every synthetic account a run signs up on the phone leaves a key whose server is gone, so it never completes. In the remote-deletion device cases, an auto fixture signs the phone out, then moves every saved key under another localStorage prefix the app does not read, and puts them back after the case (and at the next case's start, after a killed run).
- Sign out before setting the keys aside: a signed-in app writes a fresh key for its account at the next tick.

## Tried and ruled out
- Measuring with `dumpsys notification | grep`: the dump also lists archived (dismissed or cancelled) records, so a cancelled notification still matches. On the S24 this made `am force-stop com.android.shell` look like it did not cancel the shell's notifications. It does cancel them, and `pm clear` was not needed.
- Waiting key count x 30 s: dozens of leaked keys means minutes, past the test timeout.
- Purging keys at suite setup: the phone is the user's own beta install and the user's real key cannot be told from synthetic ones.
- Changing the app's one-key-per-tick round robin: a product choice, not a test fix.

## Watch out
- The capture post helper's "Android holds <tag>" check still greps the dump. It is safe only because each tag is a fresh UUID, and a post dropped at the 50-per-package cap is never archived.

In the code: tests/device/helpers/capture-device.ts (shellNotificationCount, clearShellNotifications; postCardNotification still uses dumpsys).
- The leak itself is open: nothing removes a synthetic account's key after its test. Reported as a separate unit.

In the code: tests/device/account-deletion.spec.ts (phoneErasureKeys fixture, setAsideErasureKeys, restoreErasureKeys); app/account/useDeviceErasure.ts and app/account/device-erasure-keys.ts (prefix `speely-device-erasure:`).
