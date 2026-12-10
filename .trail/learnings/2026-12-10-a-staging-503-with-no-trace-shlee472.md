---
title: "A staging 503 with no trace id came from the load balancer; the staging client resends it, never a server-answered one"
author: Shlee472
date: 2026-12-10
branch: lshwan/staging-logs
cost: { minutes: 4, tokens: 24141 }
id: l-f5586aac
scope: repo
status: active
src: agent
touches:
  - infra/logging.tf
  - scripts/operations/staging/staging-api.ts
  - infra/scripts/staging/steps.sh
  - tests/tooling/staging-acceptance-step.test.ts
  - tests/tooling/staging-api-resend.test.ts
  - infra/scripts/staging/common.sh
---

## Decided
Staging dev d537a8ba failed its logs step with `POST /api/categories/suggest answered 503 (trace none)` right after cutover restarted the server on Postgres. Measured in staging Cloud Logging: the server wrote no `http.request` for that route in the window, and it stamps `x-trace-id` on every request in its first onRequest hook, so no handler of the server saw it. Inferred: the load balancer answered (it answered `failed_to_pick_backend` / `failed_to_connect_to_backend` 503s on other paths during both cutover restarts; its health check needs 2 passes 10s apart, so some proxies lag the first 200 through another). The staging API client resends a 503 with no trace header every 10s and honours a Retry-After (<= 60s) on 429 only, at most 6 sends, one console.warn line each; a 503 that carries a trace header fails at once, Retry-After or not. step_logs waits for health before categorizing, inside a planned-outage window so the log check excuses the load balancer's 5xx answers to those polls.
To prove a staging step records a planned-outage window before some later call, stub that call to clear the EXIT trap and then exit (`trap - EXIT; exit 0`). Only windows the step closed itself are recorded then.

## Tried and ruled out
Reading the load balancer's record of the failed request: infra/logging.tf excludes every /api/categories/ request from the LB log on purpose (privacy of the categorization log), so it can only be inferred from the server's silence.
Stubbing the later call with a bare `exit 0`: begin_planned_outage sets an EXIT trap that runs end_planned_outage. That trap wrote the window, so the test stayed green with the step's own end_planned_outage deleted. In a real run the next begin_planned_outage overwrites the open start, the window is lost, and the logs check fails on the load balancer's 5xx answers.

## Watch out
The acceptance helpers resend only when no HTTP answer came; the staging client also resends a trace-less 503, because without the trace header no handler ran (the load balancer answered, or Fastify refused while closing, before any hook), so a resend cannot double a write. Never extend the resend to 503s that carry a trace id, even with Retry-After: their handler may have done its work. Any new /api/health poll in a step outside a planned-outage window fails the logs check on the load balancer's 502/503 answers.

In the code: scripts/operations/staging/staging-api.ts (resendAfter, sendAttempts), infra/scripts/staging/steps.sh step_logs, tests/tooling/staging-api-resend.test.ts.
Stubbing begin/end_planned_outage with ':' (as the step_logs release tests do) proves nothing about windows. Check a window test by deleting only the end call, not just the pair.

In the code: tests/tooling/staging-acceptance-step.test.ts ('staging planned outages', recordedOutages), infra/scripts/staging/common.sh begin_planned_outage / end_planned_outage.
