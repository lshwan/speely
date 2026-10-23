export type SqlValue = null | number | bigint | string | Uint8Array;

export type SqlRow = Record<string, SqlValue>;

export type SqlStatement = {
  get(...parameters: SqlValue[]): Promise<SqlRow | undefined>;
  all(...parameters: SqlValue[]): Promise<SqlRow[]>;
  run(...parameters: SqlValue[]): Promise<{ changes: number }>;
};

export type SqlDialect = 'sqlite' | 'postgres';

/** The ledger database; statements issued while `atomic` work runs belong to its transaction. */
export type Database = {
  readonly dialect: SqlDialect;
  prepare(sql: string): SqlStatement;
  exec(sql: string): Promise<void>;
  /** Runs the work in one transaction that excludes every other writer; it cannot nest. */
  atomic<Result>(work: () => Promise<Result>): Promise<Result>;
  /** Runs read-only work in one transaction whose every read sees the same committed moment; it cannot nest. */
  snapshot<Result>(work: () => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
};

export class DatabaseUsageError extends Error {}

export function unsupportedDialect(dialect: never): never {
  throw new DatabaseUsageError(`No support for the ${String(dialect)} SQL dialect.`);
}
