import { z } from 'zod';
import type { Database } from '../../db/database';
import { ruleSchema, type ClassificationRule } from '../../domain/contracts';
import { parseStoredRecord, storedJson } from '../stored-records';
import {
  storedAccountIdSchema,
  storedRuleIdSchema,
  type AccountId,
  type LedgerId,
  type RuleId,
} from '../ids';

const ruleRowSchema = z
  .object({
    id: storedRuleIdSchema,
    owner_id: storedAccountIdSchema,
    payload: storedJson(ruleSchema),
  })
  .transform(row => ({ id: row.id, ownerId: row.owner_id, rule: row.payload }));

export type StoredRule = { id: RuleId; ownerId: AccountId; rule: ClassificationRule };

export async function ledgerRules(database: Database, ledgerId: LedgerId): Promise<StoredRule[]> {
  return (
    await database.prepare('SELECT id,owner_id,payload FROM rules WHERE group_id=?').all(ledgerId)
  ).map(row => parseStoredRecord('rules', ruleRowSchema, row));
}

export async function insertRule(
  database: Database,
  stored: StoredRule & { ledgerId: LedgerId },
): Promise<void> {
  await database
    .prepare('INSERT INTO rules VALUES(?,?,?,?)')
    .run(stored.id, stored.ledgerId, stored.ownerId, JSON.stringify(stored.rule));
}

/** False when the ledger holds no such rule of that owner. */
export async function deleteOwnedRule(
  database: Database,
  key: { ruleId: RuleId; ownerId: AccountId; ledgerId: LedgerId },
): Promise<boolean> {
  const deleted = await database
    .prepare('DELETE FROM rules WHERE id=? AND owner_id=? AND group_id=?')
    .run(key.ruleId, key.ownerId, key.ledgerId);
  return deleted.changes > 0;
}

export async function hasOthersRulesInLedger(
  database: Database,
  key: { ledgerId: string; accountId: string },
): Promise<boolean> {
  const row = await database
    .prepare('SELECT 1 FROM rules WHERE group_id=? AND owner_id<>? LIMIT 1')
    .get(key.ledgerId, key.accountId);
  return row !== undefined;
}

export async function deleteOwnedRules(database: Database, ownerId: string): Promise<void> {
  await database.prepare('DELETE FROM rules WHERE owner_id=?').run(ownerId);
}
