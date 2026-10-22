import { z } from 'zod';
import type { SqlRow } from '../../db/database';
import { namesMemberAsPerson } from '../../domain/departed-member';
import { type Store } from '../store';
import { ApiError } from '../api-errors';

const storedPayloadSchema = z.record(z.string(), z.unknown());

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
    otherAuthorsLinkedRefunds: await otherAuthorsLinkedRefunds(store, userId),
    otherAuthorsPeopleReferences: await otherAuthorsPeopleReferences(store, userId),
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

// Payloads are matched in code, not SQL: Postgres refuses to parse those holding \u0000 or lone surrogates.
async function otherAuthorsLinkedRefunds(store: Store, userId: string): Promise<number> {
  const ownIds = new Set(
    (await store.db.prepare('SELECT id FROM transactions WHERE owner_id=?').all(userId)).map(row =>
      String(row.id),
    ),
  );
  // A refund links only to a purchase in its own ledger.
  const candidates = await store.db
    .prepare(
      'SELECT payload FROM transactions WHERE owner_id<>?1 AND group_id IN (SELECT group_id FROM transactions WHERE owner_id=?1)',
    )
    .all(userId);

  return candidates.filter(row => {
    const refundOf = storedPayloadSchema.parse(JSON.parse(String(row.payload))).refundOf;
    return typeof refundOf === 'string' && ownIds.has(refundOf);
  }).length;
}

async function otherAuthorsPeopleReferences(store: Store, userId: string): Promise<number> {
  const candidates = await store.db
    .prepare('SELECT payload FROM transactions WHERE owner_id<>? AND payload LIKE ?')
    .all(userId, `%${userId}%`);

  return candidates.filter(row =>
    namesMemberAsPerson(storedPayloadSchema.parse(JSON.parse(String(row.payload))), userId),
  ).length;
}
