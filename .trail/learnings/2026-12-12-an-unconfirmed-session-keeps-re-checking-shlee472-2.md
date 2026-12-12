---
title: "An unconfirmed session keeps re-checking on its own in the background, and any return to the foreground restarts it"
author: Shlee472
date: 2026-12-12
branch: lshwan/reconnect-retry
cost: { minutes: 115, tokens: 192048 }
id: l-fc34e91e
scope: repo
status: active
replaces: l-8636c8f0
src: agent
touches:
  - app/account/useAccountSession.ts
  - tests/e2e/startup-reconnect.spec.ts
  - app/account/session-recheck.ts
  - tests/e2e/offline-cold-start.spec.ts
---

## Decided
While the session cannot be confirmed (connection-error screen, offline start with held records), a failed /api/me check schedules the next one while navigator.onLine is not false: 1, 2, 4, 8, 15, 30, 30, 30 s, then it stops (at most 8 per wait). A window 'online' event, a return to the foreground, or a tap restarts it. Why: the staging blind session on 2026-12-12 (findings 5 and 6) showed that one retry per 'online' event left held records unsent. Either that one attempt failed, or the network came back before the listener attached.
Automatic checks run without the 'checking' state, so the connection-error screen and its retry button stay; only a tap shows the loading splash.
Any visible report after a hidden one restarts the schedule, however the wait began. A wait that began hidden (user switched apps during the first check) must recover on return, after its checks ran out in the background.
Specs that mean "the app was closed and started again" close the page and open a new one in the same browser context (page.clock is context-wide, so move the clock after closing; count traffic on the context). A page reload or a navigation to about:blank is not a restart once the app has timers: the old document keeps running for a moment.

## Tried and ruled out
Running automatic checks through retry() ('checking'): it swaps the plain connection-error screen for the loading splash on every attempt (up to 15 s each when requests hang).
Counting a foreground return only after the app was first seen visible (to skip the native shell's provisional hidden report): a wait that began hidden then never restarted. Telling the two apart inside the hook is not possible; it would need app-visibility.ts to hold back its provisional native report, which useLiveRefresh relies on.
Unroute then reload: the old document's 1 s session recheck got through the gap, so the spec saw two /api/me checks for one reconnect (CI run 49013978796, mobile).
Navigate to about:blank, then unroute and load: the old document, still alive during navigation, confirmed the session and rewrote the offline-start record before the restarted app read it (about 5% of mobile runs). Write markers in localStorage, which survive the unload, are what exposed it; console logs of the unloading document were lost.

## Watch out
On Capacitor, watchAppVisibility first reports hidden and then the real state, so each wait may start with one early check. That is deliberate and bounded to one check per wait. Don't "fix" it back.
E2E for this installs page.clock and pauses it a moment ahead, because pauseAt in the page's past throws. It then steps the clock by the scheduled delays: a jump past the 15 s GET timeout aborts the check it just started. Any wait on a check must step the clock, since one may be in flight when the test acts. Add a new route before unrouting the catch-all, or a check slips through the gap.
/api/me request counts in specs include background checks that fail while offline; count responses instead.

In the code: app/account/useAccountSession.ts (recheckSession, the waitsForConnection effect), app/account/session-recheck.ts, tests/e2e/startup-reconnect.spec.ts, tests/e2e/offline-cold-start.spec.ts
Moving the page clock while the old app still runs lets its next automatic check see the new time. For expired ids that settles the record (by design) before the restart can, so close first, then move the clock.
No real-device path was found where an old document outlives a restart: one Android WebView per process, iOS kills its content process, and only the one-time native shell move reloads the page.

In the code: tests/e2e/offline-cold-start.spec.ts (closeApp, reconnect, countApiTraffic)
