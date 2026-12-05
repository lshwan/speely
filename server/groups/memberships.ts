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
