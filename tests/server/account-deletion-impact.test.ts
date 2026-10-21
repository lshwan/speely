import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store';
import { accountDeletionImpact } from '../../server/account/account-deletion-impact';
import type { TransactionInput } from '../../domain/contracts';

it('counts each author separately and identifies shared ownership and people references without writing data', () => {
  const store = new Store();
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];

  try {
    for (const id of [a, b, c])
      store.db
        .prepare('INSERT INTO users VALUES(?,?,?,?)')
        .run(id, `${id}@example.test`, id, 'unused');

    const shared = store.createGroup(a, '공유').id,
      privateA = store.createGroup(a, '개인 A').id,
      privateB = store.createGroup(b, '개인 B').id;

    store.join(b, store.invite(a, shared).token);
    store.setConsent(a, true);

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

    store.import(a, shared, [row()]);
    store.import(a, privateA, [row()]);

    store.import(b, shared, [row({ merchant: '별도 합성 가게', payerId: a, consumerId: a })]);
    store.import(b, privateB, [row()]);

    const before = store.db.prepare('SELECT total_changes() AS n').get();

    expect(accountDeletionImpact(store, a)).toEqual({
      ownedTransactions: 2,
      ownedSharedTransactions: 1,
      ownedGroupsWithOtherMembers: 1,
      ownedGroupsWithoutOtherMembers: 1,
      otherAuthorsLinkedRefunds: 0,
      otherAuthorsPeopleReferences: 1,
      personalDashboards: 0,
      patternContributions: 2,
    });

    expect(accountDeletionImpact(store, b)).toMatchObject({
      ownedTransactions: 2,
      ownedSharedTransactions: 1,
      ownedGroupsWithOtherMembers: 0,
      ownedGroupsWithoutOtherMembers: 1,
      otherAuthorsPeopleReferences: 0,
      patternContributions: 0,
    });

    expect(Object.values(accountDeletionImpact(store, c))).toEqual(Array(8).fill(0));
    expect(store.db.prepare('SELECT total_changes() AS n').get()).toEqual(before);
    expect(store.transactions(b, shared)).toHaveLength(2);
  } finally {
    store.close();
  }
});

it('rejects a missing account rather than presenting an empty deletion impact', () => {
  const store = new Store();

  try {
    expect(() => accountDeletionImpact(store, 'missing')).toThrow('계정을 찾을 수 없습니다.');
  } finally {
    store.close();
  }
});
