import { unsupportedDialect, type Database, type SqlDialect, type SqlRow } from './database';

export type Migration = {
  readonly version: number;
  readonly name: string;
  readonly sql: Readonly<Record<SqlDialect, string>>;
};

export class DatabaseSchemaError extends Error {}

export async function schemaVersion(database: Database): Promise<number> {
  switch (database.dialect) {
    case 'sqlite':
      return Number((await database.prepare('PRAGMA user_version').get())?.user_version ?? 0);
    case 'postgres':
      if (!(await database.prepare("SELECT to_regclass('schema_version') AS name").get())?.name)
        return 0;
      return recordedVersion(await database.prepare('SELECT version FROM schema_version').get());
    default:
      return unsupportedDialect(database.dialect);
  }
}

function recordedVersion(row: SqlRow | undefined): number {
  const version = row?.version;
  if (typeof version !== 'number' || !Number.isSafeInteger(version))
    throw new DatabaseSchemaError(
      'The schema_version table holds no version; restore it before opening the ledger.',
    );
  return version;
}

async function recordSchemaVersion(database: Database, version: number): Promise<void> {
  switch (database.dialect) {
    case 'sqlite':
      await database.exec(`PRAGMA user_version=${version}`);
      return;
    case 'postgres':
      await database.exec('CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL)');
      await database.prepare('DELETE FROM schema_version').run();
      await database.prepare('INSERT INTO schema_version(version) VALUES(?)').run(version);
      return;
    default:
      unsupportedDialect(database.dialect);
  }
}

export async function migrateDatabase(
  database: Database,
  migrations: readonly Migration[],
): Promise<void> {
  assertSequential(migrations);
  const latestVersion = migrations.at(-1)?.version ?? 0;
  const currentVersion = await schemaVersion(database);

  if (currentVersion > latestVersion) {
    throw new DatabaseSchemaError(
      `Database schema version ${currentVersion} is newer than this build supports (${latestVersion}). Run a server build that includes migration ${currentVersion}.`,
    );
  }

  for (const migration of migrations) {
    if (migration.version > currentVersion) await applyMigration(database, migration);
  }
}

async function applyMigration(database: Database, migration: Migration): Promise<void> {
  try {
    await database.atomic(async () => {
      // Another process may have applied it while this one waited for the write lock.
      if ((await schemaVersion(database)) < migration.version) {
        await database.exec(migration.sql[database.dialect]);
        await recordSchemaVersion(database, migration.version);
      }
    });
  } catch (error) {
    throw new DatabaseSchemaError(
      `Migration ${migration.version} (${migration.name}) failed and was rolled back; the database stays at version ${migration.version - 1}.`,
      { cause: error },
    );
  }
}

function assertSequential(migrations: readonly Migration[]): void {
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new DatabaseSchemaError(
        `Migrations must be numbered 1..n without gaps; found version ${migration.version} at position ${index + 1}.`,
      );
    }
  });
}
