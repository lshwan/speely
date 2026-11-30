---
title: "iOS suite: non-auth cases start signed in through a harness-injected real session"
author: Shlee472
date: 2026-11-30
branch: lshwan/ios-auth-idle-skip
cost: { minutes: 14, tokens: 296023 }
id: l-b92a0223
scope: repo
status: active
src: agent
touches:
  - scripts/device/ios/seeded-session.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
---

## Decided
- To cut idle-stall exposure (stalls start on the auth form's keyboard), suite cases whose subject is not sign-up, sign-in, session restore, password change or deletion start signed in. The harness signs a synthetic account up (or in, for fixture-made accounts) through the real public API on the case's temporary server. The suite's API switchboard then adds that session cookie to the app's requests and appends the server's own Set-Cookie line to responses, until the app sends the cookie back from its own store. After that it passes through. The app then restores the session via /api/me, like a returning user.
- No app or server change, so beta and release builds are untouched and the build evidence needs nothing. The staging acceptance run reuses the same Swift tests without the env var and keeps the form.
- Expectation from 25 past runs: stall starts per run drop from about 3.7 to about 1.6. The 5 real-form cases (~1.0/run, each a retry) and select menus or other fields (~0.6/run) remain. So "≤1 stall start over 3 runs" holds only about 5% of the time if nothing else changes.

In the code:
- scripts/device/ios/seeded-session.ts (plans, real-API sign-in, cookie helpers, syntheticAccountPassword), api-switchboard.ts routeTo(upstream, seed) / seedDelivery(), ios-suite-cases.ts `seededSession` per case, ios-suite.ts (fails the case if the seed is never delivered; report.json `seededSession`).
- Swift: SPEELY_SUITE_SESSION=seeded → startSignedUp/startSignedIn wait for "설정 열기" inside the activity "Seeded session: …". idle-stall-starts.ts marks that launch and later relaunches `seededSession`; summary idleStalls.seededLaunches.

## Tried and ruled out
- Writing cookies into the simulator's WKWebView store (Cookies.binarycookies): brittle, and untestable without a simulator.
- Account deep links (#verify/#recover): they need an https origin and do not sign in.
- A suite-only app hook to receive a session: unnecessary, because the switchboard already sits in front of every app request.

## Watch out
- New-account names must match what each verifier looks users up by (`WHERE name=?`); a tooling test checks this.
- Fixture accounts must keep syntheticAccountPassword, or the seeded login gets a 401 and the six conflict cases fail in setup.
- Injection skips CORS preflights and stops at the first request that carries the seed. A stuck cookie store therefore shows up as an undelivered seed, never as a silent pass.
