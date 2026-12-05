import { afterEach, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Store } from '../../server/store';
import { AiService } from '../../server/model/ai';
import { selectTransactions, summarize, seoulDate } from '../../domain/ledger';
import { template } from '../../domain/templates';
import type { ClassificationRule, TransactionInput } from '../../domain/contracts';
import { JevClient } from '../../server/model/jev-client';
import { chatJevDouble } from './jev-double';
import { createLedger, newAccountId, openTestStore } from './test-store';
import {
  addRule,
  confirmTransaction,
  importTransactions,
  listTransactions,
} from '../../server/ledger/service';
import type { AccountId, LedgerId } from '../../server/ids';
import {
  addGroupCategory,
  createInvite,
  joinLedger,
  listGroupCategories,
  updateGroupCategory,
} from '../../server/groups/service';
import { saveDashboard } from '../../server/diary/service';
import { setPatternConsent } from '../../server/account/service';

let store: Store;
let a: AccountId;
let b: AccountId;
let c: AccountId;
let group: LedgerId;
let other: LedgerId;

beforeEach(async () => {
  store = await openTestStore();
  [a, b, c] = [newAccountId(), newAccountId(), newAccountId()];

  for (const id of [a, b, c])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '테스터', 'unused');

  group = await createLedger(store, a, '함께');
  await joinLedger(store, b, (await createInvite(store, a, group)).token);
  other = await createLedger(store, c, '밖');
});

afterEach(async () => {
  await store.close();
});

function chatAi(request: typeof fetch) {
  return new AiService(
    store,
    new JevClient(store, { apiKey: 'test-secret-never-in-client', request }),
  );
}

