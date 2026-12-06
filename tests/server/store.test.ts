import { randomUUID } from 'node:crypto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { Store } from '../../server/store';
import { DuplicateReviewError } from '../../server/api-errors';
import { selectShares, shareTransactions } from '../../domain/ledger';
import {
  dashboardSchema,
  type Dashboard,
  type LedgerQuery,
  type TransactionInput,
} from '../../domain/contracts';
import { createLedger, newAccountId, openTestStore } from './test-store';
import {
  addRule,
  confirmTransaction,
  deleteRule,
  importTransactions,
  listRules,
  listTransactions,
  updateTransactionPeople,
} from '../../server/ledger/service';
import type { DuplicateResolution } from '../../domain/duplicates';
import type { AccountId, LedgerId } from '../../server/ids';
import {
  cancelInvite,
  createInvite,
  joinLedger,
  leaveLedger,
  listLedgerMembers,
} from '../../server/groups/service';
import { listDashboards, saveDashboard } from '../../server/diary/service';
import { setPatternConsent } from '../../server/account/service';

let store: Store;

let a: AccountId;

let b: AccountId;

let c: AccountId;

let group: LedgerId;

beforeEach(async () => {
  store = await openTestStore();
  [a, b, c] = [newAccountId(), newAccountId(), newAccountId()];

  for (const id of [a, b, c])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '테스트', 'unused');

  group = await createLedger(store, a, '우리집');
  await joinLedger(store, b, (await createInvite(store, a, group)).token);
});

afterEach(() => store.close());

const input = (changes: Partial<TransactionInput> = {}): TransactionInput => ({
  clientId: randomUUID(),
  merchant: '테스트카페',
  issuer: '삼성',
  amount: 5000,
  currency: 'KRW',
  date: '2026-09-08',
  time: '12:00',
  kind: 'purchase',
  installments: 1,
  category: '카페',
  classification: 'suggested',
  source: 'paste',
  sourceKey: null,
  refundOf: null,
  ...changes,
});

it('isolates groups from unauthorized reads, imports, invites and rules', async () => {
  await expect(listTransactions(store, c, group)).rejects.toThrow();
  await expect(
    importTransactions(store, { accountId: c, ledgerId: group, transactions: [input()] }),
  ).rejects.toThrow();
  await expect(createInvite(store, c, group)).rejects.toThrow();
  await expect(listRules(store, c, group)).rejects.toThrow();
});

it('shares authorized data but allows only the owner to confirm a transaction', async () => {
  const t = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [input()] })
  )[0].transaction;
  expect(await listTransactions(store, b, group)).toHaveLength(1);
  await expect(
    confirmTransaction(store, {
      accountId: b,
      ledgerId: group,
      transactionId: t.id,
      revision: 1,
      category: '식비',
    }),
  ).rejects.toThrow();
  expect(
    (
      await confirmTransaction(store, {
        accountId: a,
        ledgerId: group,
        transactionId: t.id,
        revision: 1,
        category: '식비',
      })
    ).revision,
  ).toBe(2);
  await expect(
    confirmTransaction(store, {
      accountId: a,
      ledgerId: group,
      transactionId: t.id,
      revision: 1,
      category: '쇼핑',
    }),
  ).rejects.toThrow();
});

it('replays idempotently and preserves separate identical purchases', async () => {
  const t = input();
  await importTransactions(store, { accountId: a, ledgerId: group, transactions: [t] });

  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [t] }))[0]
      .duplicate,
  ).toBe(true);
  const separate = { ...t, clientId: randomUUID() };
  await expect(
    importTransactions(store, { accountId: a, ledgerId: group, transactions: [separate] }),
  ).rejects.toThrow(DuplicateReviewError);
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [separate],
    resolutions: [{ clientId: separate.clientId, action: 'separate' }],
  });
  expect(await listTransactions(store, a, group)).toHaveLength(2);
});

