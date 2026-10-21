---
title: LB request logging on at 1.0; no secrets in paths
author: Shlee472
date: 2026-10-21
branch: lshwan/edge-lb
cost: { minutes: 3, tokens: 23351 }
touches:
  - infra/README.md
  - infra/edge.tf
  - tests/server/static-web.test.ts
---

## Decided
- The user changed the logging decision: load-balancer request logging is on for both backend services at sample rate 1.0 (`load_balancer_log_sample_rate` in infra/edge.tf). This supersedes the "LB logging off" line in the GCP edge learning. Logs go to Cloud Logging's _Default bucket, which keeps them 30 days.
- The LB forwards its trace ID upstream as X-Cloud-Trace-Context / traceparent. Server-side request logging is a separate unit.

## Watch out
- The privacy argument for logging depends on no route carrying a secret in its path or query. Today mail tokens travel in URL fragments, invite tokens in POST bodies, and model-download tickets in a header, and the server reads no query string. A new route that takes a token in its path or query must reopen this decision.
