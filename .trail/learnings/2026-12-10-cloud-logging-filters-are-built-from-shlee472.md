---
title: "Cloud Logging filters are built from parenthesised clauses, never joined strings"
author: Shlee472
date: 2026-12-10
branch: lshwan/logs-filter
cost: { minutes: 6, tokens: 157070 }
id: l-57c71e0a
scope: repo
status: active
src: agent
touches:
  - scripts/operations/staging/check-staging-logs.ts
  - scripts/operations/staging/staging-log-filters.ts
  - scripts/operations/staging/cloud-logging-filter.ts
  - scripts/operations/staging/server-error-responses.ts
  - tests/tooling/cloud-logging-filter-syntax.ts
  - tests/tooling/fixtures/staging-logs-filter-a801a63.txt
  - tests/tooling/staging-log-filters.test.ts
  - tests/tooling/staging-server-error-responses.test.ts
---

## Decided
The staging logs step's 5xx query had never reached real Cloud Logging until dev a801a63, and gcloud refused it as unparseable: three pieces joined with " AND ", the last starting with "OR", rendered "... AND OR (...)" for every input. Filters are now composed from clause lists that parenthesise every operand and throw on an empty list or blank clause, since an empty AND matches everything and an empty OR nothing. Values quoted into a filter (run start, outage bounds, trace id) are validated first.

## Tried and ruled out
Checking the generated filter with gcloud offline: there is no offline or network validator short of a real `gcloud logging read`. A structural parser of the query grammar in the tests stands in.

## Watch out
Cloud Logging binds OR tighter than AND (NOT tightest), the reverse of most languages: `a AND b OR c` means `a AND (b OR c)`. Never hand-join clauses. The overlapping planned-outage windows were a red herring; overlap is harmless in the NOT clauses.

In the code: scripts/operations/staging/cloud-logging-filter.ts (allOf, anyOf, negated, loggedSince, tracedAs), staging-log-filters.ts, server-error-responses.ts; syntax checker tests/tooling/cloud-logging-filter-syntax.ts.