it('deduplicates stable source IDs only within the correct owner and group', async () => {
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [input({ sourceKey: 'a'.repeat(64) })],
  });
  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [input({ sourceKey: 'a'.repeat(64) })],
      })
    )[0].duplicate,
  ).toBe(true);
  expect(
    (
      await importTransactions(store, {
        accountId: b,
        ledgerId: group,
        transactions: [input({ sourceKey: 'a'.repeat(64) })],
      })
    )[0].duplicate,
  ).toBe(false);
});

it('rejects reused request identifiers with changed amounts without losing a batch', async () => {
  const row = input();
  const saved = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [row] })
  )[0].transaction;

  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ amount: 9000 }), { ...row, amount: 7000 }],
    }),
  ).rejects.toThrow();
  expect(await listTransactions(store, a, group)).toHaveLength(1);
  await confirmTransaction(store, {
    accountId: a,
    ledgerId: group,
    transactionId: saved.id,
    revision: 1,
    category: '식비',
  });
  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [row] }))[0]
      .transaction.category,
  ).toBe('식비');
});

it('rejects over-refunds and rolls back a whole failed import', async () => {
  const original = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [input()] })
  )[0].transaction;
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [input({ amount: 2000, kind: 'refund', refundOf: original.id })],
  });
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [
        input({ amount: 9000 }),
        input({ amount: 4000, kind: 'refund', refundOf: original.id }),
      ],
    }),
  ).rejects.toThrow();
  expect(await listTransactions(store, a, group)).toHaveLength(2);
});

it('rejects single-use invite replay and revokes departing member access', async () => {
  const token = (await createInvite(store, b, group)).token;
  await leaveLedger(store, b, group);
  await expect(joinLedger(store, c, token)).rejects.toThrow();
  await expect(listTransactions(store, b, group)).rejects.toThrow();
  const second = (await createInvite(store, a, group)).token;
  await joinLedger(store, c, second);
  await expect(joinLedger(store, b, second)).rejects.toThrow();
});

function commitBeforeNextTransaction(concurrentChange: () => Promise<unknown>) {
  const atomic = store.atomic.bind(store);

  vi.spyOn(store, 'atomic').mockImplementationOnce(async operation => {
    await concurrentChange();
    return atomic(operation);
  });
}

it('refuses to let a member leave a group handed to them while they were leaving', async () => {
  commitBeforeNextTransaction(() =>
    store.db.prepare('UPDATE groups SET owner_id=? WHERE id=?').run(b, group),
  );

  await expect(leaveLedger(store, b, group)).rejects.toThrow('가계부 소유자는 탈퇴할 수 없습니다.');
  expect((await listLedgerMembers(store, b, group)).map(member => member.id)).toContain(b);
});

it('reports a group removed while its member was leaving as not found', async () => {
  commitBeforeNextTransaction(async () => {
    await store.db.prepare('DELETE FROM members WHERE group_id=?').run(group);
    await store.db.prepare('DELETE FROM invites WHERE group_id=?').run(group);
    await store.db.prepare('DELETE FROM groups WHERE id=?').run(group);
  });

  await expect(leaveLedger(store, b, group)).rejects.toThrow('가계부를 찾을 수 없습니다.');
});

const removeMember = (memberId: string) => async () =>
  store.db.prepare('DELETE FROM members WHERE user_id=? AND group_id=?').run(memberId, group);

it.each([
  { name: 'invite', prepare: async () => () => createInvite(store, b, group) },
  {
    name: 'cancelInvite',
    prepare: async () => {
      const { id } = await createInvite(store, b, group);
      return () =>
        cancelInvite(store, {
          accountId: b,
          ledgerId: group,
          invite: { type: 'id', inviteId: id },
        });
    },
  },
  {
    name: 'deleteRule',
    prepare: async () => {
      const { id } = await addRule(store, {
        accountId: b,
        ledgerId: group,
        rule: {
          merchantContains: '카페',
          maxAmount: null,
          startHour: null,
          endHour: null,
          category: '카페',
        },
      });
      return () => deleteRule(store, { accountId: b, ledgerId: group, ruleId: id });
    },
  },
  {
    name: 'updatePeople',
    prepare: async () => {
      const [{ transaction }] = await importTransactions(store, {
        accountId: b,
        ledgerId: group,
        transactions: [input()],
      });
      return () =>
        updateTransactionPeople(store, {
          accountId: b,
          ledgerId: group,
          transactionId: transaction.id,
          revision: transaction.revision,
          people: {
            payerId: null,
            consumerId: null,
          },
        });
    },
  },
])('refuses $name by a member removed just before its transaction', async ({ prepare }) => {
  const operation = await prepare();
  commitBeforeNextTransaction(removeMember(b));

  await expect(operation()).rejects.toThrow('가계부를 찾을 수 없습니다.');
});

