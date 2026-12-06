import { randomUUID } from 'node:crypto';
import type { Store } from '../store';
import { ApiError, DuplicateReviewError } from '../api-errors';
import { hash } from '../hashing';
import { matchRuleTarget, selectShares, shareTransactions, summarize } from '../../domain/ledger';
import {
  immutableInput,
  possibleDuplicate,
  type DuplicateResolution,
  type DuplicateReview,
} from '../../domain/duplicates';
import type {
  ClassificationRule,
  LedgerQuery,
  Transaction,
  TransactionInput,
} from '../../domain/contracts';
import {
  aliasesSavedByRequest,
  findOwnedTransaction,
  insertTransaction,
  insertTransactionAlias,
  ledgerTransactions,
  ownedLedgerTransactions,
  setOwnedTransactionHidden,
  transactionsSavedByRequest,
  updateTransaction,
  type LedgerTransaction,
  type SaveRequestKey,
} from './transactions';
import { deleteOwnedRule, insertRule, ledgerRules, type StoredRule } from './rules';
import {
  ruleIdSchema,
  transactionIdSchema,
  type AccountId,
  type LedgerId,
  type RuleId,
  type TransactionId,
} from '../ids';
import {
  amountBandOf,
  hourBandOf,
  refreshPatternContribution,
  suggestPatternCategory,
} from '../account/service';
import { findActiveGroupCategory, findGroupCategory, requireLedgerMember } from '../groups/service';

type LedgerScope = { accountId: AccountId; ledgerId: LedgerId };

type SavedTransaction = { transaction: LedgerTransaction; duplicate: boolean };

type TransactionImport = LedgerScope & {
  transactions: readonly TransactionInput[];
  resolutions?: readonly DuplicateResolution[];
};

type TransactionPeople = Pick<TransactionInput, 'payerId' | 'consumerId'>;

type CategoryConfirmation = LedgerScope & {
  transactionId: TransactionId;
  revision: number;
  category: Transaction['category'];
  people?: TransactionPeople & Pick<TransactionInput, 'groupCategoryId'>;
};

type PeopleUpdate = LedgerScope & {
  transactionId: TransactionId;
  revision: number;
  people: TransactionPeople;
};

type VisibilityChange = LedgerScope & { transactionId: TransactionId; hidden: boolean };

type DuplicateCandidate = DuplicateReview['candidates'][number];

type ImportState = LedgerScope & {
  transactions: readonly TransactionInput[];
  resolutions: readonly DuplicateResolution[];
  rules: readonly ClassificationRule[];
  existing: readonly LedgerTransaction[];
};

/** A row to save, its purchase link resolved to a stored transaction's id. */
type LinkedInput = Omit<TransactionInput, 'refundOf'> & { refundOf: TransactionId | null };

/** The import so far: rows earlier in the request that are already saved, in request order. */
type SavingState = ImportState & { saved: readonly SavedTransaction[] };

/** The ledger as this member may see it: others' hidden rows never leave the server. */
export async function listTransactions(
  store: Store,
  accountId: AccountId,
  ledgerId: LedgerId,
): Promise<LedgerTransaction[]> {
  await requireLedgerMember(store, accountId, ledgerId);
  const suggestPattern = patternSuggester(store, accountId);
  const transactions: LedgerTransaction[] = [];

  for (const stored of await ledgerTransactions(store.db, ledgerId)) {
    const transaction = await withRefundOrigin(store, stored);
    if (transaction.hidden && transaction.ownerId !== accountId) continue;
    transactions.push(await suggestPattern(transaction));
  }
  return transactions;
}

export async function queryTransactions(
  store: Store,
  request: LedgerScope & { query: LedgerQuery },
): Promise<{ summary: ReturnType<typeof summarize>; transactions: Transaction[] }> {
  await requireLedgerMember(store, request.accountId, request.ledgerId);
  if (request.query.ownerId)
    await requireLedgerMember(store, request.query.ownerId, request.ledgerId);

  const shares = selectShares(
    await listTransactions(store, request.accountId, request.ledgerId),
    request.query,
  );
  return { summary: summarize(shares), transactions: shareTransactions(shares) };
}

