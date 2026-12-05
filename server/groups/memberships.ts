import type { Database } from '../../db/database';

type Membership = { accountId: string; ledgerId: string };

export async function isLedgerMember(database: Database, key: Membership): Promise<boolean> {
  const row = await database
    .prepare('SELECT 1 FROM members WHERE user_id=? AND group_id=?')
    .get(key.accountId, key.ledgerId);
  return row !== undefined;
}

export async function addLedgerMember(database: Database, key: Membership): Promise<void> {
  await database
    .prepare('INSERT INTO members VALUES(?,?) ON CONFLICT DO NOTHING')
    .run(key.ledgerId, key.accountId);
}

export async function removeLedgerMember(database: Database, key: Membership): Promise<void> {
  await database
    .prepare('DELETE FROM members WHERE user_id=? AND group_id=?')
    .run(key.accountId, key.ledgerId);
}

export async function ledgerMemberIds(database: Database, ledgerId: string): Promise<string[]> {
  return (await database.prepare('SELECT user_id FROM members WHERE group_id=?').all(ledgerId)).map(
    row => String(row.user_id),
  );
}

export async function removeAccountMemberships(
  database: Database,
  accountId: string,
): Promise<void> {
  await database.prepare('DELETE FROM members WHERE user_id=?').run(accountId);
}
