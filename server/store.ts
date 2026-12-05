import type { Database } from '../db/database';
import { migrateDatabase } from '../db/migrate';
import { openSqliteDatabase } from '../db/sqlite-database';
import { schemaMigrations } from '../db/migrations';
import { traceAsyncStep } from './telemetry/tracing';

export class Store {
  private constructor(readonly db: Database) {}

  /** Brings the database to the current schema; it is closed again if migration fails. */
  static async open(database: Database): Promise<Store> {
    try {
      await migrateDatabase(database, schemaMigrations);
    } catch (error) {
      await database.close();
      throw error;
    }

    return new Store(database);
  }

  static async openSqlite(path = ':memory:'): Promise<Store> {
    return Store.open(openSqliteDatabase(path));
  }

  /** Authorization a write depends on must run inside the same transaction: any await lets another request in. */
  atomic<T>(work: () => Promise<T>): Promise<T> {
    return traceAsyncStep('database.transaction', () => this.db.atomic(work));
  }

  close(): Promise<void> {
    return this.db.close();
  }
}
