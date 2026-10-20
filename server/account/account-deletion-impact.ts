import { type Store } from '../store';
import { ApiError } from '../api-errors';

// Read-only preparation for the deletion confirmation flow. This does not choose
// a retention policy or authorize deletion; the caller must authenticate userId.
export function accountDeletionImpact(store: Store, userId: string) {
  if (!store.db.prepare('SELECT 1 FROM users WHERE id=?').get(userId))
    throw new ApiError(404, '계정을 찾을 수 없습니다.');
  const count = (sql: string) => Number(store.db.prepare(sql).get(userId)?.n ?? 0);

  return {
    ownedTransactions: count('SELECT COUNT(*) AS n FROM transactions WHERE owner_id=?'),
    ownedSharedTransactions: count(
      'SELECT COUNT(*) AS n FROM transactions t WHERE t.owner_id=? AND EXISTS(SELECT 1 FROM members m WHERE m.group_id=t.group_id AND m.user_id<>t.owner_id)',
    ),
    ownedGroupsWithOtherMembers: count(
      'SELECT COUNT(*) AS n FROM groups g WHERE g.owner_id=? AND EXISTS(SELECT 1 FROM members m WHERE m.group_id=g.id AND m.user_id<>g.owner_id)',
    ),
    ownedGroupsWithoutOtherMembers: count(
      'SELECT COUNT(*) AS n FROM groups g WHERE g.owner_id=? AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=g.id AND m.user_id<>g.owner_id)',
    ),
    otherAuthorsLinkedRefunds: count(
      "SELECT COUNT(*) AS n FROM transactions r JOIN transactions p ON json_extract(r.payload,'$.refundOf')=p.id WHERE p.owner_id=? AND r.owner_id<>p.owner_id",
    ),
    otherAuthorsPeopleReferences: Number(
      store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM transactions WHERE owner_id<>? AND (json_extract(payload,'$.payerId')=? OR json_extract(payload,'$.consumerId')=?)",
        )
        .get(userId, userId, userId)?.n ?? 0,
    ),
    personalDashboards: count('SELECT COUNT(*) AS n FROM dashboards WHERE user_id=?'),
    patternContributions: count('SELECT COUNT(*) AS n FROM pattern_contributions WHERE user_id=?'),
  };
}