it.each([
  { offset: -1, allowed: true },
  { offset: 0, allowed: false },
  { offset: 1, allowed: false },
])(
  'enforces invitation expiry at the 24-hour boundary ($offset ms)',
  async ({ offset, allowed }) => {
    const now = Date.UTC(2026, 8, 8, 12);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);

    try {
      const invite = await createInvite(store, a, group);
      expect(invite.expiresAt).toBe(now + 24 * 60 * 60 * 1000);
      expect(JSON.stringify(await store.db.prepare('SELECT * FROM invites').all())).not.toContain(
        invite.token,
      );
      clock.mockReturnValue(now + 24 * 60 * 60 * 1000 + offset);

      if (allowed) {
        await joinLedger(store, c, invite.token);
        expect(await listLedgerMembers(store, a, group)).toHaveLength(3);
      } else {
        await expect(joinLedger(store, c, invite.token)).rejects.toThrow('만료');
        expect(await listLedgerMembers(store, a, group)).toHaveLength(2);
      }
    } finally {
      clock.mockRestore();
    }
  },
);

it('contributes only consented, confirmed records and purges on withdrawal', async () => {
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [input({ classification: 'confirmed' })],
  });
  expect(await store.db.prepare('SELECT * FROM pattern_contributions').all()).toHaveLength(0);
  await setPatternConsent(store, a, true);
  const pending = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ amount: 6000 })],
    })
  )[0].transaction;
  expect(await store.db.prepare('SELECT * FROM pattern_contributions').all()).toHaveLength(0);
  await confirmTransaction(store, {
    accountId: a,
    ledgerId: group,
    transactionId: pending.id,
    revision: 1,
    category: '카페',
  });
  const rows = await store.db.prepare('SELECT * FROM pattern_contributions').all();
  expect(rows).toHaveLength(1);
  expect(String(rows[0].bucket)).not.toContain('테스트카페');
  await setPatternConsent(store, a, false);
  expect(await store.db.prepare('SELECT * FROM pattern_contributions').all()).toHaveLength(0);
  expect(await listTransactions(store, a, group)).toHaveLength(2);
});

it('keeps personal dashboards private and checks optimistic revisions', async () => {
  const doc = {
    version: 1,
    title: '나의 가계부',
    theme: 'paper',
    font: 'sans',
    widgets: [
      {
        id: randomUUID(),
        kind: 'total',
        title: '이번 달',
        query: { period: 'this-month', ownerId: null, category: null, merchant: null },
        width: 'full',
        color: '#ffffff',
        rotation: 0,
        content: '',
        budget: null,
      },
    ],
  };

  const id = randomUUID();
  await saveDashboard(store, { accountId: a, ledgerId: group, dashboardId: id, revision: 0 }, doc);
  expect(await listDashboards(store, b, group)).toHaveLength(0);
  await expect(
    saveDashboard(store, { accountId: b, ledgerId: group, dashboardId: id, revision: 1 }, doc),
  ).rejects.toThrow();
  expect(
    (
      await saveDashboard(
        store,
        { accountId: a, ledgerId: group, dashboardId: id, revision: 0 },
        doc,
      )
    ).revision,
  ).toBe(1);
  expect(await listDashboards(store, a, group)).toHaveLength(1);
  await expect(
    saveDashboard(
      store,
      { accountId: a, ledgerId: group, dashboardId: id, revision: 0 },
      { ...doc, title: '다른 변경' },
    ),
  ).rejects.toThrow();
  expect(
    (
      await saveDashboard(
        store,
        { accountId: a, ledgerId: group, dashboardId: id, revision: 1 },
        { ...doc, title: '다음 변경' },
      )
    ).revision,
  ).toBe(2);
  await expect(
    saveDashboard(store, { accountId: a, ledgerId: group, dashboardId: id, revision: 0 }, doc),
  ).rejects.toThrow();
  doc.widgets[0].query.ownerId = c as never;
  await expect(
    saveDashboard(store, { accountId: a, ledgerId: group, dashboardId: id, revision: 1 }, doc),
  ).rejects.toThrow();
});

