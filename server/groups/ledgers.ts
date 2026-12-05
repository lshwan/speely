import { z } from 'zod';
import type { Database } from '../../db/database';
import type { GroupSummary } from '../../domain/contracts';
import { parseStoredRecord } from '../stored-records';

const ledgerRowSchema = z.object({ id: z.string(), name: z.string(), ownerId: z.string() });

export async function insertLedger(database: Database, ledger: GroupSummary): Promise<void> {
  await database
    .prepare('INSERT INTO groups VALUES(?,?,?)')
    .run(ledger.id, ledger.name, ledger.ownerId);
}

export async function memberLedgers(
  database: Database,
  accountId: string,
): Promise<GroupSummary[]> {
  return (
    await database
      .prepare(
        'SELECT g.id,g.name,g.owner_id AS "ownerId" FROM groups g JOIN members m ON g.id=m.group_id WHERE m.user_id=?',
      )
      .all(accountId)
  ).map(row => parseStoredRecord('groups', ledgerRowSchema, row));
}

/** The owner of a ledger the account belongs to, or undefined when it does not belong. */
export async function ownerOfMemberLedger(
  database: Database,
  key: { accountId: string; ledgerId: string },
): Promise<string | undefined> {
  const row = await database
    .prepare(
      'SELECT g.owner_id AS "ownerId" FROM groups g JOIN members m ON g.id=m.group_id WHERE m.user_id=? AND g.id=?',
    )
    .get(key.accountId, key.ledgerId);
  return row ? String(row.ownerId) : undefined;
}

export async function ownedLedgerIds(database: Database, ownerId: string): Promise<string[]> {
  return (await database.prepare('SELECT id FROM groups WHERE owner_id=?').all(ownerId)).map(row =>
    String(row.id),
  );
}

export async function transferLedger(
  database: Database,
  transfer: { ledgerId: string; ownerId: string },
): Promise<void> {
  await database
    .prepare('UPDATE groups SET owner_id=? WHERE id=?')
    .run(transfer.ownerId, transfer.ledgerId);
}

export async function deleteLedger(database: Database, ledgerId: string): Promise<void> {
  await database.prepare('DELETE FROM groups WHERE id=?').run(ledgerId);
}
