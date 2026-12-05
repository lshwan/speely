import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { deleteAccount } from '../../server/account/account-deletion';
import {
  registerDeviceErasureKey,
  deletionReceiptCompleted,
} from '../../server/account/deletion-receipts';
import { dashboardSchema, type TransactionInput } from '../../domain/contracts';
import {
  createLedger,
  foreignKeyViolations,
  injectStorageFailure,
  newAccountId,
  openTestStore,
} from './test-store';
import { importTransactions, listTransactions } from '../../server/ledger/service';
import {
  createInvite,
  joinLedger,
  leaveLedger,
  listLedgers,
  requireLedgerMember,
} from '../../server/groups/service';
import { listDashboards, saveDashboard } from '../../server/diary/service';
import { setPatternConsent } from '../../server/account/service';

async function fixture() {
  const store = await openTestStore(),
    a = newAccountId(),
    b = newAccountId();

  for (const id of [a, b])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, id, 'unused');

  const group = await createLedger(store, a, '공유'),
    personal = await createLedger(store, a, '개인');

  await joinLedger(store, b, (await createInvite(store, a, group)).token);
  await setPatternConsent(store, a, true);

  const row = (merchant: string): TransactionInput => ({
    clientId: randomUUID(),
    merchant,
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
  });

  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [row('본인 가게')],
  });
  await importTransactions(store, {
    accountId: a,
    ledgerId: personal,
    transactions: [row('개인 가게')],
  });

  await importTransactions(store, {
    accountId: b,
    ledgerId: group,
    transactions: [{ ...row('가족 가게'), payerId: a, consumerId: a }],
  });
  await store.db
    .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
    .run('session-a', a, 'csrf', Date.now() + 10000);
  return { store, a, b, group, personal };
}

it('deletes owned spending and sessions atomically while preserving family spending and global AI cost', async () => {
  const { store, a, b, group, personal } = await fixture();

  try {
    await store.db.exec(
      'CREATE TABLE model_download_user_usage(user_id TEXT REFERENCES users(id) ON DELETE CASCADE,month TEXT,reserved_bytes INTEGER)',
    );
    await store.db.prepare('INSERT INTO category_usage VALUES(?,?,?)').run(a, '2026-09-09', 9);
    await store.db
      .prepare('INSERT INTO model_download_user_usage VALUES(?,?,?)')
      .run(a, '2026-09', 1234);
    const before = (await listTransactions(store, b, group)).find(t => t.ownerId === b)!;
    expect(await deleteAccount(store, a, { [group]: b })).toEqual({ deletedTransactions: 2 });
    expect(await listTransactions(store, b, group)).toEqual([
      { ...before, payerId: null, consumerId: null, revision: before.revision + 1 },
    ]);
    expect(await listLedgers(store, b)).toEqual([{ id: group, name: '공유', ownerId: b }]);
    expect(await store.db.prepare('SELECT 1 FROM groups WHERE id=?').get(personal)).toBeUndefined();

    for (const table of [
      'sessions',
      'consents',
      'consent_events',
      'pattern_contributions',
      'model_download_user_usage',
    ])
      expect((await store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get())?.n).toBe(0);

    expect(await store.db.prepare('SELECT 1 FROM users WHERE id=?').get(a)).toBeUndefined();
    expect(await store.db.prepare('SELECT * FROM category_usage').all()).toEqual([
      { user_id: 'deleted-accounts', day: '2026-09-09', requests: 9 },
    ]);
    expect(await foreignKeyViolations(store.db)).toEqual([]);
    await expect(requireLedgerMember(store, a, group)).rejects.toThrow();
    await expect(deleteAccount(store, a)).rejects.toThrow('계정을 찾을 수 없습니다.');
  } finally {
    await store.close();
  }
});