/** A linked refund shows its purchase's people and category, and is hidden while its purchase is. */
async function withRefundOrigin(
  store: Store,
  transaction: LedgerTransaction,
): Promise<LedgerTransaction> {
  if (!transaction.refundOf) return transaction;
  const purchase = await findOwnedTransaction(store.db, {
    transactionId: transaction.refundOf,
    ownerId: transaction.ownerId,
    ledgerId: transaction.groupId,
  });
  if (!purchase) return transaction;

  return {
    ...transaction,
    payerId: purchase.payerId ?? null,
    consumerId: purchase.consumerId ?? null,
    category: purchase.category,
    groupCategoryId: purchase.groupCategoryId ?? null,
    hidden: transaction.hidden || purchase.hidden,
  };
}

function patternSuggester(
  store: Store,
  accountId: AccountId,
): (transaction: LedgerTransaction) => Promise<LedgerTransaction> {
  const suggestions = new Map<string, Transaction['patternSuggestion']>();

  return async transaction => {
    // Only an optional hint for the owner's unresolved 'other' purchase. Never change ledger facts.
    if (
      transaction.ownerId !== accountId ||
      transaction.category !== '기타' ||
      transaction.classification !== 'suggested' ||
      transaction.kind !== 'purchase' ||
      !transaction.time
    )
      return transaction;

    const amountBand = amountBandOf(transaction.amount);
    const hourBand = hourBandOf(transaction.time);
    const key = `${amountBand}:${hourBand}`;
    if (!suggestions.has(key))
      suggestions.set(
        key,
        await suggestPatternCategory(store, {
          ledgerId: transaction.groupId,
          amountBand,
          hourBand,
        }),
      );

    const patternSuggestion = suggestions.get(key);
    return patternSuggestion ? { ...transaction, patternSuggestion } : transaction;
  };
}

export async function importTransactions(
  store: Store,
  request: TransactionImport,
): Promise<SavedTransaction[]> {
  const { accountId, ledgerId, transactions } = request;
  const resolutions = request.resolutions ?? [];
  await requireLedgerMember(store, accountId, ledgerId);

  if (new Set(transactions.map(input => input.clientId)).size !== transactions.length)
    throw new ApiError(400, '한 번에 같은 요청 ID를 두 번 보낼 수 없습니다.');

  if (
    new Set(resolutions.map(resolution => resolution.clientId)).size !== resolutions.length ||
    resolutions.some(
      resolution => !transactions.some(input => input.clientId === resolution.clientId),
    )
  )
    throw new ApiError(400, '중복 확인 대상이 올바르지 않습니다.');

  return store.atomic(async () => {
    const rules = await activeOwnRules(store, request);
    await requireTransactionReferences(store, request);
    const existing = (await listTransactions(store, accountId, ledgerId)).filter(
      transaction => transaction.ownerId === accountId,
    );
    const state: ImportState = { accountId, ledgerId, transactions, resolutions, rules, existing };

    await requireReviewedDuplicates(store, state);
    const saved: SavedTransaction[] = [];

    for (const input of transactions)
      saved.push(await saveTransaction(store, { ...state, saved }, input));
    return saved;
  });
}

/** The account's own rules, minus those that point at an archived ledger category. */
async function activeOwnRules(store: Store, scope: LedgerScope): Promise<ClassificationRule[]> {
  const rules: ClassificationRule[] = [];

  for (const stored of await listRules(store, scope.accountId, scope.ledgerId)) {
    if (stored.ownerId !== scope.accountId) continue;
    const { groupCategoryId } = stored.rule;
    if (
      !groupCategoryId ||
      !(
        await findGroupCategory(store, {
          accountId: scope.accountId,
          ledgerId: scope.ledgerId,
          categoryId: groupCategoryId,
        })
      ).archived
    )
      rules.push(stored.rule);
  }
  return rules;
}

async function requireTransactionReferences(
  store: Store,
  request: TransactionImport,
): Promise<void> {
  for (const input of request.transactions)
    for (const person of [input.payerId, input.consumerId])
      if (person) await requireLedgerMember(store, person, request.ledgerId);

  for (const input of request.transactions)
    if (input.groupCategoryId)
      await findGroupCategory(store, {
        accountId: request.accountId,
        ledgerId: request.ledgerId,
        categoryId: input.groupCategoryId,
      });
}

function saveRequestKey(scope: LedgerScope, input: TransactionInput): SaveRequestKey {
  return {
    ownerId: scope.accountId,
    ledgerId: scope.ledgerId,
    clientId: input.clientId,
    sourceKey: input.sourceKey,
  };
}

