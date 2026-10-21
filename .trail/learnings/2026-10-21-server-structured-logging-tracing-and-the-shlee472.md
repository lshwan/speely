---
title: "Server structured logging, tracing and the anonymous Jev categorization log"
author: Shlee472
date: 2026-10-21
branch: lshwan/ops-logging
cost: { minutes: 58, tokens: 763996 }
touches:
  - docs/research/jev-evaluation.md
  - docs/status/store-submission.md
  - domain/jev-category.ts
  - domain/merchant-anonymity.ts
  - infra/README.md
  - infra/logging.tf
  - infra/variables.tf
  - server/app.ts
  - server/index.ts
  - server/ledger/routes.ts
---

## Decided
- Server logging stays on Fastify's pino; privacy is structural: a pino `hooks.logMethod` validates every record against the zod allow-list in `server/telemetry/log-records.ts` and replaces anything else with `log.rejected`; `onChild` resets child bindings (they bypass `formatters.bindings`); the span exporter strips non-allow-listed attributes; the architecture rule `direct-logger-call` bans logger calls outside `server-logger.ts`.
- Request scope (method, route, path) and trace context ride the OTel async context set in an onRequest hook, so services never take a logger parameter. `operation.path` is kept only for fixed routes whose params all parse as UUIDs.
- Jev categorization log is anonymous: separate `jev-categorization` stdout stream (`logStream` field, routed by a Terraform sink to its own bucket, excluded from _Default), no account/trace/time finer than the Seoul day, buffered and written shuffled daily so receive time can't re-link entries. A client-minted optional `batchId` on /api/categories/suggest links suggestions to /api/categories/feedback; it's optional because installed apps parse the suggest response strictly and can't take a new response field.
## Tried and ruled out
- Returning the batch id in the suggest response body: breaks older bundled clients' strict `categoryResponseSchema`.
- Suppressing Fastify's "Server listening at" line: it always goes through the instance logger; it becomes one INFO `log.rejected` per start, which the ERROR-keyed alert ignores.
## Watch out
- `@fastify/static` registers a `/*` wildcard route in production (SPEELY_WEB_ROOT), so "matched route" does not mean "fixed path".
- light-my-request responses don't set `writableFinished`; listen for 'finish' as well as 'close' when classifying a finished response.
- Name-like merchant filter (`domain/merchant-anonymity.ts`) deliberately over-drops short businesses that start with a surname (e.g. 정관장); public brand examples from `categoryCriteria` are exempt.
