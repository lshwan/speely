import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import { unsupportedDialect, type Database, type SqlDialect } from '../../db/database';
import { openPostgresDatabase } from '../../db/postgres-database';
import { openSqliteDatabase } from '../../db/sqlite-database';

/** The dialects this run can reach: Postgres only when SPEELY_TEST_DATABASE=postgres started a cluster. */
export const testDialects: readonly SqlDialect[] = inject('postgresTestUrl')
  ? ['sqlite', 'postgres']
  : ['sqlite'];

/** The dialect server tests store their ledgers in. */
export const serverTestDialect: SqlDialect = inject('postgresTestUrl') ? 'postgres' : 'sqlite';

export type PostgresTestLedger = { readonly connectionString: string; readonly schema: string };

/** Creates an empty schema in the test database: a ledger far cheaper to make than a database. */
export async function createPostgresTestLedger(): Promise<PostgresTestLedger> {
  const connectionString = inject('postgresTestUrl');
  if (!connectionString) throw new Error('Postgres tests need SPEELY_TEST_DATABASE=postgres.');

  const schema = `ledger_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
  } finally {
    await admin.end();
  }

  return { connectionString, schema };
}

/** The server's settings for a test ledger, with the password kept out of the URL as it requires. */
export function postgresLedgerEnvironment(ledger: PostgresTestLedger): {
  SPEELY_DATABASE_URL: string;
  SPEELY_DATABASE_PASSWORD: string;
  SPEELY_DATABASE_SCHEMA: string;
} {
  const url = new URL(ledger.connectionString);
  const password = decodeURIComponent(url.password);
  url.password = '';
  return {
    SPEELY_DATABASE_URL: url.href,
    SPEELY_DATABASE_PASSWORD: password,
    SPEELY_DATABASE_SCHEMA: ledger.schema,
  };
}

export function openPostgresTestDatabase(ledger: PostgresTestLedger): Promise<Database> {
  return openPostgresDatabase({
    ...ledger,
    maxConnections: 4,
    onIdleConnectionError: () => {},
  });
}

/** Opens an empty database of the dialect: in memory for SQLite, a fresh schema for Postgres. */
export async function openEmptyTestDatabase(dialect: SqlDialect): Promise<Database> {
  switch (dialect) {
    case 'sqlite':
      return openSqliteDatabase(':memory:');
    case 'postgres':
      return openPostgresTestDatabase(await createPostgresTestLedger());
    default:
      return unsupportedDialect(dialect);
  }
}