/** The transaction an earlier save of this same request created, or null when it is new. */
async function replayedTransaction(
  store: Store,
  scope: LedgerScope,
  input: TransactionInput,
): Promise<LedgerTransaction | null> {
  const key = saveRequestKey(scope, input);
  const originals = await transactionsSavedByRequest(store.db, key);
  const aliases = await aliasesSavedByRequest(store.db, key);
  if (!originals.length && !aliases.length) return null;

  if (
    originals.some(original => original.groupId !== scope.ledgerId) ||
    aliases.some(alias => alias.groupId !== scope.ledgerId)
  )
    throw new ApiError(409, '이미 다른 가계부에 등록된 요청입니다.');

  const transactionIds = new Set([
    ...originals.map(original => original.id),
    ...aliases.map(alias => alias.transactionId),
  ]);
  if (transactionIds.size !== 1)
    throw new ApiError(409, '요청 ID와 원본 ID가 서로 다른 거래를 가리킵니다.');

  const fingerprint = hash(immutableInput(input));
  const decodedOriginals: LedgerTransaction[] = [];
  for (const original of originals) decodedOriginals.push(await withRefundOrigin(store, original));

  if (
    decodedOriginals.some(original => immutableInput(original) !== immutableInput(input)) ||
    aliases.some(alias => alias.fingerprint !== fingerprint)
  )
    throw new ApiError(409, '이미 등록된 요청과 거래 내용이 달라요. 원본을 확인하세요.');

  const [transactionId] = transactionIds;
  const replayed = await findOwnedTransaction(store.db, {
    transactionId,
    ownerId: scope.accountId,
    ledgerId: scope.ledgerId,
  });
  if (!replayed) throw new ApiError(409, '연결된 거래를 찾을 수 없습니다.');
  return withRefundOrigin(store, replayed);
}

function duplicateCandidate(
  input: TransactionInput,
  target: DuplicateCandidate['target'],
): DuplicateCandidate {
  return {
    target,
    transaction: {
      merchant: input.merchant,
      issuer: input.issuer,
      amount: input.amount,
      currency: input.currency,
      date: input.date,
      time: input.time,
      kind: input.kind,
      source: input.source,
    },
  };
}

/** Throws the duplicate review when a new row resembles another and the caller has not decided. */
async function requireReviewedDuplicates(store: Store, state: ImportState): Promise<void> {
  const reviews: DuplicateReview[] = [];

  for (const [index, input] of state.transactions.entries()) {
    if (await replayedTransaction(store, state, input)) continue;
    const earlier = state.transactions.slice(0, index);
    const sameSource = input.sourceKey
      ? earlier.find(row => row.sourceKey === input.sourceKey)
      : undefined;

    if (sameSource) {
      if (immutableInput(sameSource) !== immutableInput(input))
        throw new ApiError(409, '같은 원본 ID의 내용이 다릅니다.');
      continue;
    }

    const candidates = [
      ...state.existing
        .filter(row => possibleDuplicate(input, row))
        .map(row => duplicateCandidate(row, { type: 'existing', id: row.id })),
      ...earlier
        .filter(row => possibleDuplicate(input, row))
        .map(row => duplicateCandidate(row, { type: 'incoming', id: row.clientId })),
    ];
    const decision = state.resolutions.find(resolution => resolution.clientId === input.clientId);

    if (
      decision?.action === 'same' &&
      !candidates.some(
        candidate =>
          candidate.target.type === decision.target.type &&
          candidate.target.id === decision.target.id,
      )
    )
      throw new ApiError(400, '같은 거래로 연결할 수 없는 대상입니다.');

    if (candidates.length && !decision) reviews.push({ clientId: input.clientId, candidates });
  }

  if (reviews.length) throw new DuplicateReviewError(reviews);
}

async function saveTransaction(
  store: Store,
  state: SavingState,
  input: TransactionInput,
): Promise<SavedTransaction> {
  const replayed = await replayedTransaction(store, state, input);
  if (replayed) return { transaction: replayed, duplicate: true };

  const decision = state.resolutions.find(resolution => resolution.clientId === input.clientId);
  if (decision?.action === 'same') {
    const target = resolvedTarget(state, decision.target);
    if (!target) throw new ApiError(400, '연결할 거래를 찾을 수 없습니다.');
    await insertTransactionAlias(store.db, {
      ...saveRequestKey(state, input),
      transactionId: target.id,
      fingerprint: hash(immutableInput(input)),
    });
    return { transaction: target, duplicate: true };
  }

  const linked = await withPurchaseDetails(store, state, input);
  const categorized = linked.groupCategoryId
    ? {
        ...linked,
        category: (
          await (linked.refundOf ? findGroupCategory : findActiveGroupCategory)(store, {
            accountId: state.accountId,
            ledgerId: state.ledgerId,
            categoryId: linked.groupCategoryId,
          })
        ).baseCategory,
      }
    : linked;
  const rule =
    categorized.classification === 'confirmed' ||
    categorized.refundOf ||
    categorized.groupCategoryId
      ? null
      : matchRuleTarget(categorized, state.rules);

  const transaction: LedgerTransaction = {
    ...categorized,
    ...(rule ? { ...rule, classification: 'confirmed' as const } : {}),
    id: transactionIdSchema.parse(randomUUID()),
    ownerId: state.accountId,
    groupId: state.ledgerId,
    revision: 1,
    createdAt: new Date().toISOString(),
    hidden: false,
  };
  await insertTransaction(store.db, transaction);
  await refreshPatternContribution(store, transaction);
  return { transaction: await withRefundOrigin(store, transaction), duplicate: false };
}

