import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store';
import { deleteAccount } from '../../server/account/account-deletion';
import {
  registerDeviceErasureKey,
  deletionReceiptCompleted,
} from '../../server/account/deletion-receipts';
import type { TransactionInput } from '../../domain/contracts';

function fixture() {
  const store = new Store(),
    a = randomUUID(),
    b = randomUUID();

  for (const id of [a, b])
    store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, id, 'unused');

  const group = store.createGroup(a, '공유').id,
    personal = store.createGroup(a, '개인').id;

  store.join(b, store.invite(a, group).token);
  store.setConsent(a, true);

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

  store.import(a, group, [row('본인 가게')]);
  store.import(a, personal, [row('개인 가게')]);

  store.import(b, group, [{ ...row('가족 가게'), payerId: a, consumerId: a }]);
  store.db
    .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
    .run('session-a', a, 'csrf', Date.now() + 10000);
  return { store, a, b, group, personal };
}

it('deletes owned spending and sessions atomically while preserving family spending and global AI cost', () => {
  const { store, a, b, group, personal } = fixture();

  try {
    store.db.exec(
      'CREATE TABLE model_download_user_usage(user_id TEXT REFERENCES users(id) ON DELETE CASCADE,month TEXT,reserved_bytes INTEGER)',
    );
    store.db.prepare('INSERT INTO category_usage VALUES(?,?,?)').run(a, '2026-09-09', 9);
    store.db.prepare('INSERT INTO ai_usage VALUES(?,?,?)').run(a, '2026-09-09', 7);
    store.db.prepare('INSERT INTO ai_usage VALUES(?,?,?)').run('deleted-accounts', '2026-09-09', 4);
    store.db.prepare('INSERT INTO model_download_user_usage VALUES(?,?,?)').run(a, '2026-09', 1234);
    const before = store.transactions(b, group).find(t => t.ownerId === b)!;
    expect(deleteAccount(store, a, { [group]: b })).toEqual({ deletedTransactions: 2 });
    expect(store.transactions(b, group)).toEqual([
      { ...before, payerId: null, consumerId: null, revision: before.revision + 1 },
    ]);
    expect(store.groups(b)).toEqual([{ id: group, name: '공유', ownerId: b }]);
    expect(store.db.prepare('SELECT 1 FROM groups WHERE id=?').get(personal)).toBeUndefined();

    for (const table of [
      'sessions',
      'consents',
      'consent_events',
      'pattern_contributions',
      'model_download_user_usage',
    ])
      expect(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n).toBe(0);

    expect(store.db.prepare('SELECT 1 FROM users WHERE id=?').get(a)).toBeUndefined();
    expect(store.db.prepare('SELECT * FROM ai_usage').all()).toEqual([
      { user_id: 'deleted-accounts', day: '2026-09-09', requests: 11 },
    ]);
    expect(store.db.prepare('SELECT * FROM category_usage').all()).toEqual([
      { user_id: 'deleted-accounts', day: '2026-09-09', requests: 9 },
    ]);
    expect(store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(() => store.member(a, group)).toThrow();
    expect(() => deleteAccount(store, a)).toThrow('계정을 찾을 수 없습니다.');
  } finally {
    store.close();
  }
});

it('rejects missing, self and non-member successors without changing the ledger', () => {
  const { store, a, b, group } = fixture();

  try {
    const before = store.transactions(b, group);

    for (const successors of [{}, { [group]: a }, { [group]: randomUUID() }])
      expect(() => deleteAccount(store, a, successors)).toThrow('참여자를 선택');

    expect(store.transactions(b, group)).toEqual(before);
    expect(store.groups(a).find(g => g.id === group)?.ownerId).toBe(a);
  } finally {
    store.close();
  }
});

it('rolls back ownership, transactions and sessions when the final account delete fails', () => {
  const { store, a, b, group } = fixture();

  try {
    const before = store.transactions(b, group);
    store.db.exec(
      "CREATE TRIGGER simulate_failure BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'injected deletion failure'); END",
    );
    expect(() => deleteAccount(store, a, { [group]: b })).toThrow('injected deletion failure');
    expect(store.transactions(b, group)).toEqual(before);
    expect(store.groups(a).find(g => g.id === group)?.ownerId).toBe(a);
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n).toBe(1);
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM pattern_contributions').get()?.n).toBe(2);
  } finally {
    store.close();
  }
});

it('preserves a departed member’s records even when no other members remain', () => {
  const { store, a, b, group } = fixture();

  try {
    store.leave(b, group);
    expect(() => deleteAccount(store, a)).toThrow('다른 작성자의 자료');
    expect(store.transactions(a, group)).toHaveLength(2);
  } finally {
    store.close();
  }
});

it('records device-erasure completion on a store opened without the HTTP app', () => {
  const { store, a: owner, b: successor, group } = fixture();

  try {
    const receiptToken = 'a'.repeat(64);
    registerDeviceErasureKey(store, owner, receiptToken);
    deleteAccount(store, owner, { [group]: successor });
    expect(deletionReceiptCompleted(store, receiptToken)).toBe(true);
  } finally {
    store.close();
  }
});

it('clears a deleted member from the remaining members’ dashboards, so they can still save them', () => {
  const { store, a: departing, b: remaining, group } = fixture();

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

    store.saveDashboard(remaining, group, dashboardId, 0, {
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
    });

    deleteAccount(store, departing, { [group]: remaining });
    const [saved] = store.dashboards(remaining, group);
    expect(saved.revision).toBe(2);
    expect(saved.document.widgets[0].query).toEqual({
      ...query,
      ownerId: null,
      payerId: null,
      consumerId: null,
    });
    expect(
      store.saveDashboard(remaining, group, dashboardId, saved.revision, saved.document).revision,
    ).toBe(3);
  } finally {
    store.close();
  }
});
