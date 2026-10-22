---
title: Load test and proxy rate-limit probe
author: Shlee472
date: 2026-10-22
branch: lshwan/load-test
cost: { minutes: 15, tokens: 217652 }
touches:
  - docs/validation/load-test.md
  - scripts/operations/load-test/load-client.ts
  - scripts/operations/load-test/load-metrics.ts
  - scripts/operations/load-test/load-test.ts
  - scripts/operations/load-test/load-traffic.ts
  - scripts/operations/load-test/rate-limit-probe.ts
  - scripts/operations/load-test/run-parameters.ts
  - scripts/operations/load-test/stoppable-delay.ts
  - scripts/operations/load-test/temporary-server.ts
  - tests/server/api.test.ts
  - tests/tooling/load-test.test.ts
---

## Decided
- Load test lives in scripts/operations/load-test/ (entry load-test.ts + libraries), Node fetch only, no k6/autocannon: sessions need cookie + CSRF + ledger id, and the scenario reuses domain/contracts zod schemas.
- Default target is a spawned `server/index.ts` on an OS-assigned loopback port with a fresh .cache DB and a from-scratch env (no TYPESAFE_API_KEY/mail keys leak in), SPEELY_TRUST_PROXY=127.0.0.1. The generator stands in for the LB and appends one 198.18.0.0/15 address per virtual user, so the 10/min register/login and 180/min address budgets do not collapse onto one IP.
- Remote targets need --confirm-remote <host> and are capped (8 users, 3 stages, 120 s); --uncapped only for RFC 1918 targets (generator VM beside a temporary VM).
- The rate-limit probe hits /api/auth/recovery/request (3/min per address) with an empty body: refused before any mail, so it is safe on production.
- tests/server/api.test.ts reads google_front_end_ranges from infra/locals.tf so the trust list under test cannot drift from infra.
## Tried and ruled out
- trustProxy '0.0.0.0/0' to model "trust every hop": proxy-addr rejects it; trust the spoofed ranges explicitly instead.
- Running the server in-process with createApp: it shares the event loop with the generator and skews latency.
## Watch out
- Synthetic rows need distinct amounts per ledger: possibleDuplicate is date+amount+kind, and a match turns the save into a 409 duplicate review.
- First measured break (M1, 200 users): concurrent sign-ups, not reads — login p95 1.6 s from password hashing while ledger reads stayed p99 < 15 ms.
- Through the real LB a single generator cannot check "distinct clients get distinct buckets"; run a second short run from another network.
- One terminal Ctrl-C reaches the run several times (npx and tsx forward SIGINT) and also hits a child in the same process group: the temporary server is spawned `detached` and killed on 'exit', and a second interrupt only forces exit after 1 s. Signal handlers (SIGINT/SIGTERM/SIGHUP) are installed before the server starts, since Node emits no 'exit' on an unhandled signal.
- A single-generator probe returning `held` does not prove per-client keying (one shared bucket also returns 429); use `--probe-only` from two hosts within 60 s.
