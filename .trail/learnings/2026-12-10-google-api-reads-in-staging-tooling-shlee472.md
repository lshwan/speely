---
title: Google API reads in staging tooling are charged to the staging project and retry rate limits within a bound
author: Shlee472
date: 2026-12-10
branch: lshwan/logs-quota
cost: { minutes: 16, tokens: 200893 }
id: l-ab4db85d
scope: repo
status: active
src: agent
touches:
  - scripts/operations/staging/check-staging-logs.ts
  - scripts/operations/staging/cloud-logging.ts
  - scripts/operations/staging/google-api-retry.ts
  - scripts/operations/staging/monitoring-metric.ts
  - tests/tooling/google-api-retry.test.ts
  - scripts/device/exploratory/session-watches.ts
---

## Decided
Staging dev b81f161's logs step died on "Monitoring answered 429" during its first error-metric poll. Measured on speely-staging (serviceruntime api/request_count): only Monitoring calls that sent `x-goog-user-project: speely-staging` counted against staging. Calls without it, as the check made them with a `gcloud auth print-access-token` user token, were charged to gcloud's shared OAuth client project, and staging recorded no 429 at all. So the Monitoring read now sends that header. Every Google API read in the logs step and the blind session's Cloud Logging watch also retries a 429 or 5xx (Retry-After, floored at 1s, else 5s doubling to 60s), printing each retry. A poll's retries keep to the poll deadline, and a one-shot read gets 3 minutes. Other answers fail at once, and writes (the `gcloud logging write` probe) are never retried.

## Tried and ruled out
Reproducing the Monitoring 429 by bursting timeSeries.list: 12 quick reads all answered 200. Cloud Logging, by contrast, really limits reads to 60/min per project and per user. A burst of 80+ `gcloud logging read` calls answers 429, and gcloud exits 1 with the JSON error body (`"code": 429,`) in stderr. That body is what the classifier matches.

## Watch out
Keep one retry loop per read. Nesting readLogEntries' own retry inside a poll's retry let a poll run minutes past its deadline. The staging log-based metric `speely_server_errors` is destroyed at teardown, so between runs its read answers 404 ("may take up to 10 minutes"). Prove the Monitoring path with a built-in metric such as logging.googleapis.com/log_entry_count. A gcloud failure that is not a 429 or 5xx keeps gcloud's own message (a filter parse error needs it).

In the code: scripts/operations/staging/google-api-retry.ts (retryTransientAnswers, classifyGcloudFailure), monitoring-metric.ts, cloud-logging.ts readLogEntries(query, retryUntilMs), check-staging-logs.ts pollUntil, scripts/device/exploratory/session-watches.ts cloudLogReader; tests/tooling/google-api-retry.test.ts.
