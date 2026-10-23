---
title: "Postgres ledger backups: SQLite copy in SPEELYB1 (Option A), and the copier's footguns"
author: Shlee472
date: 2026-10-23
branch: lshwan/db-postgres-cutover
cost: { minutes: 232, tokens: 1091316 }
touches:
  - scripts/operations/copy-ledger-to-postgres.ts
  - scripts/operations/ledger-copy/copy-ledger.ts
  - scripts/operations/ledger-copy/lazy-tables.ts
  - scripts/operations/ledger-copy/ledger-catalog.ts
  - scripts/operations/ledger-copy/table-digest.ts
  - tests/tooling/ledger-copy.test.ts
  - server/account/email-verification.ts
  - server/account/password-recovery-api.ts
  - server/account/password-reset-grants.ts
  - server/backup/backup.ts
---

## Decided
- Backups of the Postgres ledger (orchestrator decision, replacing pg_dump): each night the ledger is read inside one `Database.snapshot` (Postgres `REPEATABLE READ READ ONLY`, so every table comes from the same moment) and copied into a fresh, migrated SQLite file sealed in the existing SPEELYB1 envelope, same bucket. A failed copy uploads nothing. Restore copies the SQLite file back into a new Postgres schema with the same per-table count and SHA-256 checks.
- Reasons: restore, quarantine, reconciliation, the restore drill, retention and their tests stay as they are; the copier and its verification run every night instead of only at a cutover; no pg_dump in the server image, so no client/server version drift. Cost: it is not pg_dump, and a restore takes one extra copy step. Nothing is lost because the ledger holds only `db/migrations.ts` tables and indexes (plus the named lazy tables) with integer, text and null values.
- The generic copier (`scripts/operations/ledger-copy/`) builds SQL from catalog identifiers, so it lives in `scripts/`, outside the `sql-interpolation` rule (which covers `server/` and `db/`). Identifiers come only from the catalog, are checked against `^[a-z_][a-z0-9_]*$` and are quoted.
- Lazily created tables each have one exported creator; `lazy-tables.ts` maps them for the copier. A new lazy table needs an entry there, or the copy refuses the source table as unknown.

## Tried and ruled out
- Checking text for NUL in JS: node:sqlite returns text cut at the first NUL, so the check never fires. Detect it in SQL on the bytes: `instr(CAST(col AS BLOB), X'00') > 0`.
- Checking for lone surrogates: node:sqlite turns them into U+FFFD at bind time, so stored text cannot hold them.

## Watch out
- `Store.transactions` orders rows with equal `createdAt` differently on SQLite and Postgres; compare by id in tests.
- A writer started inside a snapshot or `atomic` inherits its AsyncLocalStorage context and is refused as nesting; start it outside.
