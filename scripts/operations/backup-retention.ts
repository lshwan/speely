import { backupKey } from '../../server/backup/backup';
import { createManagedBackup, pruneManagedBackups } from '../../server/backup/backup-retention';
import { openLedgerDatabase } from '../../server/ledger-database';
import { describeCopyFailure } from './ledger-copy/copy-failure';
import { createManagedLedgerBackup } from './ledger-copy/postgres-backup';
import { postgresLedgerSettings } from './ledger-copy/postgres-settings';

const usage =
  'Usage: backup-retention.ts rotate SOURCE DIRECTORY | rotate-postgres DIRECTORY | inspect DIRECTORY';

const [operation, source, directory, ...extra] = process.argv.slice(2);

/** Backs up the Postgres ledger the environment names; a driver's message never reaches the output. */
async function createPostgresBackup(backupDirectory: string, key: Buffer) {
  const settings = postgresLedgerSettings(process.env, usage);
  try {
    return await backUpLedger(settings, backupDirectory, key);
  } catch (error) {
    throw new Error(describeCopyFailure(error, 'Postgres backup'), { cause: error });
  }
}

async function backUpLedger(
  settings: Parameters<typeof openLedgerDatabase>[0],
  backupDirectory: string,
  key: Buffer,
) {
  const ledger = await openLedgerDatabase(settings, () => {
    console.error('A connection to the ledger was lost.');
    process.exitCode = 1;
  });
  try {
    return await createManagedLedgerBackup(ledger, backupDirectory, key);
  } finally {
    await ledger.close();
  }
}

try {
  const key = backupKey(process.env.SPEELY_BACKUP_KEY);

  try {
    if (operation === 'rotate' && source && directory && !extra.length) {
      const created = await createManagedBackup(source, directory, key);
      const retention = await pruneManagedBackups(directory, key, { apply: true });
      console.log(JSON.stringify({ created, retention }));
      if (retention.skipped.length) process.exitCode = 2;
    } else if (operation === 'rotate-postgres' && source && !directory) {
      const created = await createPostgresBackup(source, key);
      const retention = await pruneManagedBackups(source, key, { apply: true });
      console.log(JSON.stringify({ created, retention }));
      if (retention.skipped.length) process.exitCode = 2;
    } else if (operation === 'inspect' && source && !directory) {
      const retention = await pruneManagedBackups(source, key);
      console.log(JSON.stringify(retention));

      if (retention.skipped.length) process.exitCode = 2;
    } else throw Error(usage);
  } finally {
    key.fill(0);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Backup retention failed');
  process.exitCode = 1;
}
