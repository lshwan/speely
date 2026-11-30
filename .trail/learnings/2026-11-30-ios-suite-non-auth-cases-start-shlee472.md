---
title: "iOS suite: non-auth cases start signed in through a harness-injected real session"
author: Shlee472
date: 2026-11-30
branch: lshwan/ios-auth-idle-skip
cost: { minutes: 25, tokens: 322936 }
id: l-b92a0223
scope: repo
status: active
src: agent
touches:
  - scripts/device/ios/seeded-session.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - docs/validation/ios-validation.md
  - scripts/device/ios/api-switchboard.ts
  - scripts/device/ios/idle-stall-starts.ts
  - scripts/device/ios/ios-conflict-fixture.ts
  - scripts/device/ios/ios-design-conflict-fixture.ts
  - scripts/device/ios/ios-remote-erasure-fixture.ts
  - scripts/device/ios/ios-suite-cases.ts
  - scripts/device/ios/ios-suite.ts
---

## Decided
- To cut idle-stall exposure (stalls start on the auth form's keyboard), suite cases whose subject is not sign-up, sign-in, session restore, password change or deletion start signed in. The harness signs a synthetic account up (or in, for fixture-made accounts) through the real public API on the case's temporary server. The suite's API switchboard then adds that session cookie to the app's requests and appends the server's own Set-Cookie line to responses, until the app sends the cookie back from its own store. After that it passes through. The app then restores the session via /api/me, like a returning user.
- No app or server change, so beta and release builds are untouched and the build evidence needs nothing. The staging acceptance run reuses the same Swift tests without the env var and keeps the form.
- Expectation from 25 past runs: stall starts per run drop from about 3.7 to about 1.6. The 5 real-form cases (~1.0/run, each a retry) and select menus or other fields (~0.6/run) remain. So "≤1 stall start over 3 runs" holds only about 5% of the time if nothing else changes.

In the code:
- scripts/device/ios/seeded-session.ts (plans, real-API sign-in, cookie helpers, syntheticAccountPassword), api-switchboard.ts routeTo(upstream, seed) / seedDelivery(), ios-suite-cases.ts `seededSession` per case, ios-suite.ts (fails the case if the seed is never delivered; report.json `seededSession`).
- Swift: SPEELY_SUITE_SESSION=seeded → startSignedUp/startSignedIn wait for "설정 열기" inside the activity "Seeded session: …". idle-stall-starts.ts marks that launch and later relaunches `seededSession`; summary idleStalls.seededLaunches.
- A stall fix that leaves the five real-form auth cases in place is judged only on seeded launches. Over 3 plain runs: every seeded case delivers its session and none fails an assertion, and the seeded launches have at most 3 stall starts in total. If seeding works, λ is about 1.7 and the rule passes about 91% of the time. If the stall only moved to the seeded cases' first keyboards, λ is about 8 and it passes about 4%.
- Whole-run green, which the same-commit gate needs, is still exposed to the five form cases (about 1.0 stall start per run). One plain run passes the gate about 68% of the time.

- summary.json idleStalls.seededLaunches {count, stallStarts, keyboardFocusStallStarts}; report.json seededSession.delivered. The rule and its arithmetic are in docs/validation/ios-validation.md.

## Tried and ruled out
- Writing cookies into the simulator's WKWebView store (Cookies.binarycookies): brittle, and untestable without a simulator.
- Account deep links (#verify/#recover): they need an https origin and do not sign in.
- A suite-only app hook to receive a session: unnecessary, because the switchboard already sits in front of every app request.
- "≤1 stall start across 3 runs" and "no stall retry": a correct change passes about 5% of the time, because they measure the form cases this change does not touch.
- "all 3 runs pass within budget" (~39%) and "0 stall starts on seeded launches" (~18%): select-menu and other-field stalls (~0.56/run) fall mostly in seeded cases.

## Watch out
- New-account names must match what each verifier looks users up by (`WHERE name=?`); a tooling test checks this.
- Fixture accounts must keep syntheticAccountPassword, or the seeded login gets a 401 and the six conflict cases fail in setup.
- Injection skips CORS preflights and stops at the first request that carries the seed. A stuck cookie store therefore shows up as an undelivered seed, never as a silent pass.
- `trail check --base origin/dev` flags SpeelyUITests.swift lines that mention example.test, the password field or the auth screen, on keyword overlap alone. Read each hit before treating it as a conflict.
