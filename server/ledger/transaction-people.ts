import type { Database } from '../../db/database';

export type StoredTransactionPayload = { id: string; payload: string };

/** Transactions others own that name the member as payer or consumer, in one group or, given null, in every group. */
export async function othersTransactionsNamingMember(
  database: Database,
  memberId: string,
  groupId: string | null,
): Promise<StoredTransactionPayload[]> {
  const statements = {
    sqlite: database.prepare(
      `SELECT id,payload FROM transactions WHERE owner_id<>?1 AND (?2 IS NULL OR group_id=?2)
   AND (json_extract(payload,'$.payerId')=?1 OR json_extract(payload,'$.consumerId')=?1)`,
    ),
    postgres: database.prepare(
      `SELECT id,payload FROM transactions WHERE owner_id<>?1 AND (?2::text IS NULL OR group_id=?2)
   AND (payload::jsonb->>'payerId'=?1 OR payload::jsonb->>'consumerId'=?1)`,
    ),
  };

  return (await statements[database.dialect].all(memberId, groupId)).map(row => ({
    id: String(row.id),
    payload: String(row.payload),
  }));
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
