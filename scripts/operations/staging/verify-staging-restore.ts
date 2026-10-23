import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { inDrillWorkspace } from '../restore-drill/drill-workspace';
import { newestListedBackup } from '../restore-drill/drill-judgement';
import {
  downloadBackup,
  listBackupObjectNames,
  readBackupKey,
  type ProductionTarget,
} from '../restore-drill/production-backups';
import {
  restoredCopyPath,
  verifyRestoredBackup,
  type RestoreDrillReport,
} from '../restore-drill/verify-restore';
import {
  missingTransactions,
  readStagingRun,
  stagingSettings,
  type SeededTransaction,
  type StagingRun,
} from './staging-run';

// The production restore drill on staging's newest backup, plus what the drill never reads in
// production: the seeded synthetic transactions, found in the restored copy.

type StagingRestoreReport = RestoreDrillReport & { readonly missingClientIds: readonly string[] };

const storedPayloadSchema = z.looseObject({ merchant: z.string(), amount: z.number() });

function restoredTransactions(path: string, run: StagingRun): SeededTransaction[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = z
      .array(z.object({ client_id: z.string(), payload: z.string() }))
      .parse(
        database
          .prepare(
            'SELECT client_id, payload FROM transactions WHERE group_id = ? AND owner_id = ?',
          )
          .all(run.groupId, run.userId),
      );
    return rows.map(row => {
      const payload = storedPayloadSchema.parse(JSON.parse(row.payload));
      return { clientId: row.client_id, merchant: payload.merchant, amountWon: payload.amount };
    });
  } finally {
    database.close();
  }
}

async function restoreNewestBackup(
  target: ProductionTarget,
  run: StagingRun,
  directory: string,
): Promise<StagingRestoreReport> {
  const signal = new AbortController().signal;
  const newest = newestListedBackup(await listBackupObjectNames(target, signal));
  if (!newest) throw new Error(`gs://${target.bucket} holds no managed backup.`);

  const downloads = join(directory, 'download');
  await mkdir(downloads, { mode: 0o700 });
  const backup = await downloadBackup({ target, name: newest.name, directory: downloads, signal });
  const key = await readBackupKey(target, undefined, signal);
  try {
    const report = await verifyRestoredBackup({
      ...backup,
      key,
      directory,
      now: Date.now(),
      signal,
    });
    const missing = missingTransactions(
      run.transactions,
      restoredTransactions(restoredCopyPath(directory), run),
    );
    return { ...report, missingClientIds: missing.map(row => row.clientId) };
  } finally {
    key.fill(0);
  }
}

const { values } = parseArgs({ options: { bucket: { type: 'string' } }, strict: true });

if (!values.bucket) throw new Error('Usage: verify-staging-restore.ts --bucket BACKUP_BUCKET');

const settings = stagingSettings(process.env);

const target: ProductionTarget = { project: settings.project, bucket: values.bucket };

const run = await readStagingRun(settings);

const { outcome, erased } = await inDrillWorkspace(directory =>
  restoreNewestBackup(target, run, directory),
);

const passed = outcome.passed && outcome.missingClientIds.length === 0 && erased;

console.log(JSON.stringify({ ...outcome, workspaceErased: erased, passed }, null, 2));

process.exitCode = passed ? 0 : 1;
