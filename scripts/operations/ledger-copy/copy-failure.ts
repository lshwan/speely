import { DatabaseUsageError } from '../../../db/database';
import { DatabaseSchemaError } from '../../../db/migrate';
import { LedgerCopyError } from './ledger-catalog';

/** A driver's message can quote a row value or an address, so only its class and SQLSTATE are kept. */
export function describeDriverError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  return code ? `${error.name} ${code}` : error.name;
}

/** This code's own refusals in full, which name only tables, columns, counts and settings; anything else by class. */
export function describeCopyFailure(error: unknown, operation: string): string {
  const isOwnRefusal =
    error instanceof LedgerCopyError ||
    error instanceof DatabaseSchemaError ||
    error instanceof DatabaseUsageError;
  return isOwnRefusal ? error.message : `The ${operation} failed (${describeDriverError(error)}).`;
}
