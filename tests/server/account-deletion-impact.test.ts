import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { accountDeletionImpact } from '../../server/account/account-deletion-impact';
import { deleteAccount } from '../../server/account/account-deletion';
import type { TransactionInput } from '../../domain/contracts';
import { createLedger, ledgerSnapshot, newAccountId, openTestStore } from './test-store';
import {
  importTransactions,
  listTransactions,
  setTransactionHidden,
} from '../../server/ledger/service';
import { createInvite, joinLedger } from '../../server/groups/service';
import { setPatternConsent } from '../../server/account/service';

it('counts each author separately and identifies shared ownership and people references without writing data', async () => {
  const store = await openTestStore();
  const [a, b, c] = [newAccountId(), newAccountId(), newAccountId()];

  try {
    for (const id of [a, b, c])
      await store.db
        .prepare('INSERT INTO users VALUES(?,?,?,?)')
        .run(id, `${id}@example.test`, id, 'unused');

    const shared = await createLedger(store, a, '공유'),
      privateA = await createLedger(store, a, '개인 A'),
      privateB = await createLedger(store, b, '개인 B');

    await joinLedger(store, b, (await createInvite(store, a, shared)).token);
    await setPatternConsent(store, a, true);

    const row = (extra: Partial<TransactionInput> = {}): TransactionInput => ({
      clientId: randomUUID(),
      merchant: '합성 카페',
      issuer: '시험카드',
      amount: 3000,
      currency: 'KRW',
      date: '2026-09-09',
      time: '12:00',
      kind: 'purchase',
      installments: 1,
      category: '카페',
      classification: 'confirmed',
      source: 'manual',
      sourceKey: null,
      refundOf: null,
      ...extra,
    });

    await importTransactions(store, { accountId: a, ledgerId: shared, transactions: [row()] });
    await importTransactions(store, { accountId: a, ledgerId: privateA, transactions: [row()] });

    await importTransactions(store, {
      accountId: b,
      ledgerId: shared,
      transactions: [row({ merchant: '별도 합성 가게', payerId: a, consumerId: a })],
    });
    await importTransactions(store, { accountId: b, ledgerId: privateB, transactions: [row()] });

    const before = await ledgerSnapshot(store.db);

    expect(await accountDeletionImpact(store, a)).toEqual({
      ownedTransactions: 2,
      ownedSharedTransactions: 1,
      ownedGroupsWithOtherMembers: 1,
      ownedGroupsWithoutOtherMembers: 1,
      otherAuthorsLinkedRefunds: 0,
      otherAuthorsPeopleReferences: 1,
      personalDashboards: 0,
      patternContributions: 2,
    });

    expect(await accountDeletionImpact(store, b)).toMatchObject({
      ownedTransactions: 2,
      ownedSharedTransactions: 1,
      ownedGroupsWithOtherMembers: 0,
      ownedGroupsWithoutOtherMembers: 1,
      otherAuthorsPeopleReferences: 0,
      patternContributions: 0,
    });

    expect(Object.values(await accountDeletionImpact(store, c))).toEqual(Array(8).fill(0));
    expect(await ledgerSnapshot(store.db)).toEqual(before);
    expect(await listTransactions(store, b, shared)).toHaveLength(2);
  } finally {
    await store.close();
  }
});

