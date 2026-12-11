---
title: "A Cloud Logging read without a bucket is not a read of _Default; it spans every bucket the project's sinks routed to"
author: Shlee472
date: 2026-12-11
branch: lshwan/categorization-default
cost: { minutes: 5, tokens: 129184 }
id: l-224083fc
scope: repo
status: active
src: agent
touches:
  - scripts/operations/staging/cloud-logging.ts
  - tests/tooling/staging-log-filters.test.ts
---

## Decided
Staging dev ef89361 failed "the categorization log reaches its own bucket only" with "_Default has entries". It was the check, not a leak: its "_Default" read had no bucket, so gcloud sent resourceNames=["projects/<project>"], and a project-level entries.list returns entries "regardless of which LogBuckets they are actually stored in", including the regional jev-categorization bucket while its sink exists (Google uses the sinks' history). The check now reads _Default's own _AllLogs view, and its detail names the bucket and view (or "project scope") of every read.

## Tried and ruled out
- A leak into _Default: `--bucket=_Default --location=global --view=_AllLogs` held 0 categorization entries in 30 days, and nothing can delete from _Default. _Required held 0 too.
- The sink created after the server's first flush: the admin-activity audit log showed the _Default exclusion created 4 s before the sink, and the run's entries came 2 h 20 min later.
- Reproducing the false positive after teardown: once the sink is deleted, the project-scope read returns 0 again, which is why the orchestrator's after-the-fact reads came back clean.

## Watch out
Any presence or absence check that means one bucket must pass `bucket` (bucket, location, view). The other logs-step reads use project scope on purpose; while the categorization sink exists they also see that bucket. `gcloud logging read --log-http` shows the resourceNames a read sends.

In the code: scripts/operations/staging/cloud-logging.ts (logReadArguments, describeLogSource, defaultLogBucket), staging-log-filters.ts (categorizationReads), check-staging-logs.ts (categorizationKeptApart); test tests/tooling/staging-log-filters.test.ts.
