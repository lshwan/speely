import { z } from 'zod';
import type { Database } from '../db/database';
import { openPostgresDatabase } from '../db/postgres-database';
import { openSqliteDatabase } from '../db/sqlite-database';

export type LedgerDatabaseSettings =
  | { type: 'sqlite'; path: string }
  | { type: 'postgres'; connectionString: string; schema: string; maxConnections: number };

const defaultSqlitePath = '.data/speely.sqlite';

const defaultMaxConnections = 10;

const maxConnectionsLimit = 100;

const environmentSchema = z.object({
  SPEELY_DB: z.string().min(1).optional(),
  SPEELY_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  SPEELY_DATABASE_PASSWORD: z.string().min(1).optional(),
  SPEELY_DATABASE_SCHEMA: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/)
    .optional(),
  SPEELY_DATABASE_MAX_CONNECTIONS: z.coerce
    .number()
    .int()
    .min(1)
    .max(maxConnectionsLimit)
    .default(defaultMaxConnections),
});

const postgresOnlySettings = [
  'SPEELY_DATABASE_PASSWORD',
  'SPEELY_DATABASE_SCHEMA',
  'SPEELY_DATABASE_MAX_CONNECTIONS',
] as const;

/** SQLite at SPEELY_DB unless SPEELY_DATABASE_URL names a Postgres server; never both. */
export function ledgerDatabaseSettings(
  environment: Record<string, string | undefined>,
): LedgerDatabaseSettings {
  const present = Object.fromEntries(
    Object.entries(environment).filter(([, setting]) => setting !== undefined && setting !== ''),
  );
  const parsed = environmentSchema.safeParse(present);
  if (!parsed.success)
    throw new Error(
      `Invalid database settings: ${parsed.error.issues.map(issue => issue.path.join('.')).join(', ')}`,
    );
  const settings = parsed.data;

  if (!settings.SPEELY_DATABASE_URL) {
    const stray = postgresOnlySettings.filter(name => name in present);
    if (stray.length)
      throw new Error(`${stray.join(', ')} apply only with SPEELY_DATABASE_URL, which is not set.`);
    return { type: 'sqlite', path: settings.SPEELY_DB ?? defaultSqlitePath };
  }

  if (settings.SPEELY_DB)
    throw new Error(
      'Set SPEELY_DB or SPEELY_DATABASE_URL, not both: the ledger lives in one place.',
    );
  if (!settings.SPEELY_DATABASE_SCHEMA)
    throw new Error('SPEELY_DATABASE_URL needs SPEELY_DATABASE_SCHEMA, the ledger schema to open.');

  const url = new URL(settings.SPEELY_DATABASE_URL);
  if (url.password)
    throw new Error('Keep the password out of SPEELY_DATABASE_URL; set SPEELY_DATABASE_PASSWORD.');
  // pg copies every query parameter into its config, and `?password=` outranks the URL's own.
  if (url.search || url.hash)
    throw new Error(
      'SPEELY_DATABASE_URL takes no query parameters or fragment; set the password in SPEELY_DATABASE_PASSWORD.',
    );
  if (settings.SPEELY_DATABASE_PASSWORD)
    url.password = encodeURIComponent(settings.SPEELY_DATABASE_PASSWORD);

  return {
    type: 'postgres',
    connectionString: url.href,
    schema: settings.SPEELY_DATABASE_SCHEMA,
    maxConnections: settings.SPEELY_DATABASE_MAX_CONNECTIONS,
  };
}

export async function openLedgerDatabase(
  settings: LedgerDatabaseSettings,
  onIdleConnectionError: (error: Error) => void,
): Promise<Database> {
  switch (settings.type) {
    case 'sqlite':
      return openSqliteDatabase(settings.path);
    case 'postgres':
      return openPostgresDatabase({
        connectionString: settings.connectionString,
        schema: settings.schema,
        maxConnections: settings.maxConnections,
        onIdleConnectionError,
      });
    default: {
      const unknownSettings: never = settings;
      throw new Error(`Unknown ledger database settings ${String(unknownSettings)}.`);
    }
  }
}
