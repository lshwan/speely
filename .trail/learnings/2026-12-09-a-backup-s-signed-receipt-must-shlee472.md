---
title: "A backup's signed receipt must be fsynced like the archive, or a hard reset makes every later nightly backup fail"
author: Shlee472
date: 2026-12-09
branch: lshwan/backup-retention
cost: { minutes: 5, tokens: 149375 }
id: l-ca23d7dd
scope: repo
status: active
src: agent
touches:
  - server/backup/backup.ts
  - server/backup/backup-retention.ts
  - tests/server/backup-retention-power-loss.test.ts
  - infra/scripts/staging/steps.sh
---

## Decided
Staging (dev 58cc7961) failed its cutover backup with exit 2: retention listed a 2-minute-old backup as skipped after the reboot step, which is a hard `gcloud compute instances reset`. The archive was published durably (fsync, hard link, directory fsync) but its receipt was a plain writeFile; the reset dropped the unsynced receipt, so retention could no longer authenticate the archive's age. Skipping it was correct (never guess expiry from the name); the receipt write was the first wrong step. The receipt now goes through the same durable publish as the archive. Root cause is inferred: the staging VM was destroyed; supporting evidence is the journal losing the unit's lines written after 22:23:44 across the reset.

## Tried and ruled out
Relaxing retention or the exit code for recent backups: an archive without a readable receipt really cannot be judged, and production must keep failing loudly on one.

## Watch out
An archive orphaned by an earlier unclean reset keeps failing every nightly unit until someone removes or re-signs it by hand; the fix only stops new ones. A crash between publishing the archive and its receipt still leaves one (by design, loud).

In the code: server/backup/backup.ts publishNewFileDurably, server/backup/backup-retention.ts createManagedBackup, tests/server/backup-retention-power-loss.test.ts (mocks fs open to record fsynced inode sizes, truncates unsynced files to simulate the reset). Staging reboot step: infra/scripts/staging/steps.sh step_reboot.
