import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { recordDeviceErasureCompletion } from './deletion-receipts';
import { accountDeletionImpact } from './account-deletion-impact';
import { clearDepartedMemberReferences } from '../groups/service';
import { queuePrivacyLogEntry } from '../backup/privacy-log';
import { deleteAccountRecord } from '../auth/credentials';
import { revokeUserSessions } from '../auth/sessions';
import { deleteCreatorInvites, deleteLedgerInvites } from '../groups/invites';
import { deleteLedger, ownedLedgerIds, transferLedger } from '../groups/ledgers';
import { ledgerMemberIds, removeAccountMemberships } from '../groups/memberships';
import { deleteLedgerGroupCategories } from '../groups/group-categories';
import { deleteOwnedTransactions, hasOthersTransactionsInLedger } from '../ledger/transactions';
import { deleteOwnedRules, hasOthersRulesInLedger } from '../ledger/rules';
import { deleteAccountDashboards, hasOthersDashboardsInLedger } from '../diary/dashboards';
import { releaseAccountUsage } from '../model/jev-client';
import { deleteAccountConsents } from './pattern-consents';
import { deleteAccountContributions } from './pattern-contributions';

type LedgerOfAccount = { ledgerId: string; accountId: string };

/** Whether anyone else's transaction, dashboard or rule is still in the ledger. */
async function holdsOthersRecords(store: Store, key: LedgerOfAccount): Promise<boolean> {
  return (
    (await hasOthersTransactionsInLedger(store.db, key)) ||
    (await hasOthersDashboardsInLedger(store.db, key)) ||
    (await hasOthersRulesInLedger(store.db, key))
  );
}

// Internal operation: callers must authenticate and recheck credentials before
// invoking this synchronous transaction. Never accept userId from request input.
// Shared groups require an explicit successor selected by the departing owner.
export function deleteAccount(
  store: Store,
  userId: string,
  successors: Record<string, string> = {},
  reauthorize: () => Promise<void> = async () => {},
  recordCompletion: () => Promise<void> = async () => {},
) {
  return store.atomic(async () => {
    await reauthorize();
    const impact = await accountDeletionImpact(store, userId);
    if (impact.otherAuthorsLinkedRefunds)
      throw new ApiError(409, '다른 작성자의 연결 환불을 먼저 확인해야 합니다.');
    const empty: string[] = [];
    const transferred: Record<string, string> = {};

    for (const id of await ownedLedgerIds(store.db, userId)) {
      const remaining = (await ledgerMemberIds(store.db, id)).filter(member => member !== userId);

      if (remaining.length) {
        const successor = successors[id];
        if (!successor || !remaining.includes(successor))
          throw new ApiError(409, '공유 가계부를 이어 관리할 참여자를 선택하세요.');
        await transferLedger(store.db, { ledgerId: id, ownerId: successor });
        transferred[id] = successor;
      } else {
        // A former member can still own records. Never cascade-delete those records.
        if (await holdsOthersRecords(store, { ledgerId: id, accountId: userId }))
          throw new ApiError(
            409,
            '다른 작성자의 자료가 남은 가계부에 참여자를 초대하고 관리자를 지정하세요.',
          );
        empty.push(id);
      }
    }

    await clearDepartedMemberReferences(store.db, userId, { type: 'everyGroup' });

    await deleteAccountContributions(store.db, userId);
    await deleteOwnedTransactions(store.db, userId);
    await deleteOwnedRules(store.db, userId);
    await deleteAccountDashboards(store.db, userId);
    await deleteAccountConsents(store.db, userId);
    await revokeUserSessions(store.db, userId);
    await deleteCreatorInvites(store.db, userId);
    await removeAccountMemberships(store.db, userId);

    for (const id of empty) {
      await deleteLedgerInvites(store.db, id);
      await deleteLedgerGroupCategories(store.db, id);
      await deleteLedger(store.db, id);
    }

    await recordDeviceErasureCompletion(store, userId);

    await releaseAccountUsage(store.db, userId);

    await queuePrivacyLogEntry(store.db, {
      type: 'accountDeletion',
      userId,
      at: new Date().toISOString(),
      successors: transferred,
    });
    await deleteAccountRecord(store.db, userId);
    await recordCompletion();
    return { deletedTransactions: impact.ownedTransactions };
  });
}
