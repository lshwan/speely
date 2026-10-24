import { transactionInputSchema, type TransactionInput } from '../../../domain/contracts';
import { immutableInput } from '../../../domain/duplicates';

/** The rows the invariants read, as the session's temporary ledger stores them. */
export type LedgerSnapshot = {
  userIds: ReadonlyArray<string>;
  groups: ReadonlyArray<{ id: string; ownerId: string }>;
  members: ReadonlyArray<{ groupId: string; userId: string }>;
  transactions: ReadonlyArray<{
    id: string;
    groupId: string;
    ownerId: string;
    clientId: string;
    createdAt: string;
    payload: string;
  }>;
  aliases: ReadonlyArray<{ ownerId: string; clientId: string; transactionId: string }>;
};

export const emptyLedgerSnapshot: LedgerSnapshot = Object.freeze({
  userIds: [],
  groups: [],
  members: [],
  transactions: [],
  aliases: [],
});

export type InvariantKind =
  | 'invalid-payload'
  | 'orphan-row'
  | 'refund-without-purchase'
  | 'refund-exceeds-purchase'
  | 'inexact-sum'
  | 'retry-duplicate'
  | 'vanished-transaction';

/** One broken invariant; `key` names it stably, so a check repeated every poll reports it once. */
export type InvariantViolation = { kind: InvariantKind; key: string; detail: string };

/** Two saves of the same purchase this close together look like a retry, not a second purchase. */
export const retryDuplicateWindowMs = 2 * 60 * 1000;

type StoredTransaction = LedgerSnapshot['transactions'][number] & { input: TransactionInput };

function decoded(snapshot: LedgerSnapshot): {
  stored: StoredTransaction[];
  violations: InvariantViolation[];
} {
  const stored: StoredTransaction[] = [];
  const violations: InvariantViolation[] = [];
  for (const row of snapshot.transactions) {
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload);
    } catch {
      violations.push({
        kind: 'invalid-payload',
        key: `payload:${row.id}`,
        detail: `transaction ${row.id} payload is not JSON`,
      });
      continue;
    }
    const parsed = transactionInputSchema.safeParse(payload);
    if (!parsed.success || parsed.data.clientId !== row.clientId) {
      const paths = parsed.success
        ? 'clientId'
        : parsed.error.issues.map(issue => issue.path.join('.')).join(', ');
      violations.push({
        kind: 'invalid-payload',
        key: `payload:${row.id}`,
        detail: `transaction ${row.id} payload breaks the contract at ${paths}`,
      });
      continue;
    }
    stored.push({ ...row, input: parsed.data });
  }
  return { stored, violations };
}

function orphanRows(snapshot: LedgerSnapshot): InvariantViolation[] {
  const users = new Set(snapshot.userIds);
  const groups = new Set(snapshot.groups.map(group => group.id));
  const transactions = new Set(snapshot.transactions.map(transaction => transaction.id));
  const orphan = (key: string, detail: string): InvariantViolation => ({
    kind: 'orphan-row',
    key: `orphan:${key}`,
    detail,
  });
  return [
    ...snapshot.groups
      .filter(group => !users.has(group.ownerId))
      .map(group => orphan(`group:${group.id}`, `group ${group.id} has no owner account`)),
    ...snapshot.members
      .filter(member => !groups.has(member.groupId) || !users.has(member.userId))
      .map(member =>
        orphan(
          `member:${member.groupId}:${member.userId}`,
          `membership ${member.groupId}/${member.userId} names a missing group or account`,
        ),
      ),
    ...snapshot.transactions
      .filter(transaction => !groups.has(transaction.groupId) || !users.has(transaction.ownerId))
      .map(transaction =>
        orphan(
          `transaction:${transaction.id}`,
          `transaction ${transaction.id} names a missing ledger or account`,
        ),
      ),
    ...snapshot.aliases
      .filter(alias => !transactions.has(alias.transactionId))
      .map(alias =>
        orphan(
          `alias:${alias.ownerId}:${alias.clientId}`,
          `duplicate link ${alias.clientId} points at missing transaction ${alias.transactionId}`,
        ),
      ),
  ];
}

