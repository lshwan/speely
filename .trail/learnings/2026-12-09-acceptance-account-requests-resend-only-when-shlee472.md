---
title: "Acceptance account requests resend only when the connection dropped, never after an HTTP answer"
author: Shlee472
date: 2026-12-09
branch: lshwan/cleanup-retry
cost: { minutes: 5, tokens: 104728 }
id: l-3ce464c0
scope: repo
status: active
src: agent
touches:
  - tests/acceptance/helpers/dropped-connections.ts
  - tests/acceptance/helpers/synthetic-accounts.ts
  - tests/tooling/acceptance-account-cleanup.test.ts
---

## Decided
A staging acceptance step failed because one cleanup sign-in lost its connection before TLS finished. Every acceptance account request (cleanup sign-in and deletion, API sign-up and sign-in, the iOS sign-in status check) now resends up to 3 times, 1s then 2s apart, but only when no HTTP answer came back. Any status, refusals included, is returned unchanged, so cleanup still fails loudly while an account survives. Each resend prints a console.warn line.

## Tried and ruled out
Playwright's own `maxRetries` request option: it retries only ECONNRESET, not "Client network socket disconnected before secure TLS connection was established", which is the error that actually failed the run.

## Watch out
A reset or hang-up can come after the server got the request. The resend then gets 409 (register) or 401 (delete: sessions revoked), which fails the case. That is deliberate: a false failure is acceptable, a false success is not. The pauses do not extend the Playwright test timeout the way the 429 wait does.

In the code: tests/acceptance/helpers/dropped-connections.ts (survivingDroppedConnections), called from respectingRateLimit in synthetic-accounts.ts; test in tests/tooling/acceptance-account-cleanup.test.ts.
