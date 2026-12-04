---
title: "Server SQL that varies by table is one literal statement per table, never a built string"
author: Shlee472
date: 2026-12-04
branch: lshwan/literal-account-deletes
cost: { minutes: 9, tokens: 105080 }
id: l-89e6ff7c
scope: repo
status: active
src: agent
touches:
  - scripts/review/architecture-baseline.json
  - scripts/review/lint-baseline.json
  - server/account/account-deletion.ts
  - server/backup/backup.ts
  - tests/server/account-deletion.test.ts
  - db/table-presence.ts
---

## Decided
Account deletion and backup restore write one literal statement per table instead of building SQL from a table list; the architecture check's sql-interpolation rule only accepts a literal (or a template with no `${}`) as the first argument of prepare/exec. Optional tables are handled with an `if (table exists)` around a literal, not by filtering a list into SQL.

## Tried and ruled out
Reusing the shared async table-presence check in backup restore: it takes the app's async Database, while restore works on a raw node:sqlite DatabaseSync, so restore keeps its own small synchronous check.

## Watch out
A test that every owned table is cleared must seed rows that no ON DELETE CASCADE would remove (pattern_contributions and transaction_aliases cascade from transactions), or dropping their DELETE goes unnoticed.

In the code: server/account/account-deletion.ts, server/backup/backup.ts (restoredTableExists), db/table-presence.ts (hasTable, async only), tests/server/account-deletion.test.ts ("clears every row naming the account…").
