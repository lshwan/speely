---
title: "A staging 503 with no trace id came from the load balancer; the staging client resends it, never a server-answered one"
author: Shlee472
date: 2026-12-10
branch: lshwan/staging-logs
cost: { minutes: 1, tokens: 1744 }
id: l-f5586aac
scope: repo
status: active
src: agent
touches:
  - infra/logging.tf
  - scripts/operations/staging/staging-api.ts
  - infra/scripts/staging/steps.sh
---

## Decided
Staging dev d537a8ba failed its logs step with `POST /api/categories/suggest answered 503 (trace none)` right after cutover restarted the server on Postgres. Measured in staging Cloud Logging: the server wrote no `http.request` for that route in the window, and it stamps `x-trace-id` on every request in its first onRequest hook, so the request never reached it. Inferred: the load balancer answered (it answered `failed_to_pick_backend` / `failed_to_connect_to_backend` 503s on other paths during both cutover restarts; its health check needs 2 passes 10s apart, so some proxies lag the first 200 through another). The staging API client resends a 503 with no trace header every 10s, honours a Retry-After (<= 60s) on 429 or 503, at most 6 sends, one console.warn line each; a server-answered 503 without Retry-After fails at once. step_logs waits for health before categorizing.

## Tried and ruled out
Reading the load balancer's record of the failed request: infra/logging.tf excludes every /api/categories/ request from the LB log on purpose (privacy of the categorization log), so it can only be inferred from the server's silence.

## Watch out
The acceptance helpers resend only when no HTTP answer came; the staging client also resends a trace-less 503, because the missing trace header proves nothing reached the server, so a resend cannot double a write. Never extend the resend to 503s that carry a trace id.

In the code: scripts/operations/staging/staging-api.ts (resendAfter, sendAttempts), infra/scripts/staging/steps.sh step_logs, tests/tooling/staging-api-resend.test.ts.
