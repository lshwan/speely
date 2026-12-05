import { stat } from 'node:fs/promises';
import { Store } from '../store';
import { patternConsentsByAccount, setPatternConsent } from '../account/service';
import { deleteAccount } from '../account/account-deletion';
import { readPrivacyLog } from './privacy-log-files';
import { isRecoveryQuarantined, liftRecoveryQuarantine } from './backup';
import type { PrivacyLogEntry } from './privacy-log-entry';
import type { ConsentState } from '../../domain/contracts';

export type RestoredConsent = Readonly<Pick<ConsentState, 'enabled' | 'updatedAt'>>;

type ReconciliationAction =
  | { type: 'deleteAccount'; userId: string; successors: Readonly<Record<string, string>> }
  | { type: 'withdrawConsent'; userId: string };

/** Decides which logged deletions and withdrawals a restored ledger is missing, oldest first. */
export function planReconciliation(
  entries: ReadonlyArray<PrivacyLogEntry>,
  consentByUserId: ReadonlyMap<string, RestoredConsent>,
): ReconciliationAction[] {
  const chronological = [...entries].sort(
    (left, right) => Date.parse(left.at) - Date.parse(right.at) || left.id.localeCompare(right.id),
  );
  const deletedUserIds = new Set(
    chronological.filter(entry => entry.type === 'accountDeletion').map(entry => entry.userId),
  );
  const planned = new Set<string>();
  const actions: ReconciliationAction[] = [];

  for (const entry of chronological) {
    const consent = consentByUserId.get(entry.userId);
    const key = `${entry.type}:${entry.userId}`;
    if (!consent || planned.has(key)) continue;

    switch (entry.type) {
      case 'accountDeletion':
        actions.push({ type: 'deleteAccount', userId: entry.userId, successors: entry.successors });
        break;
      case 'consentWithdrawal':
        if (
          deletedUserIds.has(entry.userId) ||
          !consent.enabled ||
          isLaterOrSame(consent.updatedAt, entry.at)
        )
          continue;
        actions.push({ type: 'withdrawConsent', userId: entry.userId });
        break;
      default:
        entry satisfies never;
    }

    planned.add(key);
  }

  return actions;
}

// A consent change recorded at or after the withdrawal is already in the restored ledger.
function isLaterOrSame(updatedAt: string | null, withdrawnAt: string): boolean {
  return updatedAt !== null && Date.parse(updatedAt) >= Date.parse(withdrawnAt);
}

/** Re-applies the logged deletions and withdrawals to a restored ledger, then lifts its recovery quarantine. */
export async function reconcileRestoredDatabase(
  databasePath: string,
  logDirectory: string,
): Promise<{ entriesRead: number; deletedAccounts: number; withdrawnConsents: number }> {
  const entries = await readPrivacyLog(logDirectory);

  // Opening a mistyped path would create and migrate an empty ledger instead.
  const database = await stat(databasePath).catch((error: unknown) => {
    throw new Error(
      `Restored database ${databasePath} does not exist; pass the file backup.ts restore wrote.`,
      { cause: error },
    );
  });

  if (!database.isFile()) throw new Error(`Restored database ${databasePath} is not a file.`);
  const store = await Store.openSqlite(databasePath);

  try {
    if (!(await isRecoveryQuarantined(store.db)))
      throw new Error(
        'This database is not a quarantined restore; reconcile only a ledger restored from a backup.',
      );

    const actions = planReconciliation(entries, await patternConsentsByAccount(store));
    for (const action of actions) await applyAction(store, action);

    // The quarantine lifts only after every logged change is back in place.
    await liftRecoveryQuarantine(store.db);

    return {
      entriesRead: entries.length,
      deletedAccounts: actions.filter(action => action.type === 'deleteAccount').length,
      withdrawnConsents: actions.filter(action => action.type === 'withdrawConsent').length,
    };
  } finally {
    await store.close();
  }
}

async function applyAction(store: Store, action: ReconciliationAction): Promise<void> {
  try {
    switch (action.type) {
      case 'deleteAccount':
        await deleteAccount(store, action.userId, { ...action.successors });
        return;
      case 'withdrawConsent':
        await setPatternConsent(store, action.userId, false);
        return;
      default:
        action satisfies never;
    }
  } catch (error) {
    throw new Error(
      `Re-applying ${action.type} for account ${action.userId} failed; the database stays quarantined. Resolve it, then run reconcile again.`,
      { cause: error },
    );
  }
}
