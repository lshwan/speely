export type SqlValue = null | number | bigint | string | Uint8Array;

export type SqlRow = Record<string, SqlValue>;

export type SqlStatement = {
  get(...parameters: SqlValue[]): Promise<SqlRow | undefined>;
  all(...parameters: SqlValue[]): Promise<SqlRow[]>;
  run(...parameters: SqlValue[]): Promise<{ changes: number }>;
};

/** The ledger database; statements issued while `atomic` work runs belong to its transaction. */
export type Database = {
  prepare(sql: string): SqlStatement;
  exec(sql: string): Promise<void>;
  /** Runs the work in one transaction that excludes every other writer; it cannot nest. */
  atomic<Result>(work: () => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
};

export class DatabaseUsageError extends Error {}
