import { namesMemberAsPerson } from '../../domain/departed-member';
import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { findAccountProfile } from '../auth/credentials';
import { ledgerMemberIds } from '../groups/memberships';
import { ownedLedgerIds } from '../groups/ledgers';
import { countAccountDashboards } from '../diary/dashboards';
import {
  othersTransactionsBesideOwner,
  othersTransactionsMentioning,
  ownedTransactionCountsByLedger,
  ownedTransactionIds,
} from '../ledger/transactions';
import { countAccountContributions } from './pattern-contributions';

type AccountDeletionImpact = {
  ownedTransactions: number;
  ownedSharedTransactions: number;
  ownedGroupsWithOtherMembers: number;
  ownedGroupsWithoutOtherMembers: number;
  otherAuthorsLinkedRefunds: number;
  otherAuthorsPeopleReferences: number;
  personalDashboards: number;
  patternContributions: number;
};

/**
 * Read-only counts for the deletion confirmation flow. It neither chooses a retention policy nor
 * authorizes deletion: the caller must have authenticated userId. Others' rows are read as
 * departure reads them, so the preview and the deletion it precedes agree on every stored row.
 */
export async function accountDeletionImpact(
  store: Store,
  userId: string,
): Promise<AccountDeletionImpact> {
  if (!(await findAccountProfile(store.db, userId)))
    throw new ApiError(404, '계정을 찾을 수 없습니다.');

  const transactionCounts = await ownedTransactionCountsByLedger(store.db, userId);
  const sharedLedgers = await ledgersSharedWithOthers(
    store,
    userId,
    transactionCounts.map(owned => owned.ledgerId),
  );
  const ownedLedgers = await ownedLedgerIds(store.db, userId);
  const ownedShared = await ledgersSharedWithOthers(store, userId, ownedLedgers);

  return {
    ownedTransactions: sumOf(transactionCounts),
    ownedSharedTransactions: sumOf(
      transactionCounts.filter(owned => sharedLedgers.has(owned.ledgerId)),
    ),
    ownedGroupsWithOtherMembers: ownedShared.size,
    ownedGroupsWithoutOtherMembers: ownedLedgers.length - ownedShared.size,
    otherAuthorsLinkedRefunds: await otherAuthorsLinkedRefunds(store, userId),
    otherAuthorsPeopleReferences: (
      await othersTransactionsMentioning(store.db, userId, null)
    ).filter(transaction => namesMemberAsPerson(transaction.payload, userId)).length,
    personalDashboards: await countAccountDashboards(store.db, userId),
    patternContributions: await countAccountContributions(store.db, userId),
  };
}

function sumOf(counts: readonly { count: number }[]): number {
  return counts.reduce((total, owned) => total + owned.count, 0);
}

async function ledgersSharedWithOthers(
  store: Store,
  userId: string,
  ledgerIds: readonly string[],
): Promise<Set<string>> {
  const shared = new Set<string>();

  for (const ledgerId of ledgerIds)
    if ((await ledgerMemberIds(store.db, ledgerId)).some(memberId => memberId !== userId))
      shared.add(ledgerId);
  return shared;
}

/** A refund links only to a purchase in its own ledger. */
async function otherAuthorsLinkedRefunds(store: Store, userId: string): Promise<number> {
  const ownIds = new Set(await ownedTransactionIds(store.db, userId));

  return (await othersTransactionsBesideOwner(store.db, userId)).filter(transaction => {
    const { refundOf } = transaction.payload;
    return typeof refundOf === 'string' && ownIds.has(refundOf);
  }).length;
}
