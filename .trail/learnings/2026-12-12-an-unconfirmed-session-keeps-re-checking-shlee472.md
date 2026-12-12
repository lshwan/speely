---
title: "An unconfirmed session keeps re-checking on its own in the background, not only on the browser's online event"
author: Shlee472
date: 2026-12-12
branch: lshwan/reconnect-retry
cost: { minutes: 25, tokens: 226846 }
id: l-8636c8f0
scope: repo
status: active
src: agent
touches:
  - app/account/useAccountSession.ts
  - scripts/review/lint-baseline.json
  - tests/e2e/helpers/app-visibility.ts
  - tests/e2e/helpers/remembered-session.ts
  - tests/e2e/live-refresh.spec.ts
  - tests/e2e/startup-reconnect.spec.ts
  - tests/e2e/offline-cold-start.spec.ts
  - app/account/session-recheck.ts
---

## Decided
While the session cannot be confirmed (connection-error screen, offline start with held records), a failed /api/me check schedules the next one while navigator.onLine is not false: 1, 2, 4, 8, 15, 30, 30, 30 s, then it stops (at most 8 per wait). A window 'online' event, a return to the foreground, or a tap restarts it. Staging blind session 2026-12-12 (findings 5, 6) showed one retry per 'online' event left held records unsent: the one attempt failed, or the network was back before the listener attached, and nothing tried again.
Automatic checks run without the 'checking' state, so the connection-error screen and its retry button stay; only a tap shows the loading splash.

## Tried and ruled out
Running automatic checks through retry() ('checking'): it swaps the plain connection-error screen for the loading splash on every attempt (up to 15 s each when requests hang). The offline-start screen hid this because it shows for any check that is not 'answered'.
Keeping the attempt count in a ref across the effect's re-runs: the effect re-ran per failure and the count leaked across waits; one effect per wait holding its own count is simpler.

## Watch out
On Capacitor, watchAppVisibility first reports hidden and then visible; a foreground restart counts only after the app was seen visible, or every wait starts with an extra check.
E2E for this installs page.clock, pauses it a moment ahead (pauseAt in the page's past throws), and steps by the shortest wait: a jump past the 15 s GET timeout aborts the check it just started. Add a new route before unrouting the catch-all, or a check slips through the gap.
Counting /api/me requests in specs now includes background checks that fail while offline; count responses (checks that reached the server) instead.

In the code: app/account/useAccountSession.ts (recheckSession, the waitsForConnection effect), app/account/session-recheck.ts, tests/e2e/startup-reconnect.spec.ts, tests/e2e/offline-cold-start.spec.ts
