import { stat } from 'node:fs/promises';
import { openSqliteDatabase } from '../../db/sqlite-database';
import { ledgerDatabaseSettings, openLedgerDatabase } from '../../server/ledger-database';
import { copyLedger } from './ledger-copy/copy-ledger';

const usage =
  'Usage: SPEELY_DATABASE_URL=… SPEELY_DATABASE_PASSWORD=… SPEELY_DATABASE_SCHEMA=… npx tsx scripts/operations/copy-ledger-to-postgres.ts SQLITE_LEDGER';

const [sourcePath, ...extra] = process.argv.slice(2);

try {
  if (!sourcePath || extra.length) throw new Error(usage);
  // Opening a mistyped path would create an empty SQLite ledger and copy nothing.
  if (!(await stat(sourcePath).catch(() => undefined))?.isFile())
    throw new Error(`${sourcePath} is not a SQLite ledger file.`);

  const targetSettings = ledgerDatabaseSettings(process.env);
  if (targetSettings.type !== 'postgres')
    throw new Error(`Name the target Postgres ledger in the environment.\n${usage}`);

  const source = openSqliteDatabase(sourcePath);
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
  console.error(error instanceof Error ? error.message : 'The ledger copy failed.');
  process.exitCode = 1;
}
