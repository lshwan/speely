import type { DatabaseSync } from 'node:sqlite';

export type Migration = { readonly version: number; readonly name: string; readonly sql: string };

export class DatabaseSchemaError extends Error {}

export function schemaVersion(database: DatabaseSync): number {
  return Number(database.prepare('PRAGMA user_version').get()?.user_version ?? 0);
}

export function migrateDatabase(database: DatabaseSync, migrations: readonly Migration[]): void {
  assertSequential(migrations);
  const latestVersion = migrations.at(-1)?.version ?? 0;
  const currentVersion = schemaVersion(database);

  if (currentVersion > latestVersion) {
    throw new DatabaseSchemaError(
      `Database schema version ${currentVersion} is newer than this build supports (${latestVersion}). Run a server build that includes migration ${currentVersion}.`,
    );
  }

  for (const migration of migrations) {
    if (migration.version > currentVersion) applyMigration(database, migration);
  }
}

function applyMigration(database: DatabaseSync, migration: Migration): void {
  database.exec('BEGIN IMMEDIATE');

  try {
    // Another process may have applied it while this one waited for the write lock.
    if (schemaVersion(database) < migration.version) {
      database.exec(migration.sql);
      database.exec(`PRAGMA user_version=${migration.version}`);
    }

    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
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
