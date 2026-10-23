import {
  ledgerDatabaseSettings,
  type LedgerDatabaseSettings,
} from '../../../server/ledger-database';
import { LedgerCopyError } from './ledger-catalog';

type PostgresLedgerSettings = Extract<LedgerDatabaseSettings, { type: 'postgres' }>;

/** The Postgres ledger the environment names, as the server would open it; its refusals name only variables. */
export function postgresLedgerSettings(
  environment: Record<string, string | undefined>,
  usage: string,
): PostgresLedgerSettings {
  const settings = parsedSettings(environment);
  if (settings.type !== 'postgres')
    throw new LedgerCopyError(`Name the Postgres ledger in the environment.\n${usage}`);
  return settings;
}

function parsedSettings(environment: Record<string, string | undefined>): LedgerDatabaseSettings {
  try {
    return ledgerDatabaseSettings(environment);
  } catch (error) {
    throw new LedgerCopyError(
      error instanceof Error ? error.message : 'Invalid database settings.',
    );
  }
}
