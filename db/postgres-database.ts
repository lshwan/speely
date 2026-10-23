import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { DatabaseUsageError, type Database, type SqlRow, type SqlValue } from './database';

type Transaction = { client: pg.PoolClient; active: boolean };

export type PostgresOptions = {
  readonly connectionString: string;
  /** The schema that holds the ledger; it must already exist. */
  readonly schema: string;
  readonly maxConnections: number;
  /** A pooled connection failed while idle; the pool has already dropped it. */
  readonly onIdleConnectionError: (error: Error) => void;
};

/** Every writer of a ledger takes the advisory lock (this, its schema), as SQLite's BEGIN IMMEDIATE does. */
const writerLockKey = 0x5350454c;

const schemaNamePattern = /^[a-z_][a-z0-9_]{0,62}$/;

// SQLite's queue waits without limit; here a writer gives up so one stuck transaction cannot hold every request.
const lockTimeoutMs = 30_000;

const typeIds = { boolean: 16, bigint: 20, numeric: 1700, json: 114, jsonb: 3802 } as const;

/** Reads values as node:sqlite does: integers and integer sums as numbers, booleans as 0/1, JSON as its text. */
const sqliteCompatibleTypes = {
  getTypeParser(typeId: number, format?: string): (text: string) => unknown {
    switch (typeId) {
      case typeIds.boolean:
        return text => (text === 't' ? 1 : 0);
      case typeIds.bigint:
      case typeIds.numeric:
        return parseSafeInteger;
      case typeIds.json:
      case typeIds.jsonb:
        return text => text;
      default:
        return pg.types.getTypeParser(typeId, format === 'binary' ? 'binary' : 'text');
    }
  },
};

function parseSafeInteger(text: string): number {
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed))
    throw new DatabaseUsageError('A value is not an integer JavaScript reads exactly.');
  return parsed;
}

const verbatimSpans: ReadonlyArray<{ opening: string; closing: string }> = [
  { opening: "'", closing: "'" },
  { opening: '"', closing: '"' },
  { opening: '--', closing: '\n' },
  { opening: '/*', closing: '*/' },
];

/** Rewrites SQLite's `?` and `?N` parameters as `$N`, leaving quoted text, identifiers and comments alone. */
export function toPostgresParameters(sql: string): string {
  let rewritten = '';
  let closing: string | undefined;
  let nextPosition = 1;
  let style: 'positional' | 'numbered' | undefined;

  for (let i = 0; i < sql.length; i++) {
    const character = sql[i];

    if (closing) {
      if (sql.startsWith(closing, i)) {
        rewritten += closing;
        i += closing.length - 1;
        closing = undefined;
      } else rewritten += character;
      continue;
    }

    const span = verbatimSpans.find(({ opening }) => sql.startsWith(opening, i));
    if (span) {
      rewritten += span.opening;
      i += span.opening.length - 1;
      closing = span.closing;
      continue;
    }

    if (character !== '?') {
      rewritten += character;
      continue;
    }

    const digits = /^\d+/.exec(sql.slice(i + 1))?.[0] ?? '';
    const found = digits ? 'numbered' : 'positional';
    if (style && style !== found)
      throw new DatabaseUsageError('A statement cannot mix ? and ?N parameters.');
    style = found;
    rewritten += `$${digits || nextPosition++}`;
    i += digits.length;
  }

  return rewritten;
}

/** Opens a pool on a UTF-8, C-collated Postgres database: text compares and sorts as SQLite's does. */
export async function openPostgresDatabase(options: PostgresOptions): Promise<Database> {
  if (!schemaNamePattern.test(options.schema))
    throw new DatabaseUsageError('A ledger schema name is lower-case letters, digits and _.');

  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.maxConnections,
    options: `-c lock_timeout=${lockTimeoutMs} -c search_path=${options.schema}`,
    types: sqliteCompatibleTypes,
  });
  pool.on('error', options.onIdleConnectionError);
  const currentTransaction = new AsyncLocalStorage<Transaction>();

  try {
    await requireLedgerSchema(pool, options.schema);
  } catch (error) {
    await pool.end();
    throw error;
  }

  async function atomic<Result>(work: () => Promise<Result>): Promise<Result> {
    return transact('Database.atomic', work, async client => {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await client.query('SELECT pg_advisory_xact_lock($1, hashtext(current_schema()))', [
        writerLockKey,
      ]);
    });
  }

  async function snapshot<Result>(work: () => Promise<Result>): Promise<Result> {
    return transact('Database.snapshot', work, async client => {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    });
  }

  async function transact<Result>(
    name: string,
    work: () => Promise<Result>,
    begin: (client: pg.PoolClient) => Promise<void>,
  ): Promise<Result> {
    if (currentTransaction.getStore()?.active)
      throw new DatabaseUsageError(`${name} cannot nest inside another transaction.`);

    const client = await pool.connect();
    const transaction: Transaction = { client, active: true };
    let connectionBroken = false;
    const markBroken = () => {
      connectionBroken = true;
    };
    // The pool stops listening once it lends a client: without this, a dropped connection crashes the process.
    client.on('error', markBroken);

    try {
      await begin(client);
      const result = await currentTransaction.run(transaction, work);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      // A failed ROLLBACK leaves the connection unusable; work's own error is the one to report.
      if (!connectionBroken)
        connectionBroken = await client.query('ROLLBACK').then(
          () => false,
          () => true,
        );
      throw error;
    } finally {
      transaction.active = false;
      client.off('error', markBroken);
      client.release(connectionBroken);
    }
  }

  // Reads outside a transaction see committed rows only; writes outside one still take the lock.
  async function query(
    sql: string,
    parameters: SqlValue[] | undefined,
    access: 'read' | 'write',
  ): Promise<pg.QueryResult<SqlRow>> {
    const transaction = currentTransaction.getStore();
    if (transaction && !transaction.active)
      throw new DatabaseUsageError('A statement ran after its transaction ended; await it inside.');
    if (transaction) return transaction.client.query<SqlRow>(sql, parameters);
    if (access === 'read') return pool.query<SqlRow>(sql, parameters);
    return atomic(() => query(sql, parameters, access));
  }

  return {
    dialect: 'postgres',

    prepare(sql) {
      const statement = toPostgresParameters(sql);
      return {
        get: async (...parameters: SqlValue[]) =>
          (await query(statement, parameters, 'read')).rows[0],
        all: async (...parameters: SqlValue[]) => (await query(statement, parameters, 'read')).rows,
        run: async (...parameters: SqlValue[]) => ({
          changes: (await query(statement, parameters, 'write')).rowCount ?? 0,
        }),
      };
    },

    exec: async sql => {
      // Without parameters pg sends a simple query, which may hold several statements.
      await query(sql, undefined, 'write');
    },

    atomic,

    snapshot,

    close: async () => pool.end(),
  };
}

async function requireLedgerSchema(pool: pg.Pool, schema: string): Promise<void> {
  const settings = (
    await pool.query<{ collation: string; encoding: string; schema: string | null }>(
      'SELECT datcollate AS collation, pg_encoding_to_char(encoding) AS encoding, current_schema() AS schema FROM pg_database WHERE datname=current_database()',
    )
  ).rows[0];

  if (settings?.collation !== 'C' || settings.encoding !== 'UTF8')
    throw new DatabaseUsageError(
      'The ledger database must be created with ENCODING UTF8 and LC_COLLATE C.',
    );
  if (settings.schema !== schema)
    throw new DatabaseUsageError(`The ledger schema ${schema} does not exist.`);
}
