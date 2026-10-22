import type { Database } from './database';

export type Migration = { readonly version: number; readonly name: string; readonly sql: string };

export class DatabaseSchemaError extends Error {}

export async function schemaVersion(database: Database): Promise<number> {
  return Number((await database.prepare('PRAGMA user_version').get())?.user_version ?? 0);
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
        await database.exec(migration.sql);
        await database.exec(`PRAGMA user_version=${migration.version}`);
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
