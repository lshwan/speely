---
title: "Production restore drill: receipts, dbstat counts, erase"
author: Shlee472
date: 2026-10-22
branch: lshwan/backup-drill
cost: { minutes: 23, tokens: 190831 }
touches:
  - docs/features/backup-recovery.md
  - scripts/operations/restore-drill/drill-judgement.ts
  - scripts/operations/restore-drill/drill-workspace.ts
  - scripts/operations/restore-drill/production-backups.ts
  - scripts/operations/restore-drill/restore-drill.ts
  - scripts/operations/restore-drill/verify-restore.ts
  - server/backup/backup-retention.ts
  - tests/tooling/restore-drill.test.ts
  - scripts/operations/load-test/temporary-server.ts
---

## Decided
- The restore drill (scripts/operations/restore-drill/) picks the newest `speely-<ms>-<uuid>.backup` in the bucket by its name, then trusts only the HMAC receipt's createdAt for age; pruning and the drill share `authenticateBackupReceipt` in server/backup/backup-retention.ts.
- Per-table row counts come from `dbstat` (sum of leaf-page ncell), so no table name is ever spliced into SQL; node:sqlite ships with dbstat enabled.
- The server boot check runs in development mode via load-test/temporary-server.ts, because production mode refuses a restore that carries recovery_quarantine.
- Max backup age is 25 h (daily timer + 1 h grace). It lives in drill-judgement.ts and must change together with speely-backup.timer's OnCalendar/RandomizedDelaySec in infra/vm/cloud-init.yaml.tftpl (backup_time_utc only sets the time of day).

## Tried and ruled out
- `npm run format -- <path>` stops when ruff isn't installed, before Prettier writes. Run `npx prettier --write <paths>` on TS files instead.
- Running `trail check` with no `--base` diffs against main, which pulls in hundreds of unrelated files. Use `--base origin/dev`.

## Watch out
- The schema-version check compares against the operator's checkout. Run the drill from the deployed commit, or it fails by design.
- `pgrep -f server/index.ts` also finds CI-runner and device-test servers. Never kill those processes by pattern.
- Handle SIGHUP as well as SIGINT/SIGTERM: Node emits no 'exit' on an unhandled signal, so a closed terminal would leave the decrypted ledger in $TMPDIR and the detached server running. Only an interrupt more than 1 s after the first forces exit (npx/tsx forward one Ctrl-C several times).
