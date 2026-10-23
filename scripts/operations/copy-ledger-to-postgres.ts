import { stat } from 'node:fs/promises';
import { DatabaseUsageError } from '../../db/database';
import { DatabaseSchemaError } from '../../db/migrate';
import { openReadOnlySqliteDatabase } from '../../db/sqlite-database';
import { ledgerDatabaseSettings, openLedgerDatabase } from '../../server/ledger-database';
import { copyLedger, describeDriverError } from './ledger-copy/copy-ledger';
import { LedgerCopyError } from './ledger-copy/ledger-catalog';

const usage =
  'Usage: SPEELY_DATABASE_URL=… SPEELY_DATABASE_PASSWORD=… SPEELY_DATABASE_SCHEMA=… npx tsx scripts/operations/copy-ledger-to-postgres.ts SQLITE_LEDGER';

const [sourcePath, ...extra] = process.argv.slice(2);

try {
  if (!sourcePath || extra.length) throw new LedgerCopyError(usage);
  // Opening a mistyped path would create an empty SQLite ledger and copy nothing.
  if (!(await stat(sourcePath).catch(() => undefined))?.isFile())
    throw new LedgerCopyError(`${sourcePath} is not a SQLite ledger file.`);

  const targetSettings = targetLedgerSettings();
  if (targetSettings.type !== 'postgres')
    throw new LedgerCopyError(`Name the target Postgres ledger in the environment.\n${usage}`);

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
  console.error(
    isOwnRefusal(error) ? error.message : `The ledger copy failed (${describeDriverError(error)}).`,
  );
  process.exitCode = 1;
}

/** The settings' refusals name only variables; a driver's message can quote a value. */
function targetLedgerSettings(): ReturnType<typeof ledgerDatabaseSettings> {
  try {
    return ledgerDatabaseSettings(process.env);
  } catch (error) {
    throw new LedgerCopyError(
      error instanceof Error ? error.message : 'Invalid database settings.',
    );
  }
}

function isOwnRefusal(error: unknown): error is Error {
  return (
    error instanceof LedgerCopyError ||
    error instanceof DatabaseSchemaError ||
    error instanceof DatabaseUsageError
  );
}
