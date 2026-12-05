import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database } from '../../db/database';
import { patternConsentVersion } from '../../domain/account-contracts';
import { parseStoredRecord } from '../stored-records';

const consentRowSchema = z
  .object({ user_id: z.string(), enabled: z.number(), updated_at: z.string() })
  .transform(row => ({
    accountId: row.user_id,
    enabled: row.enabled === 1,
    updatedAt: row.updated_at,
  }));

type StoredPatternConsent = z.output<typeof consentRowSchema>;

type PatternConsentChange = { accountId: string; enabled: boolean; at: string };

function parseConsentRow(row: unknown): StoredPatternConsent {
  return parseStoredRecord('consents', consentRowSchema, row);
}

export async function findPatternConsent(
  database: Database,
  accountId: string,
): Promise<StoredPatternConsent | undefined> {
  const row = await database
    .prepare('SELECT user_id,enabled,updated_at FROM consents WHERE user_id=?')
    .get(accountId);
  return row ? parseConsentRow(row) : undefined;
}

/** Only accounts that ever set a choice have a row. */
export async function storedPatternConsents(database: Database): Promise<StoredPatternConsent[]> {
  return (await database.prepare('SELECT user_id,enabled,updated_at FROM consents').all()).map(
    parseConsentRow,
  );
}

/** Saves the current choice and appends it to the consent history. */
export async function recordPatternConsent(
  database: Database,
  change: PatternConsentChange,
): Promise<void> {
  await database
    .prepare(
      'INSERT INTO consents VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,version=excluded.version,updated_at=excluded.updated_at',
    )
    .run(change.accountId, Number(change.enabled), patternConsentVersion, change.at);
  await database
    .prepare('INSERT INTO consent_events VALUES(?,?,?,?,?)')
    .run(randomUUID(), change.accountId, Number(change.enabled), patternConsentVersion, change.at);
}

/** Every consent the account gave, pattern and categorization alike, with its history. */
export async function deleteAccountConsents(database: Database, accountId: string): Promise<void> {
  await database.prepare('DELETE FROM consent_events WHERE user_id=?').run(accountId);
  await database.prepare('DELETE FROM consents WHERE user_id=?').run(accountId);
}
