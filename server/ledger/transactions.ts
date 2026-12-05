import { z } from 'zod';
import type { Database } from '../../db/database';
import {
  transactionInputSchema,
  type Transaction,
  type TransactionInput,
} from '../../domain/contracts';
import { parseStoredRecord, storedJson } from '../stored-records';
import {
  accountIdSchema,
  storedLedgerIdSchema,
  storedTransactionIdSchema,
  transactionIdSchema,
  type AccountId,
  type LedgerId,
  type TransactionId,
} from '../ids';

/** A saved transaction whose ids cannot be passed one for another. */
export type LedgerTransaction = Omit<Transaction, 'id' | 'ownerId' | 'groupId' | 'refundOf'> & {
  id: TransactionId;
  ownerId: AccountId;
  groupId: LedgerId;
  refundOf: TransactionId | null;
};

const storedInputSchema = transactionInputSchema.extend({
  refundOf: transactionIdSchema.nullable(),
});

const transactionRowSchema = z
  .object({
    id: storedTransactionIdSchema,
    group_id: storedLedgerIdSchema,
    owner_id: accountIdSchema,
    revision: z.number().int().positive(),
    payload: storedJson(storedInputSchema),
    created_at: z.string(),
  })
  .transform((row): LedgerTransaction => ({
    ...row.payload,
    id: row.id,
    ownerId: row.owner_id,
    groupId: row.group_id,
    revision: row.revision,
    createdAt: row.created_at,
  }));

const aliasRowSchema = z
  .object({
    group_id: storedLedgerIdSchema,
    transaction_id: storedTransactionIdSchema,
    fingerprint: z.string(),
  })
  .transform(row => ({
    groupId: row.group_id,
    transactionId: row.transaction_id,
    fingerprint: row.fingerprint,
  }));

const storedPayloadSchema = z.object(transactionInputSchema.shape);

type TransactionAlias = z.output<typeof aliasRowSchema>;

/** Identifies one save request: its client id anywhere, or its source key within the ledger. */
export type SaveRequestKey = Pick<TransactionInput, 'clientId' | 'sourceKey'> & {
  ownerId: AccountId;
  ledgerId: LedgerId;
};

type OwnedTransactionKey = { transactionId: TransactionId; ownerId: AccountId; ledgerId: LedgerId };

function parseTransactionRow(row: unknown): LedgerTransaction {
  return parseStoredRecord('transactions', transactionRowSchema, row);
}

/** Newest first. */
export async function ledgerTransactions(
  database: Database,
  ledgerId: LedgerId,
): Promise<LedgerTransaction[]> {
  return (
    await database
      .prepare(
        'SELECT id,group_id,owner_id,revision,payload,created_at FROM transactions WHERE group_id=? ORDER BY created_at DESC',
      )
      .all(ledgerId)
  ).map(parseTransactionRow);
}

export async function ownedLedgerTransactions(
  database: Database,
  key: { ownerId: AccountId; ledgerId: LedgerId },
): Promise<LedgerTransaction[]> {
  return (
    await database
      .prepare(
        'SELECT id,group_id,owner_id,revision,payload,created_at FROM transactions WHERE group_id=? AND owner_id=?',
      )
      .all(key.ledgerId, key.ownerId)
  ).map(parseTransactionRow);
}

export async function findOwnedTransaction(
  database: Database,
  key: OwnedTransactionKey,
): Promise<LedgerTransaction | undefined> {
  const row = await database
    .prepare(
      'SELECT id,group_id,owner_id,revision,payload,created_at FROM transactions WHERE id=? AND owner_id=? AND group_id=?',
    )
    .get(key.transactionId, key.ownerId, key.ledgerId);
  return row ? parseTransactionRow(row) : undefined;
}

/** In any ledger, so a request replayed against another ledger can be refused. */
export async function transactionsSavedByRequest(
  database: Database,
  key: SaveRequestKey,
): Promise<LedgerTransaction[]> {
  return (
    await database
      .prepare(
        'SELECT id,group_id,owner_id,revision,payload,created_at FROM transactions WHERE owner_id=? AND (client_id=? OR (group_id=? AND source_key IS NOT NULL AND source_key=?))',
      )
      .all(key.ownerId, key.clientId, key.ledgerId, key.sourceKey)
  ).map(parseTransactionRow);
}

export async function aliasesSavedByRequest(
  database: Database,
  key: SaveRequestKey,
): Promise<TransactionAlias[]> {
  return (
    await database
      .prepare(
        'SELECT group_id,transaction_id,fingerprint FROM transaction_aliases WHERE owner_id=? AND (client_id=? OR (group_id=? AND source_key IS NOT NULL AND source_key=?))',
      )
      .all(key.ownerId, key.clientId, key.ledgerId, key.sourceKey)
  ).map(row => parseStoredRecord('transaction_aliases', aliasRowSchema, row));
}

export async function insertTransactionAlias(
  database: Database,
  alias: SaveRequestKey & { transactionId: TransactionId; fingerprint: string },
): Promise<void> {
  await database
    .prepare('INSERT INTO transaction_aliases VALUES(?,?,?,?,?,?)')
    .run(
      alias.ownerId,
      alias.clientId,
      alias.ledgerId,
      alias.sourceKey,
      alias.transactionId,
      alias.fingerprint,
    );
}

export async function insertTransaction(
  database: Database,
  transaction: LedgerTransaction,
): Promise<void> {
  await database
    .prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?,?)')
    .run(
      transaction.id,
      transaction.groupId,
      transaction.ownerId,
      transaction.clientId,
      transaction.sourceKey,
      transaction.revision,
      JSON.stringify(storedPayloadSchema.parse(transaction)),
      transaction.createdAt,
    );
}

/** Writes the transaction's payload and revision. */
export async function updateTransaction(
  database: Database,
  transaction: LedgerTransaction,
): Promise<void> {
  await database
    .prepare('UPDATE transactions SET payload=?,revision=? WHERE id=?')
    .run(
      JSON.stringify(storedPayloadSchema.parse(transaction)),
      transaction.revision,
      transaction.id,
    );
}

// Departure must never be blocked by another member's row: read it loosely, rewrite only its people.
const departureRowSchema = z.object({
  id: storedTransactionIdSchema,
  payload: storedJson(z.record(z.string(), z.unknown())),
});

type DepartureRow = z.output<typeof departureRowSchema>;

/** Transactions others own whose payload contains the member's id, in one group or, given null, in every group. */
export async function othersTransactionsMentioning(
  database: Database,
  memberId: string,
  groupId: string | null,
): Promise<DepartureRow[]> {
  return (
    await database
      .prepare(
        'SELECT id,payload FROM transactions WHERE owner_id<>?1 AND (CAST(?2 AS TEXT) IS NULL OR group_id=?2) AND payload LIKE ?3',
      )
      .all(memberId, groupId, `%${memberId}%`)
  ).map(row => parseStoredRecord('transactions', departureRowSchema, row));
}

/** Writes the payload back as given; bumps the revision so open screens see the change. */
export async function replaceTransactionPayload(
  database: Database,
  id: TransactionId,
  payload: Readonly<Record<string, unknown>>,
): Promise<void> {
  await database
    .prepare('UPDATE transactions SET payload=?,revision=revision+1 WHERE id=?')
    .run(JSON.stringify(payload), id);
}
