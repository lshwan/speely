import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { DatabaseUsageError, type Database, type SqlValue } from './database';

type Transaction = { active: boolean };

/** Serializes work on one connection: each task starts after the previous one settles. */
function createTaskQueue() {
  let last: Promise<unknown> = Promise.resolve();

  return function enqueue<Result>(task: () => Result | Promise<Result>): Promise<Result> {
    const next = last.then(task);
    last = next.catch(() => undefined);
    return next;
  };
}

/** Opens one SQLite connection; a statement outside `atomic` waits for any open transaction to finish. */
export function openSqliteDatabase(path: string): Database {
  const connection = new DatabaseSync(path);
  connection.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  return sqliteDatabase(connection);
}

/** Opens a ledger file for reading only: its contents and journal mode stay as they were. */
export function openReadOnlySqliteDatabase(path: string): Database {
  const connection = new DatabaseSync(path, { readOnly: true });
  connection.exec('PRAGMA busy_timeout=5000;');
  return sqliteDatabase(connection);
}

function sqliteDatabase(connection: DatabaseSync): Database {
  const enqueue = createTaskQueue();
  const currentTransaction = new AsyncLocalStorage<Transaction>();

  // One connection holds one transaction: a statement from another request must not join it.
  async function execute<Result>(statement: () => Result): Promise<Result> {
    const transaction = currentTransaction.getStore();
    if (!transaction) return enqueue(statement);
    if (!transaction.active)
      throw new DatabaseUsageError('A statement ran after its transaction ended; await it inside.');
    return statement();
  }

  return {
    dialect: 'sqlite',

    prepare(sql) {
      return {
        get: async (...parameters: SqlValue[]) =>
          execute(() => connection.prepare(sql).get(...parameters)),
        all: async (...parameters: SqlValue[]) =>
          execute(() => connection.prepare(sql).all(...parameters)),
        run: async (...parameters: SqlValue[]) =>
          execute(() => ({ changes: Number(connection.prepare(sql).run(...parameters).changes) })),
      };
    },

    exec: async sql => execute(() => connection.exec(sql)),

    async atomic(work) {
      if (currentTransaction.getStore()?.active)
        throw new DatabaseUsageError('Database.atomic cannot nest inside another transaction.');

      return enqueue(async () => {
        const transaction: Transaction = { active: true };
        connection.exec('BEGIN IMMEDIATE');

        try {
          const result = await currentTransaction.run(transaction, work);
          connection.exec('COMMIT');
          return result;
        } catch (error) {
          connection.exec('ROLLBACK');
          throw error;
        } finally {
          transaction.active = false;
        }
      });
    },

    async snapshot(work) {
      if (currentTransaction.getStore()?.active)
        throw new DatabaseUsageError('Database.snapshot cannot nest inside another transaction.');

      return enqueue(async () => {
        const transaction: Transaction = { active: true };
        // A deferred transaction reads one WAL snapshot from its first read; query_only refuses writes.
        connection.exec('BEGIN; PRAGMA query_only=ON;');

        try {
          const result = await currentTransaction.run(transaction, work);
          connection.exec('COMMIT');
          return result;
        } catch (error) {
          connection.exec('ROLLBACK');
          throw error;
        } finally {
          transaction.active = false;
          connection.exec('PRAGMA query_only=OFF');
        }
      });
    },

    close: async () => enqueue(() => connection.close()),
  };
}