it('rejects linking a refund to another member purchase or linking a purchase as a refund', async () => {
  const original = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [input()] })
  )[0].transaction;
  await expect(
    importTransactions(store, {
      accountId: b,
      ledgerId: group,
      transactions: [input({ kind: 'refund', refundOf: original.id })],
    }),
  ).rejects.toThrow();
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ kind: 'purchase', refundOf: original.id })],
    }),
  ).rejects.toThrow();
  expect(await listTransactions(store, a, group)).toHaveLength(1);
});

it('links cross-source aliases without double counting, and validates retry contents', async () => {
  await setPatternConsent(store, a, true);
  const original = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ source: 'sms', classification: 'confirmed' })],
    })
  )[0].transaction;
  const file = input({
    source: 'file',
    sourceKey: 'f'.repeat(64),
    merchant: '카페 카드사 표',
    time: null,
  });
  await expect(
    importTransactions(store, { accountId: a, ledgerId: group, transactions: [file] }),
  ).rejects.toThrow(DuplicateReviewError);
  const resolution: DuplicateResolution = {
    clientId: file.clientId,
    action: 'same',
    target: { type: 'existing', id: original.id },
  };
  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [file],
        resolutions: [resolution],
      })
    )[0],
  ).toMatchObject({
    duplicate: true,
    transaction: { id: original.id },
  });
  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [{ ...file, clientId: randomUUID() }],
      })
    )[0].transaction.id,
  ).toBe(original.id);
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [{ ...file, amount: 7000 }],
    }),
  ).rejects.toThrow();
  expect(await listTransactions(store, a, group)).toHaveLength(1);
  expect(await store.db.prepare('SELECT * FROM pattern_contributions').all()).toHaveLength(1);
});

it('reviews a whole batch before writing and links earlier incoming records', async () => {
  const first = input({ source: 'sms' }),
    second = input({ source: 'file', merchant: '다른 표기' });

  await expect(
    importTransactions(store, { accountId: a, ledgerId: group, transactions: [first, second] }),
  ).rejects.toThrow(DuplicateReviewError);
  expect(await listTransactions(store, a, group)).toHaveLength(0);
  const result = await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [first, second],
    resolutions: [
      {
        clientId: second.clientId,
        action: 'same',
        target: { type: 'incoming', id: first.clientId },
      },
    ],
  });
  expect(result.map(r => r.duplicate)).toEqual([false, true]);
  expect(result[0].transaction.id).toBe(result[1].transaction.id);
  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [second] }))[0]
      .duplicate,
  ).toBe(true);
});

it('never offers another owner as a duplicate and rejects forged merge targets', async () => {
  const other = (
    await importTransactions(store, { accountId: b, ledgerId: group, transactions: [input()] })
  )[0].transaction;
  const own = input();
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [own],
      resolutions: [
        { clientId: own.clientId, action: 'same', target: { type: 'existing', id: other.id } },
      ],
    }),
  ).rejects.toThrow();
  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [own] }))[0]
      .duplicate,
  ).toBe(false);
  const otherGroup = await createLedger(store, a, '별도');
  const next = input();
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: otherGroup,
      transactions: [next],
      resolutions: [
        { clientId: next.clientId, action: 'same', target: { type: 'existing', id: other.id } },
      ],
    }),
  ).rejects.toThrow();
});

