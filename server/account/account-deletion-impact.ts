import type { SqlRow } from '../../db/database';
import { type Store } from '../store';
import { ApiError } from '../api-errors';

export type AccountDeletionImpact = {
  ownedTransactions: number;
  ownedSharedTransactions: number;
  ownedGroupsWithOtherMembers: number;
  ownedGroupsWithoutOtherMembers: number;
  otherAuthorsLinkedRefunds: number;
  otherAuthorsPeopleReferences: number;
  personalDashboards: number;
  patternContributions: number;
};

type CountRow = SqlRow | undefined;

function totalOf(row: CountRow): number {
  return Number(row?.total ?? 0);
}

/**
 * Read-only counts for the deletion confirmation flow. It neither chooses a retention policy nor
 * authorizes deletion: the caller must have authenticated userId.
 */
export async function accountDeletionImpact(
  store: Store,
  userId: string,
): Promise<AccountDeletionImpact> {
  if (!(await store.db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId))) {
    throw new ApiError(404, '계정을 찾을 수 없습니다.');
  }

  return {
    ownedTransactions: totalOf(
      await store.db
        .prepare('SELECT COUNT(*) AS total FROM transactions WHERE owner_id = ?')
        .get(userId),
    ),
    ownedSharedTransactions: totalOf(
      await store.db
        .prepare(
          'SELECT COUNT(*) AS total FROM transactions WHERE owner_id = ? AND EXISTS (SELECT 1 FROM members WHERE members.group_id = transactions.group_id AND members.user_id <> transactions.owner_id)',
        )
        .get(userId),
    ),
    ownedGroupsWithOtherMembers: totalOf(
      await store.db
        .prepare(
          'SELECT COUNT(*) AS total FROM groups WHERE owner_id = ? AND EXISTS (SELECT 1 FROM members WHERE members.group_id = groups.id AND members.user_id <> groups.owner_id)',
        )
        .get(userId),
    ),
    ownedGroupsWithoutOtherMembers: totalOf(
      await store.db
        .prepare(
          'SELECT COUNT(*) AS total FROM groups WHERE owner_id = ? AND NOT EXISTS (SELECT 1 FROM members WHERE members.group_id = groups.id AND members.user_id <> groups.owner_id)',
        )
        .get(userId),
    ),
    otherAuthorsLinkedRefunds: totalOf(
      await {
        sqlite: store.db.prepare(
          "SELECT COUNT(*) AS total FROM transactions AS refund JOIN transactions AS original ON json_extract(refund.payload, '$.refundOf') = original.id WHERE original.owner_id = ? AND refund.owner_id <> original.owner_id",
        ),
        postgres: store.db.prepare(
          "SELECT COUNT(*) AS total FROM transactions AS refund JOIN transactions AS original ON refund.payload::jsonb->>'refundOf' = original.id WHERE original.owner_id = ? AND refund.owner_id <> original.owner_id",
        ),
      }[store.db.dialect].get(userId),
    ),
    otherAuthorsPeopleReferences: totalOf(
      await {
        sqlite: store.db.prepare(
          "SELECT COUNT(*) AS total FROM transactions WHERE owner_id <> ? AND (json_extract(payload, '$.payerId') = ? OR json_extract(payload, '$.consumerId') = ?)",
        ),
        postgres: store.db.prepare(
          "SELECT COUNT(*) AS total FROM transactions WHERE owner_id <> ? AND (payload::jsonb->>'payerId' = ? OR payload::jsonb->>'consumerId' = ?)",
        ),
      }[store.db.dialect].get(userId, userId, userId),
    ),
    personalDashboards: totalOf(
      await store.db
        .prepare('SELECT COUNT(*) AS total FROM dashboards WHERE user_id = ?')
        .get(userId),
    ),
    patternContributions: totalOf(
      await store.db
        .prepare('SELECT COUNT(*) AS total FROM pattern_contributions WHERE user_id = ?')
        .get(userId),
    ),
  };
}
