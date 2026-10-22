import {
  backupKey,
  createEncryptedBackup,
  restoreEncryptedBackup,
} from '../../server/backup/backup';

const usage =
  'Usage: npx tsx scripts/operations/backup.ts create|restore SOURCE DESTINATION | reconcile RESTORED_DATABASE PRIVACY_LOG_DIRECTORY';

const [operation, source, destination, ...extra] = process.argv.slice(2);

async function encryptedOperation(kind: 'create' | 'restore', input: string, output: string) {
  const key = backupKey(process.env.SPEELY_BACKUP_KEY);

  try {
    return kind === 'create'
      ? await createEncryptedBackup(input, output, key)
      : await restoreEncryptedBackup(input, output, key);
  } finally {
    key.fill(0);
  }
}

try {
  if (!source || !destination || extra.length) throw new Error(usage);

  if (operation === 'reconcile') {
    // Loaded only here: its Store pulls in the server and tracing, which create and restore never use.
    const { reconcileRestoredDatabase } =
      await import('../../server/backup/restore-reconciliation');
    console.log(
      JSON.stringify({ operation, ...(await reconcileRestoredDatabase(source, destination)) }),
    );
  } else if (operation === 'create' || operation === 'restore')
    console.log(
      JSON.stringify({ operation, ...(await encryptedOperation(operation, source, destination)) }),
    );
  else throw new Error(usage);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Backup operation failed.');
  process.exitCode = 1;
}