it('rolls back an alias if a later refund fails validation', async () => {
  const original = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [input()] })
  )[0].transaction;
  const alias = input({ source: 'file' });
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [alias, input({ kind: 'refund', amount: 6000, refundOf: original.id })],
      resolutions: [
        { clientId: alias.clientId, action: 'same', target: { type: 'existing', id: original.id } },
      ],
    }),
  ).rejects.toThrow('환불액');
  expect(await store.db.prepare('SELECT * FROM transaction_aliases').all()).toHaveLength(0);
  expect(await listTransactions(store, a, group)).toHaveLength(1);
});

it('deduplicates identical source keys within a batch but rejects changed source payloads', async () => {
  const first = input({ sourceKey: 'c'.repeat(64) }),
    second = { ...first, clientId: randomUUID() };

  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [first, second],
      })
    ).map(r => r.duplicate),
  ).toEqual([false, true]);

  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [
        { ...first, sourceKey: 'd'.repeat(64), clientId: randomUUID() },
        { ...second, sourceKey: 'd'.repeat(64), amount: 6000 },
      ],
    }),
  ).rejects.toThrow();

  expect(await listTransactions(store, a, group)).toHaveLength(1);
});

async function patternDonor(category: TransactionInput['category'] = '카페', enabled = true) {
  const id = newAccountId();
  await store.db
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run(id, `${id}@example.test`, '기여자', 'unused');

  const own = await createLedger(store, id, '별도 원장');
  if (enabled) await setPatternConsent(store, id, true);

  const row = (
    await importTransactions(store, {
      accountId: id,
      ledgerId: own,
      transactions: [input({ category, classification: 'confirmed' })],
    })
  )[0].transaction;
  return { id, group: own, row };
}

it('offers only a suppressed community hint, without changing ledger classification, and removes it after withdrawal', async () => {
  const target = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ category: '기타' })],
    })
  )[0].transaction;
  const donors = [];
  for (let i = 0; i < 9; i++) donors.push(await patternDonor());
  expect((await listTransactions(store, a, group))[0].patternSuggestion).toBeUndefined();

  const tenth = await patternDonor();
  donors.push(tenth);

  const hinted = (await listTransactions(store, a, group))[0];
  expect(hinted.patternSuggestion).toEqual({ category: '카페' });

  expect(hinted.category).toBe('기타');
  expect(hinted.classification).toBe('suggested');

  expect((await listTransactions(store, b, group))[0].patternSuggestion).toBeUndefined();
  await expect(listTransactions(store, c, group)).rejects.toThrow();
  const persisted = JSON.parse(
    String(
      (await store.db.prepare('SELECT payload FROM transactions WHERE id=?').get(target.id))!
        .payload,
    ),
  );
  expect(persisted.patternSuggestion).toBeUndefined();
  await setPatternConsent(store, tenth.id, false);
  expect((await listTransactions(store, a, group))[0].patternSuggestion).toBeUndefined();
  await setPatternConsent(store, tenth.id, true); // No historical backfill.
  expect((await listTransactions(store, a, group))[0].patternSuggestion).toBeUndefined();

  const confirmed = await confirmTransaction(store, {
    accountId: a,
    ledgerId: group,
    transactionId: target.id,
    revision: 1,
    category: '쇼핑',
  });
  expect(confirmed.category).toBe('쇼핑');
});

