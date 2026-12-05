import { z } from 'zod';
import type { Database } from '../../db/database';
import type { PendingInvite } from '../../domain/contracts';
import { parseStoredRecord } from '../stored-records';

const storedInviteSchema = z
  .object({
    id: z.string(),
    group_id: z.string(),
    created_by: z.string(),
    expires: z.coerce.number(),
    used: z.coerce.number(),
    cancelled: z.coerce.number(),
  })
  .transform(row => ({
    id: row.id,
    ledgerId: row.group_id,
    creatorId: row.created_by,
    expiresAt: row.expires,
    used: row.used !== 0,
    cancelled: row.cancelled !== 0,
  }));

export type StoredInvite = z.output<typeof storedInviteSchema>;

const pendingInviteRowSchema = z
  .object({ id: z.string(), expires: z.coerce.number() })
  .transform(row => ({ id: row.id, expiresAt: row.expires }));

type CreatorScope = { creatorId: string; ledgerId: string };

export async function insertInvite(
  database: Database,
  invite: CreatorScope & { id: string; tokenHash: string; expiresAt: number },
): Promise<void> {
  await database
    .prepare('INSERT INTO invites(id,token_hash,group_id,created_by,expires) VALUES(?,?,?,?,?)')
    .run(invite.id, invite.tokenHash, invite.ledgerId, invite.creatorId, invite.expiresAt);
}

export async function findInviteByTokenHash(
  database: Database,
  tokenHash: string,
): Promise<StoredInvite | undefined> {
  const row = await database
    .prepare('SELECT id,group_id,created_by,expires,used,cancelled FROM invites WHERE token_hash=?')
    .get(tokenHash);
  return row && parseStoredRecord('invites', storedInviteSchema, row);
}

export async function markInviteUsed(database: Database, inviteId: string): Promise<void> {
  await database.prepare('UPDATE invites SET used=1 WHERE id=?').run(inviteId);
}

/** False when the ledger holds no invite of that id by that creator. */
export async function cancelCreatorInvite(
  database: Database,
  key: CreatorScope & { inviteId: string },
): Promise<boolean> {
  const cancelled = await database
    .prepare('UPDATE invites SET cancelled=1 WHERE id=? AND group_id=? AND created_by=?')
    .run(key.inviteId, key.ledgerId, key.creatorId);
  return cancelled.changes > 0;
}

/** False when the ledger holds no invite of that code by that creator. */
export async function cancelCreatorInviteByTokenHash(
  database: Database,
  key: CreatorScope & { tokenHash: string },
): Promise<boolean> {
  const cancelled = await database
    .prepare('UPDATE invites SET cancelled=1 WHERE token_hash=? AND group_id=? AND created_by=?')
    .run(key.tokenHash, key.ledgerId, key.creatorId);
  return cancelled.changes > 0;
}

export async function cancelCreatorInvites(database: Database, key: CreatorScope): Promise<void> {
  await database
    .prepare('UPDATE invites SET cancelled=1 WHERE created_by=? AND group_id=?')
    .run(key.creatorId, key.ledgerId);
}

/** The creator's invites in the ledger still open at `now`, soonest to expire first. */
export async function pendingCreatorInvites(
  database: Database,
  key: CreatorScope & { now: number },
): Promise<PendingInvite[]> {
  return (
    await database
      .prepare(
        'SELECT id,expires FROM invites WHERE created_by=? AND group_id=? AND used=0 AND cancelled=0 AND expires>? ORDER BY expires',
      )
      .all(key.creatorId, key.ledgerId, key.now)
  ).map(row => parseStoredRecord('invites', pendingInviteRowSchema, row));
}

/** In every ledger, used or not. */
export async function deleteCreatorInvites(database: Database, creatorId: string): Promise<void> {
  await database.prepare('DELETE FROM invites WHERE created_by=?').run(creatorId);
}

export async function deleteLedgerInvites(database: Database, ledgerId: string): Promise<void> {
  await database.prepare('DELETE FROM invites WHERE group_id=?').run(ledgerId);
}
