import { backupKey } from '../../server/backup/backup';
import { createManagedBackup, pruneManagedBackups } from '../../server/backup/backup-retention';

const [operation, source, directory, ...extra] = process.argv.slice(2);

try {
  const key = backupKey(process.env.SPEELY_BACKUP_KEY);

  try {
    if (operation === 'rotate' && source && directory && !extra.length) {
      const created = await createManagedBackup(source, directory, key);
      const retention = await pruneManagedBackups(directory, key, { apply: true });
      console.log(JSON.stringify({ created, retention }));
      if (retention.skipped.length) process.exitCode = 2;
    } else if (operation === 'inspect' && source && !directory) {
      const retention = await pruneManagedBackups(source, key);
      console.log(JSON.stringify(retention));

      if (retention.skipped.length) process.exitCode = 2;
    } else throw Error('Usage: backup-retention.ts rotate SOURCE DIRECTORY | inspect DIRECTORY');
  } finally {
    key.fill(0);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Backup retention failed');
  process.exitCode = 1;
}