it('community hints reject one-account volume, household contributions, unconfirmed rows and conflicting cohorts', async () => {
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [input({ category: '기타' })],
  });
  const prolific = await patternDonor();

  for (let i = 0; i < 12; i++)
    await importTransactions(store, {
      accountId: prolific.id,
      ledgerId: prolific.group,
      transactions: [
        input({ date: `2026-08-${String(i + 1).padStart(2, '0')}`, classification: 'confirmed' }),
      ],
    });

  expect((await listTransactions(store, a, group))[0].patternSuggestion).toBeUndefined();
  for (let i = 0; i < 8; i++) await patternDonor();

  const household = await patternDonor();
  await joinLedger(store, household.id, (await createInvite(store, a, group)).token);

  await patternDonor('카페', false);

  const pending = await patternDonor('카페', false);
  await setPatternConsent(store, pending.id, true);

  await importTransactions(store, {
    accountId: pending.id,
    ledgerId: pending.group,
    transactions: [input({ date: '2026-08-01' })],
  });
  expect((await listTransactions(store, a, group))[0].patternSuggestion).toBeUndefined();

  await patternDonor();
  expect((await listTransactions(store, a, group))[0].patternSuggestion).toEqual({
    category: '카페',
  });

  for (let i = 0; i < 3; i++) await patternDonor('식비');
  expect((await listTransactions(store, a, group))[0].patternSuggestion).toBeUndefined();
});

it('keeps recorder distinct from payer and consumer and protects person edits', async () => {
  const row = input({ payerId: b, consumerId: b });
  const saved = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [row] })
  )[0].transaction;

  expect(saved.ownerId).toBe(a);
  expect(saved.consumerId).toBe(b);

  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ amount: 5700, consumerId: c })],
    }),
  ).rejects.toThrow();
  await expect(
    updateTransactionPeople(store, {
      accountId: b,
      ledgerId: group,
      transactionId: saved.id,
      revision: 1,
      people: { consumerId: a },
    }),
  ).rejects.toThrow();
  const changed = await updateTransactionPeople(store, {
    accountId: a,
    ledgerId: group,
    transactionId: saved.id,
    revision: 1,
    people: { payerId: a, consumerId: null },
  });

  expect(changed.classification).toBe('suggested');
  expect(changed.consumerId).toBeNull();

  await expect(
    updateTransactionPeople(store, {
      accountId: a,
      ledgerId: group,
      transactionId: saved.id,
      revision: 1,
      people: { consumerId: b },
    }),
  ).rejects.toThrow();
  await expect(
    updateTransactionPeople(store, {
      accountId: a,
      ledgerId: group,
      transactionId: saved.id,
      revision: 2,
      people: { consumerId: c },
    }),
  ).rejects.toThrow();
  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [row] }))[0]
      .transaction.consumerId,
  ).toBeNull();
  expect(await listTransactions(store, a, group)).toHaveLength(1);
});

it('linked refunds follow original person corrections without changing refund amounts', async () => {
  const purchase = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ payerId: a, consumerId: b })],
    })
  )[0].transaction;
  const refund = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [
        input({ kind: 'refund', amount: 1000, refundOf: purchase.id, payerId: b, consumerId: a }),
      ],
    })
  )[0].transaction;
  expect(refund.consumerId).toBe(b);
  await expect(
    updateTransactionPeople(store, {
      accountId: a,
      ledgerId: group,
      transactionId: refund.id,
      revision: 1,
      people: { consumerId: a },
    }),
  ).rejects.toThrow('원 결제');
  await updateTransactionPeople(store, {
    accountId: a,
    ledgerId: group,
    transactionId: purchase.id,
    revision: 1,
    people: { consumerId: a, payerId: b },
  });

  const rows = await listTransactions(store, a, group);
  expect(rows.find(t => t.id === refund.id)).toMatchObject({
    consumerId: a,
    payerId: b,
    amount: 1000,
  });
});

const dashboardFiltering = (...queries: LedgerQuery[]): Dashboard => ({
  version: 1,
  title: '함께 보는 화면',
  theme: 'paper',
  font: 'sans',
  widgets: queries.map(query => ({
    id: randomUUID(),
    kind: 'total',
    title: '이번 달',
    query,
    width: 'full',
    color: '#ffffff',
    rotation: 0,
    content: '',
    budget: null,
  })),
});

const periodAll: LedgerQuery = { period: 'all', ownerId: null, category: null, merchant: null };

