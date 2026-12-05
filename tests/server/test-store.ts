import { randomUUID } from 'node:crypto';
import { unsupportedDialect, type Database, type SqlRow } from '../../db/database';
import { Store } from '../../server/store';
import { accountIdSchema, ledgerIdSchema, type AccountId, type LedgerId } from '../../server/ids';
import { openEmptyTestDatabase, serverTestDialect } from '../db/test-databases';
import { addLedger } from '../../server/groups/service';

/** A fresh, migrated ledger in this run's server-test dialect: in-memory SQLite, or a new Postgres schema. */
export async function openTestStore(): Promise<Store> {
  return Store.open(await openEmptyTestDatabase(serverTestDialect));
}

export function newAccountId(): AccountId {
  return accountIdSchema.parse(randomUUID());
}

export async function createLedger(store: Store, ownerId: string, name: string): Promise<LedgerId> {
  return ledgerIdSchema.parse((await addLedger(store, ownerId, name)).id);
}

/** Rows whose foreign keys point nowhere; Postgres enforces every key, so it never has any. */
export async function foreignKeyViolations(database: Database): Promise<SqlRow[]> {
  switch (database.dialect) {
    case 'sqlite':
      return database.prepare('PRAGMA foreign_key_check').all();
    case 'postgres':
      return [];
    default:
      return unsupportedDialect(database.dialect);
  }
}

export type StorageFailure = {
  readonly name: string;
  readonly before: 'INSERT' | 'DELETE';
  readonly table: string;
  readonly message: string;
};

/** Makes every matching statement fail with the message until the returned function removes the trigger. */
export async function injectStorageFailure(
  database: Database,
  failure: StorageFailure,
): Promise<() => Promise<void>> {
  const { name, before, table, message } = failure;

  switch (database.dialect) {
    case 'sqlite':
      await database.exec(
        `CREATE TRIGGER ${name} BEFORE ${before} ON ${table} BEGIN SELECT RAISE(ABORT,'${message}'); END`,
      );
      return () => database.exec(`DROP TRIGGER ${name}`);
    case 'postgres':
      await database.exec(
        `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '${message}'; END $$;
         CREATE TRIGGER ${name} BEFORE ${before} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`,
      );
      return () => database.exec(`DROP TRIGGER ${name} ON ${table}; DROP FUNCTION ${name}()`);
    default:
      return unsupportedDialect(database.dialect);
  }
}

/** Every row of every table, to show that an operation wrote nothing. */
export async function ledgerSnapshot(database: Database): Promise<Record<string, string[]>> {
  const tables =
    database.dialect === 'sqlite'
      ? await database
          .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
          .all()
      : await database
          .prepare(
            'SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema() ORDER BY table_name',
          )
          .all();
  const snapshot: Record<string, string[]> = {};

  for (const { name } of tables) {
    const rows = await database.prepare(`SELECT * FROM ${String(name)}`).all();
    snapshot[String(name)] = rows.map(row => JSON.stringify(row)).sort();
  }

  return snapshot;
}
