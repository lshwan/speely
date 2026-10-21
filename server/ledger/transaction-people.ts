import type { DatabaseSync } from 'node:sqlite';

/** Clears a member as payer or consumer on transactions others own, in one group or, given null, in every group. */
export function clearMemberFromOthersTransactions(
  database: DatabaseSync,
  memberId: string,
  groupId: string | null,
): void {
  database
    .prepare(
      `UPDATE transactions SET payload=json_set(payload,
   '$.payerId',CASE WHEN json_extract(payload,'$.payerId')=?1 THEN NULL ELSE json_extract(payload,'$.payerId') END,
   '$.consumerId',CASE WHEN json_extract(payload,'$.consumerId')=?1 THEN NULL ELSE json_extract(payload,'$.consumerId') END), revision=revision+1
   WHERE owner_id<>?1 AND (?2 IS NULL OR group_id=?2) AND (json_extract(payload,'$.payerId')=?1 OR json_extract(payload,'$.consumerId')=?1)`,
    )
    .run(memberId, groupId);
}
