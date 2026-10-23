import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Database } from '../../../db/database';
import { openSqliteDatabase } from '../../../db/sqlite-database';
import {
  createManagedBackup,
  ledgerCopyScratchPrefix,
  removeStaleBackupScratch,
} from '../../../server/backup/backup-retention';
import { copyLedger, type LedgerCopyResult } from './copy-ledger';
import { describeCopyFailure } from './copy-failure';
import { LedgerCopyError } from './ledger-catalog';

export type ManagedLedgerBackup = Awaited<ReturnType<typeof createManagedBackup>> & {
  copied: LedgerCopyResult;
  removedStaleScratch: string[];
};

/**
 * Copies the ledger, read in one snapshot, into a fresh SQLite file and seals that as a managed
 * SPEELYB1 backup. A copy that fails or differs publishes nothing.
 */
export async function createManagedLedgerBackup(
  ledger: Database,
  directory: string,
  key: Buffer,
): Promise<ManagedLedgerBackup> {
  const backupDirectory = resolve(directory);
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  const removedStaleScratch = await removeStaleBackupScratch(backupDirectory);
  // Beside the archives, on the same disk: the plaintext copy never reaches the container's tmpfs.
  const scratch = await mkdtemp(join(backupDirectory, ledgerCopyScratchPrefix));

  try {
    const copyPath = join(scratch, 'ledger.sqlite');
    const copied = await copyIntoNewSqliteFile(ledger, copyPath);
    return {
      ...(await createManagedBackup(copyPath, backupDirectory, key)),
      copied,
      removedStaleScratch,
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function copyIntoNewSqliteFile(ledger: Database, path: string): Promise<LedgerCopyResult> {
  const copy = openSqliteDatabase(path);
  try {
    return await copyLedger(ledger, copy);
  } catch (error) {
    throw new LedgerCopyError(describeCopyFailure(error, 'Postgres backup'));
  } finally {
    await copy.close();
  }
}
