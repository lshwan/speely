---
title: "Staging edge check: the load balancer's redirect carries :443"
author: Shlee472
date: 2026-10-28
branch: lshwan/staging-edge-redirect
cost: { minutes: 3, tokens: 66865 }
touches:
  - infra/scripts/staging/steps.sh
  - tests/tooling/staging-edge-step.test.ts
  - infra/edge.tf
---

## Decided
The edge step in infra/scripts/staging/steps.sh accepts the HTTP→HTTPS 301 to `${origin}${path}` or `${origin}:443${path}` (is_permanent_redirect_to). Google's load balancer (infra/edge.tf, https_redirect = true) writes the default port into the Location header; production behaves the same.

## Tried and ruled out
Changing the load balancer config to drop :443: the redirect was already correct, and only the check was wrong.

## Watch out
Keep the comparison exact (two allowed strings). Prefix or grep matching would let through another host (staging.speely.app.example), :8443 or another path. tests/tooling/staging-edge-step.test.ts drives step_edge with curl/dig stubbed and covers these cases.
