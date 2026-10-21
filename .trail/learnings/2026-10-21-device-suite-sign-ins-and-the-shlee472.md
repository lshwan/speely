---
title: Device suite sign-ins and the login rate limit
author: Shlee472
date: 2026-10-21
branch: lshwan/device-signin-limit
cost: { minutes: 8, tokens: 83129 }
touches:
  - tests/device/accounts.spec.ts
  - tests/device/helpers/account-screens.ts
---

## Decided
- Every sign-in in tests/device goes through `submitAuthForm` (tests/device/helpers/account-screens.ts), which waits out the server's per-IP login limit once. It takes a `landing` locator: the ledger for normal sign-in/sign-up, the "이 이메일 인증하기" button for a `#verify=` link (`signInToVerifyEmail`), because App.tsx shows EmailVerificationPanel, not the ledger, after that sign-in.
- After the single wait, a refusal that is still rate-limited throws a named error instead of letting the next step time out.
- The production rate limit stays as is; tests wait it out rather than configure it away.

## Tried and ruled out
- Inline fill + press 로그인 in a spec: it bypasses the wait and fails on 429 depending on how many sign-ins ran before it.

## Watch out
- A spec that signs in from a screen other than the ledger must pass its own landing locator, or submitAuthForm waits 30 s for the ledger and fails.
