import { randomUUID } from 'node:crypto';
import type { Database } from '../../db/database';
import { categoryConsentVersion } from '../../domain/jev-category';

export async function hasCategoryConsent(database: Database, accountId: string): Promise<boolean> {
  const row = await database
    .prepare('SELECT 1 FROM consent_events WHERE user_id=? AND version=? AND enabled=1 LIMIT 1')
    .get(accountId, categoryConsentVersion);
  return row !== undefined;
}

export async function insertCategoryConsent(database: Database, accountId: string): Promise<void> {
  await database
    .prepare('INSERT INTO consent_events VALUES(?,?,?,?,?)')
    .run(randomUUID(), accountId, 1, categoryConsentVersion, new Date().toISOString());
}