it('clears every row naming the account in each table it owns, even rows no cascade reaches', async () => {
  const { store, a: departingId, b: successorId, group } = await fixture();

  try {
    const familyTransaction = (await listTransactions(store, successorId, group)).find(
      transaction => transaction.ownerId === successorId,
    );
    if (!familyTransaction) throw new Error('fixture lacks the family transaction');

    await store.db
      .prepare('INSERT INTO pattern_contributions VALUES(?,?,?)')
      .run(familyTransaction.id, departingId, 'bucket');
    await store.db
      .prepare('INSERT INTO transaction_aliases VALUES(?,?,?,?,?,?)')
      .run(departingId, randomUUID(), group, null, familyTransaction.id, 'fingerprint');
    await store.db
      .prepare('INSERT INTO rules VALUES(?,?,?,?)')
      .run(randomUUID(), group, departingId, '{}');
    await store.db
      .prepare('INSERT INTO dashboards VALUES(?,?,?,?,?)')
      .run(randomUUID(), departingId, group, 1, '{}');
    await createInvite(store, departingId, group);

    const ownedColumns = [
      ['pattern_contributions', 'user_id'],
      ['transaction_aliases', 'owner_id'],
      ['transactions', 'owner_id'],
      ['rules', 'owner_id'],
      ['dashboards', 'user_id'],
      ['consent_events', 'user_id'],
      ['consents', 'user_id'],
      ['sessions', 'user_id'],
      ['invites', 'created_by'],
      ['members', 'user_id'],
    ];

    const countRowsNamingAccount = async (table: string, column: string) =>
      Number(
        (
          await store.db
            .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column}=?`)
            .get(departingId)
        )?.n,
      );

    for (const [table, column] of ownedColumns)
      expect(await countRowsNamingAccount(table, column), table).toBeGreaterThan(0);

    await deleteAccount(store, departingId, { [group]: successorId });

    for (const [table, column] of ownedColumns)
      expect(await countRowsNamingAccount(table, column), table).toBe(0);
  } finally {
    await store.close();
  }
});

it('rejects missing, self and non-member successors without changing the ledger', async () => {
  const { store, a, b, group } = await fixture();

  try {
    const before = await listTransactions(store, b, group);

    for (const successors of [{}, { [group]: a }, { [group]: randomUUID() }])
      await expect(deleteAccount(store, a, successors)).rejects.toThrow('참여자를 선택');

    expect(await listTransactions(store, b, group)).toEqual(before);
    expect((await listLedgers(store, a)).find(g => g.id === group)?.ownerId).toBe(a);
  } finally {
    await store.close();
  }
});

it('rolls back ownership, transactions and sessions when the final account delete fails', async () => {
  const { store, a, b, group } = await fixture();

  try {
    const before = await listTransactions(store, b, group);
    await injectStorageFailure(store.db, {
      name: 'simulate_failure',
      before: 'DELETE',
      table: 'users',
      message: 'injected deletion failure',
    });
    await expect(deleteAccount(store, a, { [group]: b })).rejects.toThrow(
      'injected deletion failure',
    );
    expect(await listTransactions(store, b, group)).toEqual(before);
    expect((await listLedgers(store, a)).find(g => g.id === group)?.ownerId).toBe(a);
    expect((await store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get())?.n).toBe(1);
    expect(
      (await store.db.prepare('SELECT COUNT(*) AS n FROM pattern_contributions').get())?.n,
    ).toBe(2);
  } finally {
    await store.close();
  }
});

it('preserves a departed member’s records even when no other members remain', async () => {
  const { store, a, b, group } = await fixture();

  try {
    await leaveLedger(store, b, group);
    await expect(deleteAccount(store, a)).rejects.toThrow('다른 작성자의 자료');
    expect(await listTransactions(store, a, group)).toHaveLength(2);
  } finally {
    await store.close();
  }
});

it('records device-erasure completion on a store opened without the HTTP app', async () => {
  const { store, a: owner, b: successor, group } = await fixture();

  try {
    const receiptToken = 'a'.repeat(64);
    await registerDeviceErasureKey(store, owner, receiptToken);
    await deleteAccount(store, owner, { [group]: successor });
    expect(await deletionReceiptCompleted(store, receiptToken)).toBe(true);
  } finally {
    await store.close();
  }
});

it('clears a deleted member from the remaining members’ dashboards, so they can still save them', async () => {
  const { store, a: departing, b: remaining, group } = await fixture();

  try {
    const dashboardId = randomUUID();

    const query = {
      period: 'all' as const,
      ownerId: departing,
      payerId: departing,
      consumerId: departing,
      category: null,
      merchant: null,
    };

    await saveDashboard(
      store,
      { accountId: remaining, ledgerId: group, dashboardId, revision: 0 },
      {
        version: 1,
        title: '함께 보는 화면',
        theme: 'paper',
        font: 'sans',
        widgets: [
          {
            id: randomUUID(),
            kind: 'total',
            title: '이번 달',
            query,
            width: 'full',
            color: '#ffffff',
            rotation: 0,
            content: '',
            budget: null,
          },
        ],
      },
    );

    await deleteAccount(store, departing, { [group]: remaining });
    const [saved] = await listDashboards(store, remaining, group);
    expect(saved.revision).toBe(2);
    expect(dashboardSchema.parse(saved.document).widgets[0].query).toEqual({
      ...query,
      ownerId: null,
      payerId: null,
      consumerId: null,
    });
    expect(
      (
        await saveDashboard(
          store,
          { accountId: remaining, ledgerId: group, dashboardId, revision: saved.revision },
          saved.document,
        )
      ).revision,
    ).toBe(3);
  } finally {
    await store.close();
  }
});

it('deletes an account whose ledger holds text with NUL and unpaired surrogate characters', async () => {
  const { store, a: departing, b: remaining, group } = await fixture();

  try {
    const unusual = (merchant: string): TransactionInput => ({
      clientId: randomUUID(),
      merchant,
      issuer: '시험카드',
      amount: 1500,
      currency: 'KRW',
      date: '2026-09-10',
      time: '09:00',
      kind: 'purchase',
      installments: 1,
      category: '카페',
      classification: 'confirmed',
      source: 'manual',
      sourceKey: null,
      refundOf: null,
    });
    await importTransactions(store, {
      accountId: departing,
      ledgerId: group,
      transactions: [unusual('널\u0000가게')],
    });
    await importTransactions(store, {
      accountId: remaining,
      ledgerId: group,
      transactions: [
        { ...unusual('짝 없는 \ud800 가게'), payerId: departing, consumerId: remaining },
      ],
    });

    expect(await deleteAccount(store, departing, { [group]: remaining })).toEqual({
      deletedTransactions: 3,
    });
    expect(
      (await listTransactions(store, remaining, group)).map(transaction => [
        transaction.merchant,
        transaction.payerId,
        transaction.consumerId,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['가족 가게', null, null],
        ['짝 없는 \ud800 가게', null, remaining],
      ]),
    );
  } finally {
    await store.close();
  }
});
