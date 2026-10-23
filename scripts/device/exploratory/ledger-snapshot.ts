import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { emptyLedgerSnapshot, type LedgerSnapshot } from './ledger-invariants';

function hasTable(database: DatabaseSync, name: string): boolean {
  return (
    database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !==
    undefined
  );
}

/** The invariants' rows, read straight from the session's temporary ledger without writing to it. */
export function readLedgerSnapshot(databasePath: string): LedgerSnapshot {
  // The server creates the ledger on start; before that there is nothing to check.
  if (!existsSync(databasePath)) return emptyLedgerSnapshot;
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    database.exec('PRAGMA busy_timeout=5000');
    if (!hasTable(database, 'transactions')) return emptyLedgerSnapshot;
    return {
      userIds: database
        .prepare('SELECT id FROM users')
        .all()
        .map(row => String(row.id)),
      groups: database
        .prepare('SELECT id, owner_id FROM groups')
        .all()
        .map(row => ({ id: String(row.id), ownerId: String(row.owner_id) })),
      members: database
        .prepare('SELECT group_id, user_id FROM members')
        .all()
        .map(row => ({ groupId: String(row.group_id), userId: String(row.user_id) })),
      transactions: database
        .prepare('SELECT id, group_id, owner_id, client_id, created_at, payload FROM transactions')
        .all()
        .map(row => ({
          id: String(row.id),
          groupId: String(row.group_id),
          ownerId: String(row.owner_id),
          clientId: String(row.client_id),
          createdAt: String(row.created_at),
          payload: String(row.payload),
        })),
      aliases: database
        .prepare('SELECT owner_id, client_id, transaction_id FROM transaction_aliases')
        .all()
        .map(row => ({
          ownerId: String(row.owner_id),
          clientId: String(row.client_id),
          transactionId: String(row.transaction_id),
        })),
    };
  } finally {
    database.close();
  }
}
