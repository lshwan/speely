---
title: "Postgres cutover: ledger_database switch, nightly rotate-postgres, rollback rule"
author: Shlee472
date: 2026-10-23
branch: lshwan/db-postgres-backups
cost: { minutes: 31, tokens: 142246 }
touches:
  - docs/features/backup-recovery.md
  - infra/README.md
  - infra/compute.tf
  - infra/vm/prepare-host.sh
  - infra/locals.tf
  - infra/variables.tf
  - infra/vm/backup.sh
  - infra/vm/cloud-init.yaml.tftpl
  - Dockerfile
  - scripts/operations/backup-retention.ts
---

## Decided
- `ledger_database` (Terraform, `sqlite` default | `postgres`) is the one switch: it sets the server's ledger env (merged into server.env and written alone to /etc/speely/ledger.env for the backup unit), adds `database-password` to the server and backup secret lists only for Postgres (fetch-secrets.sh fails on a secret with no version), and picks `rotate` (network none) or `rotate-postgres` (host network) in infra/vm/backup.sh.
- `backup-retention.ts rotate-postgres DIR` copies the snapshot into a fresh SQLite file in a dot-named scratch directory beside the archives, then seals it with `createManagedBackup`; a failed copy throws before any archive exists, so backup.sh exits before uploading.
- Restoring a Postgres ledger: restore and `reconcile` on SQLite first (never copy a quarantined file), copy into a new schema, then swap schema names with the server stopped.
- Cutover runbook and both rollbacks live in infra/README.md ("원장을 Postgres로 옮기기").

## Watch out
- Roll back to the pre-cutover SQLite file only if the server never started on Postgres. After it has, even a login is a write: take a Postgres backup and restore it instead.
- The image ships only the scripts the Dockerfile names; a new operations module needs a COPY line there.
- The copy tool opens a WAL-mode SQLite source read-only, which still needs a writable directory for -shm: don't mount the ledger directory `:ro` for it.
