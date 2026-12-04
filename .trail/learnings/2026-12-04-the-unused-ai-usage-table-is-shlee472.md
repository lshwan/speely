---
title: The unused ai_usage table is dropped by its own migration
author: Shlee472
date: 2026-12-04
branch: lshwan/drop-ai-usage
cost: { minutes: 1, tokens: 1327 }
id: l-0efbfccc
scope: repo
status: active
replaces: l-82d3b9
src: agent
touches:
  - db/migrations.ts
  - server/account/account-deletion.ts
  - tests/db/migrate.test.ts
  - tests/server/account-deletion.test.ts
---

## Decided
- The user decided on 2026-12-04 to drop ai_usage. Nothing had written to it since the server model and its design route were removed, and account deletion was its only remaining reader: it folded the user's rows into the 'deleted-accounts' key and then deleted them. Migration 6 runs `DROP TABLE IF EXISTS ai_usage` on both dialects, and account deletion no longer touches the table. category_usage, the Jev categorization budget, keeps the same 'deleted-accounts' fold.

## Tried and ruled out
- Editing migration 2 so it never creates the table: applied migrations are never edited, and live ledgers already have the table. Removal is a new migration.

## Watch out
- Older learnings and status-log entries still describe ai_usage as owned by migration 2. That held until migration 6.
- Deploying migration 6 drops a production table. It is empty by design, but the deploy still needs the user's go like any production change.
- In the code: db/migrations.ts (version 6), server/account/account-deletion.ts, and the version-5 migration test in tests/db/migrate.test.ts.