function refundViolations(stored: ReadonlyArray<StoredTransaction>): InvariantViolation[] {
  const byId = new Map(stored.map(transaction => [transaction.id, transaction]));
  const refundedWon = new Map<string, bigint>();
  const violations: InvariantViolation[] = [];
  for (const refund of stored) {
    const purchaseId = refund.input.refundOf;
    if (purchaseId === null) continue;
    const purchase = byId.get(purchaseId);
    if (
      purchase === undefined ||
      purchase.input.kind !== 'purchase' ||
      refund.input.kind !== 'refund' ||
      purchase.ownerId !== refund.ownerId ||
      purchase.groupId !== refund.groupId
    ) {
      violations.push({
        kind: 'refund-without-purchase',
        key: `refund:${refund.id}`,
        detail: `refund ${refund.id} links to ${purchaseId}, which is not its own purchase in the same ledger`,
      });
      continue;
    }
    refundedWon.set(purchaseId, (refundedWon.get(purchaseId) ?? 0n) + BigInt(refund.input.amount));
  }
  for (const [purchaseId, refunded] of refundedWon) {
    const purchase = byId.get(purchaseId);
    if (purchase !== undefined && refunded > BigInt(purchase.input.amount))
      violations.push({
        kind: 'refund-exceeds-purchase',
        key: `refunds:${purchaseId}`,
        detail: `refunds of ${purchaseId} total ${refunded} won, more than its ${purchase.input.amount} won`,
      });
  }
  return violations;
}

function groupedBy<Item>(
  items: ReadonlyArray<Item>,
  keyOf: (item: Item) => string,
): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

function signedWon(transaction: StoredTransaction): number {
  return transaction.input.kind === 'refund' ? -transaction.input.amount : transaction.input.amount;
}

/** Each ledger's total as the app would add it, against the exact integer sum. */
function inexactSums(stored: ReadonlyArray<StoredTransaction>): InvariantViolation[] {
  const byGroup = groupedBy(stored, transaction => transaction.groupId);
  return [...byGroup].flatMap(([groupId, transactions]) => {
    const exact = transactions.reduce(
      (sum, transaction) => sum + BigInt(signedWon(transaction)),
      0n,
    );
    const added = transactions.reduce((sum, transaction) => sum + signedWon(transaction), 0);
    return Number.isSafeInteger(added) && BigInt(added) === exact
      ? []
      : [
          {
            kind: 'inexact-sum' as const,
            key: `sum:${groupId}`,
            detail: `ledger ${groupId} total ${added} differs from the exact ${exact} won`,
          },
        ];
  });
}

function retryDuplicates(stored: ReadonlyArray<StoredTransaction>): InvariantViolation[] {
  const bySameSave = groupedBy(stored, transaction =>
    JSON.stringify([transaction.ownerId, transaction.groupId, immutableInput(transaction.input)]),
  );
  return [...bySameSave.values()].flatMap(copies => {
    const ordered = copies.toSorted(
      (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
    );
    return ordered.slice(1).flatMap((copy, index) => {
      const previous = ordered[index];
      const gapMs = Date.parse(copy.createdAt) - Date.parse(previous.createdAt);
      return gapMs > retryDuplicateWindowMs
        ? []
        : [
            {
              kind: 'retry-duplicate' as const,
              key: `duplicate:${copy.id}`,
              detail: `transaction ${copy.id} repeats ${previous.id} ${gapMs} ms later with another client id`,
            },
          ];
    });
  });
}

/** The invariants one snapshot must hold: valid integer-won payloads, no orphans, refunds within purchases, exact sums, no retried saves. */
export function ledgerViolations(snapshot: LedgerSnapshot): InvariantViolation[] {
  const { stored, violations } = decoded(snapshot);
  return [
    ...violations,
    ...orphanRows(snapshot),
    ...refundViolations(stored),
    ...inexactSums(stored),
    ...retryDuplicates(stored),
  ];
}

/**
 * The invariants that need only the transactions themselves, for a ledger seen through the API: everything
 * `ledgerViolations` checks but orphans, which need the account, ledger and duplicate-link tables.
 */
export function transactionViolations(snapshot: LedgerSnapshot): InvariantViolation[] {
  const { stored, violations } = decoded(snapshot);
  return [
    ...violations,
    ...refundViolations(stored),
    ...inexactSums(stored),
    ...retryDuplicates(stored),
  ];
}

/** Transactions gone since the previous snapshot while their account and ledger remain: nothing in the app deletes one alone. */
export function vanishedTransactions(
  previous: LedgerSnapshot,
  current: LedgerSnapshot,
): InvariantViolation[] {
  const remaining = new Set(current.transactions.map(transaction => transaction.id));
  const users = new Set(current.userIds);
  const groups = new Set(current.groups.map(group => group.id));
  return previous.transactions
    .filter(
      transaction =>
        !remaining.has(transaction.id) &&
        users.has(transaction.ownerId) &&
        groups.has(transaction.groupId),
    )
    .map(transaction => ({
      kind: 'vanished-transaction',
      key: `vanished:${transaction.id}`,
      detail: `transaction ${transaction.id} disappeared while its account and ledger remain`,
    }));
}