const input = (changes: Partial<TransactionInput> = {}): TransactionInput => ({
  clientId: randomUUID(),
  merchant: '간식가게',
  issuer: '삼성',
  amount: 5000,
  currency: 'KRW',
  date: seoulDate(new Date()),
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

it('shares category identity, serializes rename/archive and rejects other groups', async () => {
  const category = await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    {
      name: ' 아이 간식 ',
      baseCategory: '식비',
    },
  );
  expect(
    await addGroupCategory(
      store,
      { accountId: b, ledgerId: group },
      { name: '아이 간식', baseCategory: '식비' },
    ),
  ).toEqual(category);
  expect(await listGroupCategories(store, b, group)).toEqual([category]);
  await expect(listGroupCategories(store, c, group)).rejects.toThrow();
  await expect(
    updateGroupCategory(
      store,
      { accountId: c, ledgerId: other, categoryId: category.id },
      {
        name: '가로채기',
        archived: false,
        revision: 1,
      },
    ),
  ).rejects.toThrow();
  const changed = await updateGroupCategory(
    store,
    { accountId: b, ledgerId: group, categoryId: category.id },
    {
      name: '학교 간식',
      archived: false,
      revision: 1,
    },
  );
  expect(changed).toMatchObject({
    id: category.id,
    name: '학교 간식',
    revision: 2,
    baseCategory: '식비',
  });
  expect(
    await updateGroupCategory(
      store,
      { accountId: b, ledgerId: group, categoryId: category.id },
      {
        name: '학교 간식',
        archived: false,
        revision: 1,
      },
    ),
  ).toEqual(changed);
  await expect(
    updateGroupCategory(
      store,
      { accountId: a, ledgerId: group, categoryId: category.id },
      {
        name: '다른 이름',
        archived: false,
        revision: 1,
      },
    ),
  ).rejects.toThrow('다른 기기');
  await expect(
    updateGroupCategory(
      store,
      { accountId: a, ledgerId: group, categoryId: category.id },
      {
        name: '학교 간식',
        archived: false,
        revision: 2,
        baseCategory: '쇼핑',
      },
    ),
  ).rejects.toThrow();
  await expect(
    addGroupCategory(
      store,
      { accountId: a, ledgerId: group },
      { name: '학교 간식', baseCategory: '쇼핑' },
    ),
  ).rejects.toThrow('같은 이름');
  await expect(
    addGroupCategory(
      store,
      { accountId: a, ledgerId: group },
      { name: '숨김\u202e분류', baseCategory: '식비' },
    ),
  ).rejects.toThrow();
});

it('preserves category IDs through rename, refunds and archival without exporting names to patterns', async () => {
  const cat = await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '아이 간식', baseCategory: '식비' },
  );
  await setPatternConsent(store, a, true);
  const source = input({ groupCategoryId: cat.id, classification: 'confirmed' });
  let purchase = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [source] })
  )[0].transaction;
  expect(purchase.category).toBe('식비');
  const refund = (
    await importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ amount: 1000, kind: 'refund', refundOf: purchase.id })],
    })
  )[0].transaction;
  expect(refund).toMatchObject({ category: '식비', groupCategoryId: cat.id });
  const q = {
    period: 'all' as const,
    ownerId: null,
    category: null,
    merchant: null,
    groupCategoryId: cat.id,
  };
  expect(summarize(selectTransactions(await listTransactions(store, a, group), q)).total).toBe(
    4000,
  );
  const bucket = JSON.parse(
    String(
      (await store.db
        .prepare('SELECT bucket FROM pattern_contributions WHERE transaction_id=?')
        .get(purchase.id))!.bucket,
    ),
  );
  expect(bucket).toEqual({ category: '식비', amountBand: 0, hourBand: 3 });
  const archived = await updateGroupCategory(
    store,
    { accountId: b, ledgerId: group, categoryId: cat.id },
    {
      name: '옛 간식',
      archived: true,
      revision: 1,
    },
  );
  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [source] }))[0]
      .duplicate,
  ).toBe(true);
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input({ amount: 7000, groupCategoryId: cat.id })],
    }),
  ).rejects.toThrow('보관');
  expect(summarize(selectTransactions(await listTransactions(store, a, group), q)).total).toBe(
    4000,
  );

  const doc = template('paper');
  doc.widgets[0].query = q;

  await saveDashboard(
    store,
    { accountId: a, ledgerId: group, dashboardId: randomUUID(), revision: 0 },
    doc,
  );
  purchase = await confirmTransaction(store, {
    accountId: a,
    ledgerId: group,
    transactionId: purchase.id,
    revision: purchase.revision,
    category: '쇼핑',
    people: {
      groupCategoryId: null,
    },
  });
  expect((await listTransactions(store, a, group)).find(t => t.id === refund.id)).toMatchObject({
    category: '쇼핑',
    groupCategoryId: null,
  });
  expect(summarize(selectTransactions(await listTransactions(store, a, group), q)).total).toBe(0);
  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [source] }))[0]
      .transaction.groupCategoryId,
  ).toBeNull();
  await updateGroupCategory(
    store,
    { accountId: a, ledgerId: group, categoryId: cat.id },
    {
      name: archived.name,
      archived: false,
      revision: archived.revision,
    },
  );
  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [input({ amount: 7000, groupCategoryId: cat.id })],
      })
    )[0].transaction.groupCategoryId,
  ).toBe(cat.id);
});

it('validates category references before mutations and leaves a rejected batch unchanged', async () => {
  const foreign = await addGroupCategory(
    store,
    { accountId: c, ledgerId: other },
    {
      name: '외부 분류',
      baseCategory: '식비',
    },
  );
  await expect(
    importTransactions(store, {
      accountId: a,
      ledgerId: group,
      transactions: [input(), input({ amount: 8000, groupCategoryId: foreign.id })],
    }),
  ).rejects.toThrow();
  expect(await listTransactions(store, a, group)).toHaveLength(0);
  const own = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [input()] })
  )[0].transaction;
  await expect(
    confirmTransaction(store, {
      accountId: a,
      ledgerId: group,
      transactionId: own.id,
      revision: own.revision,
      category: '식비',
      people: { groupCategoryId: foreign.id },
    }),
  ).rejects.toThrow();
  expect((await listTransactions(store, a, group))[0]).toEqual(own);

  await expect(
    addRule(store, {
      accountId: a,
      ledgerId: group,
      rule: {
        merchantContains: '가게',
        maxAmount: null,
        startHour: null,
        endHour: null,
        category: '식비',
        groupCategoryId: foreign.id,
      },
    }),
  ).rejects.toThrow();

  const doc = template('paper');
  doc.widgets[0].query.groupCategoryId = foreign.id;

  await expect(
    saveDashboard(
      store,
      { accountId: a, ledgerId: group, dashboardId: randomUUID(), revision: 0 },
      doc,
    ),
  ).rejects.toThrow();
});

