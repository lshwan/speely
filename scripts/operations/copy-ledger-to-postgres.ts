import { stat } from 'node:fs/promises';
import { openReadOnlySqliteDatabase } from '../../db/sqlite-database';
import { openLedgerDatabase } from '../../server/ledger-database';
import { copyLedger } from './ledger-copy/copy-ledger';
import { describeCopyFailure } from './ledger-copy/copy-failure';
import { LedgerCopyError } from './ledger-copy/ledger-catalog';
import { postgresLedgerSettings } from './ledger-copy/postgres-settings';

const usage =
  'Usage: SPEELY_DATABASE_URL=… SPEELY_DATABASE_PASSWORD=… SPEELY_DATABASE_SCHEMA=… npx tsx scripts/operations/copy-ledger-to-postgres.ts SQLITE_LEDGER';

const [sourcePath, ...extra] = process.argv.slice(2);

try {
  if (!sourcePath || extra.length) throw new LedgerCopyError(usage);
  // Opening a mistyped path would create an empty SQLite ledger and copy nothing.
  if (!(await stat(sourcePath).catch(() => undefined))?.isFile())
    throw new LedgerCopyError(`${sourcePath} is not a SQLite ledger file.`);

  const targetSettings = postgresLedgerSettings(process.env, usage);

  const source = openReadOnlySqliteDatabase(sourcePath);
  try {
    // An idle connection that drops mid-copy fails the copy's own transaction; report it too.
    const target = await openLedgerDatabase(targetSettings, () => {
      console.error('A connection to the target ledger was lost.');
      process.exitCode = 1;
    });
    try {
      console.log(
        JSON.stringify(
          {
            operation: 'copy',
            from: 'sqlite',
            to: 'postgres',
            ...(await copyLedger(source, target)),
          },
          null,
          2,
        ),
      );
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
} catch (error) {
  console.error(describeCopyFailure(error, 'ledger copy'));
  process.exitCode = 1;
}