it("counts another author's refund of the account's purchase and refuses to delete the account under it", async () => {
  const store = await openTestStore();
  const [owner, member] = [newAccountId(), newAccountId()];

  try {
    for (const id of [owner, member])
      await store.db
        .prepare('INSERT INTO users VALUES(?,?,?,?)')
        .run(id, `${id}@example.test`, id, 'unused');
    const shared = await createLedger(store, owner, '공유');
    await joinLedger(store, member, (await createInvite(store, owner, shared)).token);

    const purchase: TransactionInput = {
      clientId: randomUUID(),
      merchant: '합성 카페',
      issuer: '시험카드',
      amount: 3000,
      currency: 'KRW',
      date: '2026-09-09',
      time: '12:00',
      kind: 'purchase',
      installments: 1,
      category: '카페',
      classification: 'confirmed',
      source: 'manual',
      sourceKey: null,
      refundOf: null,
    };
    const original = (
      await importTransactions(store, {
        accountId: owner,
        ledgerId: shared,
        transactions: [purchase],
      })
    )[0].transaction;
    const refund = (
      await importTransactions(store, {
        accountId: member,
        ledgerId: shared,
        transactions: [{ ...purchase, clientId: randomUUID() }],
      })
    )[0].transaction;
    const stored = await store.db
      .prepare('SELECT payload FROM transactions WHERE id=?')
      .get(refund.id);
    await store.db.prepare('UPDATE transactions SET payload=? WHERE id=?').run(
      JSON.stringify({
        ...JSON.parse(String(stored?.payload)),
        kind: 'refund',
        refundOf: original.id,
      }),
      refund.id,
    );

    expect(await accountDeletionImpact(store, owner)).toMatchObject({
      otherAuthorsLinkedRefunds: 1,
    });
    await expect(deleteAccount(store, owner, { [shared]: member })).rejects.toMatchObject({
      statusCode: 409,
    });

    await setTransactionHidden(store, {
      accountId: member,
      ledgerId: shared,
      transactionId: refund.id,
      hidden: true,
    });
    await expect(deleteAccount(store, owner, { [shared]: member })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(await listTransactions(store, member, shared)).toHaveLength(2);
  } finally {
    await store.close();
  }
});

it('rejects a missing account rather than presenting an empty deletion impact', async () => {
  const store = await openTestStore();

  try {
    await expect(accountDeletionImpact(store, 'missing')).rejects.toThrow(
      '계정을 찾을 수 없습니다.',
    );
  } finally {
    await store.close();
  }
});

/** A shared ledger where the member's transaction names the owner as payer, its payload then replaced. */
async function ledgerWithMemberPayload(storedPayload: (ownerId: string) => string) {
  const store = await openTestStore();
  const [owner, member] = [newAccountId(), newAccountId()];
  for (const id of [owner, member])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, id, 'unused');
  const shared = await createLedger(store, owner, '공유');
  await joinLedger(store, member, (await createInvite(store, owner, shared)).token);
  const [saved] = await importTransactions(store, {
    accountId: member,
    ledgerId: shared,
    transactions: [
      {
        clientId: randomUUID(),
        merchant: '합성 카페',
        issuer: '시험카드',
        amount: 3000,
        currency: 'KRW',
        date: '2026-09-09',
        time: '12:00',
        kind: 'purchase',
        installments: 1,
        category: '카페',
        classification: 'confirmed',
        source: 'manual',
        sourceKey: null,
        refundOf: null,
        payerId: owner,
      },
    ],
  });
  await store.db
    .prepare('UPDATE transactions SET payload=? WHERE id=?')
    .run(storedPayload(owner), saved.transaction.id);
  return { store, owner, member, shared, transactionId: saved.transaction.id };
}

it('counts and then deletes past another member row that no longer fits the transaction schema', async () => {
  const { store, owner, member, shared, transactionId } = await ledgerWithMemberPayload(ownerId =>
    JSON.stringify({ payerId: ownerId, consumerId: ownerId, amount: 'legacy' }),
  );

  try {
    expect(await accountDeletionImpact(store, owner)).toMatchObject({
      otherAuthorsPeopleReferences: 1,
    });
    await deleteAccount(store, owner, { [shared]: member });

    const stored = await store.db
      .prepare('SELECT payload FROM transactions WHERE id=?')
      .get(transactionId);
    expect(JSON.parse(String(stored?.payload))).toEqual({
      payerId: null,
      consumerId: null,
      amount: 'legacy',
    });
  } finally {
    await store.close();
  }
});

for (const [shape, storedPayload] of [
  ['not JSON', (ownerId: string) => `{"payerId":"${ownerId}"`],
  ['not an object', (ownerId: string) => JSON.stringify([ownerId])],
] as const)
  it(`refuses the preview and the deletion alike when another member's payload is ${shape}`, async () => {
    const { store, owner, member, shared } = await ledgerWithMemberPayload(storedPayload);

    try {
      const storedFault = 'A stored transactions row failed validation';
      await expect(accountDeletionImpact(store, owner)).rejects.toThrow(storedFault);
      await expect(deleteAccount(store, owner, { [shared]: member })).rejects.toThrow(storedFault);
      expect(await store.db.prepare('SELECT 1 FROM users WHERE id=?').get(owner)).toBeDefined();
    } finally {
      await store.close();
    }
  });