it('clears a member who leaves from the others’ dashboards and transactions, so saving and querying keep working', async () => {
  const dashboardId = randomUUID();

  await saveDashboard(
    store,
    { accountId: a, ledgerId: group, dashboardId, revision: 0 },
    dashboardFiltering(
      { ...periodAll, ownerId: b },
      { ...periodAll, payerId: b, consumerId: b },
      { ...periodAll, ownerId: a, payerId: a },
    ),
  );

  const shared = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ amount: 12000, payerId: b, consumerId: b })],
    })
  )[0].transaction;
  const departing = (
    await importTransactions(store, {
      accountId: b,
      ledgerId: group,
      transactions: [input({ amount: 3000, payerId: b })],
    })
  )[0].transaction;

  await leaveLedger(store, b, group);

  const [saved] = await listDashboards(store, a, group);
  expect(saved.revision).toBe(2);
  expect(dashboardSchema.parse(saved.document).widgets.map(widget => widget.query)).toEqual([
    periodAll,
    { ...periodAll, payerId: null, consumerId: null },
    { ...periodAll, ownerId: a, payerId: a },
  ]);

  expect(
    (
      await saveDashboard(
        store,
        { accountId: a, ledgerId: group, dashboardId, revision: saved.revision },
        saved.document,
      )
    ).revision,
  ).toBe(3);
  const rows = await listTransactions(store, a, group);
  expect(rows.find(row => row.id === shared.id)).toMatchObject({
    amount: 12000,
    payerId: null,
    consumerId: null,
    revision: shared.revision + 1,
  });
  expect(rows.find(row => row.id === departing.id)).toMatchObject({
    payerId: b,
    revision: departing.revision,
  });
  expect(
    shareTransactions(selectShares(rows, dashboardSchema.parse(saved.document).widgets[1].query))
      .map(row => row.amount)
      .sort((left, right) => left - right),
  ).toEqual([3000, 12000]);
});

it('leaves dashboards and transactions in other groups untouched when a member leaves one group', async () => {
  const other = await createLedger(store, a, '다른 가계부');
  await joinLedger(store, b, (await createInvite(store, a, other)).token);
  const dashboardId = randomUUID();
  await saveDashboard(
    store,
    { accountId: a, ledgerId: other, dashboardId, revision: 0 },
    dashboardFiltering({ ...periodAll, ownerId: b }),
  );
  const kept = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: other,
      transactions: [input({ payerId: b })],
    })
  )[0].transaction;

  await leaveLedger(store, b, group);

  expect((await listDashboards(store, a, other))[0]).toMatchObject({
    revision: 1,
    document: { widgets: [{ query: { ownerId: b } }] },
  });
  expect((await listTransactions(store, a, other)).find(row => row.id === kept.id)).toMatchObject({
    payerId: b,
    revision: kept.revision,
  });
});

it('refuses a dashboard naming a member who left while it was being saved', async () => {
  commitBeforeNextTransaction(() =>
    store.db.prepare('DELETE FROM members WHERE user_id=? AND group_id=?').run(b, group),
  );

  await expect(
    saveDashboard(
      store,
      { accountId: a, ledgerId: group, dashboardId: randomUUID(), revision: 0 },
      dashboardFiltering({ ...periodAll, ownerId: b }),
    ),
  ).rejects.toThrow('가계부를 찾을 수 없습니다.');
  expect(await listDashboards(store, a, group)).toEqual([]);
});

it('answers a stale save naming a member who has since left with a revision conflict', async () => {
  const dashboardId = randomUUID();
  const stale = dashboardFiltering({ ...periodAll, ownerId: b });
  await saveDashboard(store, { accountId: a, ledgerId: group, dashboardId, revision: 0 }, stale);
  await leaveLedger(store, b, group);

  await expect(
    saveDashboard(
      store,
      { accountId: a, ledgerId: group, dashboardId, revision: 1 },
      { ...stale, title: '다른 변경' },
    ),
  ).rejects.toThrow('화면이 다른 기기에서 변경되었습니다.');
  expect((await listDashboards(store, a, group))[0].revision).toBe(2);
});