it('applies group-category rules, reviews conflicts, skips archived rules and respects explicit confirmation', async () => {
  const first = await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '간식', baseCategory: '식비' },
  );
  const second = await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '외식', baseCategory: '식비' },
  );

  const rule: ClassificationRule = {
    merchantContains: '가게',
    maxAmount: null,
    startHour: null,
    endHour: null,
    category: '기타',
    groupCategoryId: first.id,
  };

  await addRule(store, { accountId: a, ledgerId: group, rule });
  expect(
    (await importTransactions(store, { accountId: a, ledgerId: group, transactions: [input()] }))[0]
      .transaction,
  ).toMatchObject({
    category: '식비',
    groupCategoryId: first.id,
    classification: 'confirmed',
  });
  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [input({ amount: 6000, classification: 'confirmed', category: '쇼핑' })],
      })
    )[0].transaction.category,
  ).toBe('쇼핑');
  await addRule(store, {
    accountId: a,
    ledgerId: group,
    rule: { ...rule, groupCategoryId: second.id },
  });
  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [input({ amount: 7000 })],
      })
    )[0].transaction.classification,
  ).toBe('suggested');
  await updateGroupCategory(
    store,
    { accountId: a, ledgerId: group, categoryId: second.id },
    {
      name: second.name,
      archived: true,
      revision: 1,
    },
  );
  expect(
    (
      await importTransactions(store, {
        accountId: a,
        ledgerId: group,
        transactions: [input({ amount: 8000 })],
      })
    )[0].transaction.groupCategoryId,
  ).toBe(first.id);
});

it('uses scoped category aliases in Jev plans without leaking IDs or accepting invented categories', async () => {
  const cat = await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '아이 간식', baseCategory: '식비' },
  );
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [
      input({ groupCategoryId: cat.id, classification: 'confirmed' }),
      input({ amount: 9000, category: '식비' }),
    ],
  });

  const request = chatJevDouble({ groupCategory: 'group0' });
  const ai = chatAi(request);

  const result = await ai.chat(a, group, '아이 간식 합계');

  expect(result.summary?.total).toBe(5000);
  expect(result.query?.groupCategoryId).toBe(cat.id);
  expect(result.text).toContain('아이 간식');
  expect(result.widget?.title).toBe('전체 기간 아이 간식 합계');

  expect(JSON.stringify(request.mock.calls)).not.toContain(cat.id);
  await expect(
    chatAi(chatJevDouble({ groupCategory: 'unknown' })).chat(a, group, '아이 간식'),
  ).rejects.toThrow('Jev 조회를 완료하지');
});

it('keeps the original category identity and uses its latest name after changes during the Jev request', async () => {
  const cat = await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '간식', baseCategory: '식비' },
  );
  await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '외식', baseCategory: '식비' },
  );
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [input({ groupCategoryId: cat.id }), input({ amount: 9000, category: '식비' })],
  });

  let archived = false;

  const request = chatJevDouble({ groupCategory: 'group0' }, async () => {
    if (archived) return;
    archived = true;
    // Archiving reorders the category list while Jev still holds group0.
    await updateGroupCategory(
      store,
      { accountId: b, ledgerId: group, categoryId: cat.id },
      {
        name: '옛 간식',
        archived: true,
        revision: 1,
      },
    );
    expect((await listGroupCategories(store, a, group))[0].id).not.toBe(cat.id);
  });

  const result = await chatAi(request).chat(a, group, '간식 합계');
  expect(result.query?.groupCategoryId).toBe(cat.id);
  expect(result.summary?.total).toBe(5000);
  expect(result.text).toContain(' · 옛 간식\n');
  expect(result.transactions).toHaveLength(1);
});

it('refuses a stored category whose base category is no longer known, as a server fault', async () => {
  const category = await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '간식', baseCategory: '식비' },
  );
  await store.db
    .prepare('UPDATE group_categories SET base_category=? WHERE id=?')
    .run('사라진 분류', category.id);

  await expect(listGroupCategories(store, a, group)).rejects.toThrow(
    'A stored group_categories row failed validation',
  );
});
