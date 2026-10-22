import type { Database } from '../../db/database';

export type StoredTransactionPayload = { id: string; payload: string };

/** Transactions others own whose payload contains the member's id, in one group or, given null, in every group. */
export async function othersTransactionsMentioning(
  database: Database,
  memberId: string,
  groupId: string | null,
): Promise<StoredTransactionPayload[]> {
  return (
    await database
      .prepare(
        'SELECT id,payload FROM transactions WHERE owner_id<>?1 AND (CAST(?2 AS TEXT) IS NULL OR group_id=?2) AND payload LIKE ?3',
      )
      .all(memberId, groupId, `%${memberId}%`)
  ).map(row => ({ id: String(row.id), payload: String(row.payload) }));
}

export async function replaceTransactionPayload(
  database: Database,
  id: string,
  payload: string,
): Promise<void> {
  await database
    .prepare('UPDATE transactions SET payload=?,revision=revision+1 WHERE id=?')
    .run(payload, id);
}
