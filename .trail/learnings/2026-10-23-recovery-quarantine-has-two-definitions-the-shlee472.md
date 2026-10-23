---
title: recovery_quarantine has two definitions; the copier opens its source read-only
author: Shlee472
date: 2026-10-23
branch: lshwan/db-postgres-cutover
cost: { minutes: 11, tokens: 56097 }
touches:
  - db/sqlite-database.ts
  - package.json
  - scripts/operations/copy-ledger-to-postgres.ts
  - server/ledger-database.ts
  - tests/server/ledger-database.test.ts
  - tests/tooling/ledger-copy.test.ts
  - scripts/operations/ledger-copy/copy-ledger.ts
  - server/backup/backup.ts
  - tests/server/backup.test.ts
---

## Decided
- The copy command opens its SQLite source with `openReadOnlySqliteDatabase`: the writable opener switches the file to WAL and leaves -wal/-shm beside it. A rollback-journal file stays byte-identical; a WAL-mode file still gets SQLite's reader sidecars, its contents untouched.
- `SPEELY_DATABASE_URL` takes no query parameters or fragment: pg copies every query key into its config, and `?password=` outranks `SPEELY_DATABASE_PASSWORD`, which would silently ignore the Secret Manager value.

## Watch out
- `restoreEncryptedBackup` (server/backup/backup.ts) still creates `recovery_quarantine` inline in its own BEGIN IMMEDIATE script, separate from `createRecoveryQuarantineTable`. Only the `pragma_table_info` comparison in tests/server/backup.test.ts keeps the two in step; change both together, or the copier refuses every quarantined ledger as a column mismatch.
- `npm run test:postgres` runs tests/db, tests/server and tests/tooling/ledger-copy.test.ts only; a new Postgres-dependent test elsewhere needs adding there or CI never runs its Postgres path.