function resolvedTarget(
  state: SavingState,
  target: DuplicateCandidate['target'],
): LedgerTransaction | undefined {
  switch (target.type) {
    case 'existing':
      return state.existing.find(row => row.id === target.id);
    case 'incoming': {
      const index = state.transactions.findIndex(row => row.clientId === target.id);
      return index < 0 ? undefined : state.saved.at(index)?.transaction;
    }
    default:
      return target satisfies never;
  }
}

/** A refund takes its purchase's people and category, and may not refund more than was paid. */
async function withPurchaseDetails(
  store: Store,
  scope: LedgerScope,
  refund: TransactionInput,
): Promise<LinkedInput> {
  if (!refund.refundOf) return { ...refund, refundOf: null };
  const owned = { ownerId: scope.accountId, ledgerId: scope.ledgerId };
  const purchase = await findOwnedTransaction(store.db, {
    ...owned,
    transactionId: transactionIdSchema.parse(refund.refundOf),
  });
  if (!purchase || refund.kind !== 'refund') throw new ApiError(400, '원 결제 연결을 확인하세요.');

  const refundedWon = (await ownedLedgerTransactions(store.db, owned))
    .filter(row => row.refundOf === refund.refundOf)
    .reduce((sum, row) => sum + row.amount, 0);

  if (purchase.kind !== 'purchase' || refund.amount + refundedWon > purchase.amount)
    throw new ApiError(400, '환불액이 원 결제액을 초과합니다.');

  return {
    ...refund,
    refundOf: purchase.id,
    payerId: purchase.payerId ?? null,
    consumerId: purchase.consumerId ?? null,
    category: purchase.category,
    groupCategoryId: purchase.groupCategoryId ?? null,
  };
}

/** The owner's own transaction at the revision the caller last saw. */
async function revisedOwnTransaction(
  store: Store,
  request: LedgerScope & { transactionId: TransactionId; revision: number },
): Promise<LedgerTransaction> {
  await requireLedgerMember(store, request.accountId, request.ledgerId);
  const stored = await findOwnedTransaction(store.db, {
    transactionId: request.transactionId,
    ownerId: request.accountId,
    ledgerId: request.ledgerId,
  });
  if (!stored) throw new ApiError(404, '거래를 찾을 수 없습니다.');
  if (stored.revision !== request.revision)
    throw new ApiError(409, '다른 기기에서 변경되었습니다. 새로고침하세요.');
  return stored;
}

async function requireMembers(
  store: Store,
  ledgerId: LedgerId,
  people: Partial<TransactionPeople>,
): Promise<void> {
  for (const person of [people.payerId, people.consumerId])
    if (person) await requireLedgerMember(store, person, ledgerId);
}

export function confirmTransaction(
  store: Store,
  request: CategoryConfirmation,
): Promise<LedgerTransaction> {
  const people = request.people ?? {};

  return store.atomic(async () => {
    const stored = await revisedOwnTransaction(store, request);
    await requireMembers(store, request.ledgerId, people);
    if (people.groupCategoryId)
      await findGroupCategory(store, {
        accountId: request.accountId,
        ledgerId: request.ledgerId,
        categoryId: people.groupCategoryId,
      });
    const existing = await withRefundOrigin(store, stored);

    if (
      existing.refundOf &&
      (['payerId', 'consumerId'] as const).some(
        key => people[key] !== undefined && people[key] !== existing[key],
      )
    )
      throw new ApiError(409, '연결된 환불은 원 결제의 사람 정보를 따릅니다. 새로고침하세요.');

    const choice = chosenCategory(existing, request.category, people.groupCategoryId);
    const category = choice.groupCategoryId
      ? (
          await (
            choice.groupCategoryId === existing.groupCategoryId
              ? findGroupCategory
              : findActiveGroupCategory
          )(store, {
            accountId: request.accountId,
            ledgerId: request.ledgerId,
            categoryId: choice.groupCategoryId,
          })
        ).baseCategory
      : choice.category;

    const confirmed: LedgerTransaction = {
      ...existing,
      ...people,
      groupCategoryId: choice.groupCategoryId ?? null,
      category,
      classification: 'confirmed',
      revision: existing.revision + 1,
    };
    await updateTransaction(store.db, confirmed);
    await refreshPatternContribution(store, confirmed);
    return confirmed;
  });
}

