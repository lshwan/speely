import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { restoreEncryptedBackup } from '../../../server/backup/backup';
import {
  authenticateBackupReceipt,
  backupReceiptByteLimit,
  type BackupReceipt,
} from '../../../server/backup/backup-retention';
import { schemaMigrations } from '../../../db/migrations';
import { startTemporaryServer } from '../load-test/temporary-server';
import {
  backupAgeCheck,
  integrityCheck,
  isDrillPassed,
  schemaVersionCheck,
  serverHealthCheck,
  type DrillCheck,
  type TableRowCount,
} from './drill-judgement';

export type RestoreDrillInput = {
  readonly archivePath: string;
  readonly receiptPath: string;
  readonly key: Buffer;
  /** A private directory the caller erases; the restored copy is written under it. */
  readonly directory: string;
  readonly now: number;
  readonly signal: AbortSignal;
};

export type RestoreDrillReport = {
  readonly backup: { readonly name: string; readonly createdAt: string };
  readonly checks: readonly DrillCheck[];
  readonly tableRowCounts: readonly TableRowCount[];
  readonly passed: boolean;
};

class RestoreDrillError extends Error {}

function authenticReceipt(text: string, name: string, key: Buffer): BackupReceipt {
  try {
    return authenticateBackupReceipt(text, name, key);
  } catch {
    throw new RestoreDrillError(
      `The receipt for ${name} failed authentication: wrong key or tampered receipt.`,
    );
  }
}

async function authenticatedCreatedAt(input: RestoreDrillInput): Promise<number> {
  const name = basename(input.archivePath);
  const receiptInfo = await lstat(input.receiptPath);
  if (!receiptInfo.isFile() || receiptInfo.size > backupReceiptByteLimit)
    throw new RestoreDrillError(`The receipt for ${name} is not a regular receipt file.`);

  const receipt = authenticReceipt(await readFile(input.receiptPath, 'utf8'), name, input.key);

  const archiveDigest = createHash('sha256')
    .update(await readFile(input.archivePath))
    .digest('hex');
  if (archiveDigest !== receipt.sha256)
    throw new RestoreDrillError(`${name} does not match the digest its receipt records.`);

  return receipt.createdAt;
}

function integrityMessages(database: DatabaseSync): string[] {
  return database
    .prepare('PRAGMA integrity_check')
    .all()
    .map(row => String(Object.values(row)[0]));
}

/** Exact row counts from the b-tree leaves, so no table name is ever spliced into SQL. */
function tableRowCounts(database: DatabaseSync): TableRowCount[] {
  return database
    .prepare(
      `SELECT schema.name AS tableName, COALESCE(SUM(pages.ncell), 0) AS rowCount
       FROM sqlite_schema AS schema
       LEFT JOIN dbstat AS pages ON pages.name = schema.name AND pages.pagetype = 'leaf'
       WHERE schema.type = 'table' AND schema.name NOT LIKE 'sqlite_%'
       GROUP BY schema.name ORDER BY schema.name`,
    )
    .all()
    .map(row => ({ table: String(row.tableName), rows: Number(row.rowCount) }));
}

async function serverHealthFailure(
  serverDirectory: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  try {
    const server = await startTemporaryServer(serverDirectory, signal);
    await server.stop();
    return undefined;
  } catch (error) {
    signal.throwIfAborted();
    return error instanceof Error ? error.message : 'The server did not start.';
  }
}

/** Where verifyRestoredBackup leaves the restored copy until the caller erases `directory`. */
export function restoredCopyPath(directory: string): string {
  // startTemporaryServer opens <server directory>/speely.sqlite, so the copy is restored to that name.
  return join(directory, 'server', 'speely.sqlite');
}

/**
 * Authenticates a managed backup, restores it under `directory` and checks the copy: integrity,
 * schema version, a server boot answering health. Reports table row counts, never row contents.
 */
export async function verifyRestoredBackup(input: RestoreDrillInput): Promise<RestoreDrillReport> {
  const name = basename(input.archivePath);
  const createdAt = await authenticatedCreatedAt(input);
  input.signal.throwIfAborted();

  const serverDirectory = join(input.directory, 'server');
  const restoredPath = restoredCopyPath(input.directory);
  await restoreEncryptedBackup(input.archivePath, restoredPath, input.key);
  input.signal.throwIfAborted();

  const database = new DatabaseSync(restoredPath, { readOnly: true });
  let checks: DrillCheck[];
  let counts: TableRowCount[];

  try {
    checks = [
      backupAgeCheck(createdAt, input.now),
      integrityCheck(integrityMessages(database)),
      schemaVersionCheck(restoredSchemaVersion(database), schemaMigrations.at(-1)?.version ?? 0),
    ];
    counts = tableRowCounts(database);
  } finally {
    database.close();
  }

  checks.push(serverHealthCheck(await serverHealthFailure(serverDirectory, input.signal)));

  return {
    backup: { name, createdAt: new Date(createdAt).toISOString() },
    checks,
    tableRowCounts: counts,
    passed: isDrillPassed(checks),
  };
}

function restoredSchemaVersion(database: DatabaseSync): number {
  return Number(database.prepare('PRAGMA user_version').get()?.user_version ?? 0);
}
