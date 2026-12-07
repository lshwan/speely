---
title: "An expiry test must mock the clock from the stamped expiry, not from a time read before the record is made"
author: Shlee472
date: 2026-12-07
branch: lshwan/invite-expiry
cost: { minutes: 9, tokens: 75743 }
id: l-d872c317
scope: repo
status: active
src: agent
touches:
  - tests/server/api.test.ts
  - server/groups/service.ts
  - tests/server/store.test.ts
---

## Decided
The expired-invite step in the join-refusal API test flaked only on Postgres (got 200, not the refusal). The test read `now` before creating the invite, then mocked the clock to `now + 24h + 1`; the invite stamps its own expiry from a later clock read. A probe measured that gap: 0–1 ms on SQLite (always passes), 2–8 ms on Postgres (fails whenever it is 2 ms or more). The product is fine: refusal compares JS numbers, and the 24-hour boundary test in the store tests passes on both dialects with a fully mocked clock. The fix mocks the clock to the invite's own `expiresAt`, the first instant it counts as expired.

## Tried and ruled out
Suspecting a dialect difference in expiry (timezone, BIGINT returned as string, SQL comparison): the stored value is coerced to a number and compared in JS, never in SQL.

## Watch out
Any test that sets the clock relative to a `Date.now()` it read itself, around a call that reads the clock again, races by the call's duration — Postgres calls take milliseconds where SQLite takes none. Derive the mocked time from the value the code stamped, or mock the clock before the call.

In the code: tests/server/api.test.ts ("refuses a join with the true reason…"), server/groups/service.ts `createInvite` / `inviteRefusalReason`, tests/server/store.test.ts "enforces invitation expiry at the 24-hour boundary". Reproduce with `SPEELY_TEST_DATABASE=postgres npx vitest run tests/server/api.test.ts -t "refuses a join with the true reason"`.