/** A refund keeps its purchase's category; otherwise a ledger category survives only an unchanged base. */
function chosenCategory(
  existing: LedgerTransaction,
  category: Transaction['category'],
  groupCategoryId: TransactionInput['groupCategoryId'],
): Pick<Transaction, 'category' | 'groupCategoryId'> {
  if (existing.refundOf)
    return { category: existing.category, groupCategoryId: existing.groupCategoryId };
  if (groupCategoryId !== undefined) return { category, groupCategoryId };
  if (category === existing.category)
    return { category, groupCategoryId: existing.groupCategoryId };
  return { category, groupCategoryId: undefined };
}

export function updateTransactionPeople(
  store: Store,
  request: PeopleUpdate,
): Promise<LedgerTransaction> {
  return store.atomic(async () => {
    const stored = await revisedOwnTransaction(store, request);
    await requireMembers(store, request.ledgerId, request.people);
    const existing = await withRefundOrigin(store, stored);
    if (existing.refundOf)
      throw new ApiError(400, '연결된 환불의 사람 정보는 원 결제에서 수정하세요.');

    const updated: LedgerTransaction = {
      ...existing,
      ...request.people,
      revision: request.revision + 1,
    };
    await updateTransaction(store.db, updated);
    return updated;
  });
}

/** Only the recorder may hide or show a row; to anyone else it does not exist. */
export function setTransactionHidden(
  store: Store,
  request: VisibilityChange,
): Promise<LedgerTransaction> {
  return store.atomic(async () => {
    await requireLedgerMember(store, request.accountId, request.ledgerId);
    const key = {
      transactionId: request.transactionId,
      ownerId: request.accountId,
      ledgerId: request.ledgerId,
    };
    const stored = await findOwnedTransaction(store.db, key);
    if (!stored) throw new ApiError(404, '거래를 찾을 수 없습니다.');

    const shown = await withRefundOrigin(store, { ...stored, hidden: request.hidden });
    if (shown.hidden !== request.hidden)
      throw new ApiError(409, '원 결제가 숨겨져 있어요. 원 결제를 먼저 보이게 하세요.');

    await setOwnedTransactionHidden(store.db, { ...key, hidden: request.hidden });
    return shown;
  });
}

export async function listRules(
  store: Store,
  accountId: AccountId,
  ledgerId: LedgerId,
): Promise<StoredRule[]> {
  await requireLedgerMember(store, accountId, ledgerId);
  return ledgerRules(store.db, ledgerId);
}

export function addRule(
  store: Store,
  request: LedgerScope & { rule: ClassificationRule },
): Promise<StoredRule> {
  const id = ruleIdSchema.parse(randomUUID());

  return store.atomic(async () => {
    await requireLedgerMember(store, request.accountId, request.ledgerId);
    const { groupCategoryId } = request.rule;
    const rule = groupCategoryId
      ? {
          ...request.rule,
          category: (
            await findActiveGroupCategory(store, {
              accountId: request.accountId,
              ledgerId: request.ledgerId,
              categoryId: groupCategoryId,
            })
          ).baseCategory,
        }
      : request.rule;
    await insertRule(store.db, {
      id,
      ownerId: request.accountId,
      ledgerId: request.ledgerId,
      rule,
    });
    return { id, rule, ownerId: request.accountId };
  });
}

export function deleteRule(store: Store, request: LedgerScope & { ruleId: RuleId }): Promise<void> {
  return store.atomic(async () => {
    await requireLedgerMember(store, request.accountId, request.ledgerId);
    const deleted = await deleteOwnedRule(store.db, {
      ruleId: request.ruleId,
      ownerId: request.accountId,
      ledgerId: request.ledgerId,
    });
    if (!deleted) throw new ApiError(404, '규칙을 찾을 수 없습니다.');
  });
}
