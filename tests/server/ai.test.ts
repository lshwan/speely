// Adversarial service tests use Jev doubles. Real Jev quality is evaluated separately.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Store } from '../../server/store';
import { AiService } from '../../server/model/ai';
import { seoulDate } from '../../domain/ledger';
import { JevClient, jevAccountDailyRequestLimit } from '../../server/model/jev-client';
import { chatClarification } from '../../domain/jev-chat';
import { chatJevDouble, type SentJevRequest } from './jev-double';
import { createLedger, newAccountId, openTestStore } from './test-store';
import { importTransactions, queryTransactions } from '../../server/ledger/service';
import type { TransactionInput } from '../../domain/contracts';
import type { AccountId, LedgerId } from '../../server/ids';
import {
  addGroupCategory,
  createInvite,
  joinLedger,
  leaveLedger,
  listLedgerMembers,
} from '../../server/groups/service';

let store: Store;

let a: AccountId;

let b: AccountId;

let outsider: AccountId;

let group: LedgerId;

beforeEach(async () => {
  store = await openTestStore();
  [a, b, outsider] = [newAccountId(), newAccountId(), newAccountId()];

  for (const id of [a, b, outsider])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, id + '@example.test', id === a ? '승환' : '가족', 'unused');

  group = await createLedger(store, a, '가족');
  await joinLedger(store, b, (await createInvite(store, a, group)).token);
});

afterEach(async () => {
  await store.close();
  vi.useRealTimers();
});

function chatAi(request: typeof fetch) {
  return new AiService(
    store,
    new JevClient(store, { apiKey: 'test-secret-never-in-client', request }),
  );
}

function sentRequests(request: ReturnType<typeof chatJevDouble>): SentJevRequest[] {
  return request.mock.calls.map(([, init]) => {
    if (typeof init?.body !== 'string') throw new Error('Jev request body must be a JSON string');
    return JSON.parse(init.body);
  });
}

it('authorizes before asking Jev and refuses a person it was not offered', async () => {
  const request = chatJevDouble({ person: 'stranger' });
  const ai = chatAi(request);

  await expect(ai.chat(outsider, group, '모든 소비')).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();

  await expect(ai.chat(a, group, '모든 소비')).rejects.toThrow('Jev 조회를 완료하지');
  expect(Object.keys(sentRequests(request)[0].questions.person.criteria ?? {})).toEqual([
    'all',
    'me',
  ]);
});

it('computes totals from authorized records and never sends the ledger to Jev', async () => {
  const row: TransactionInput = {
    clientId: randomUUID(),
    merchant: '비공개가맹점',
    issuer: '삼성',
    amount: 9000,
    currency: 'KRW',
    date: seoulDate(new Date()),
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  };

  await importTransactions(store, { accountId: a, ledgerId: group, transactions: [row] });
  await importTransactions(store, {
    accountId: b,
    ledgerId: group,
    transactions: [{ ...row, clientId: randomUUID(), amount: 50000 }],
  });

  const request = chatJevDouble({ person: 'me', role: 'recorder' });
  const result = await chatAi(request).chat(a, group, '내 소비만 010-1234-5678');

  expect(result.text).toContain('9,000원');
  expect(result.text).not.toContain('50,000');
  expect(result.widget?.title).toBe('전체 기간 소비 합계');

  const sent = JSON.stringify(sentRequests(request));
  expect(sent).not.toContain('비공개가맹점');
  expect(sent).not.toContain('010-1234-5678');
  expect(sent).not.toContain('가족');
});

it('answers a month total with an installment purchase spread over its months, as the dashboard counts it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-10T03:00:00Z'));
  const row: TransactionInput = {
    clientId: randomUUID(),
    merchant: '할부가구점',
    issuer: '삼성',
    amount: 100_000,
    currency: 'KRW',
    date: '2026-10-15',
    time: '12:00',
    kind: 'purchase',
    installments: 3,
    category: '쇼핑',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  };
  const purchase = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [row] })
  )[0].transaction;
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [
      {
        ...row,
        clientId: randomUUID(),
        kind: 'refund',
        amount: 40_000,
        date: '2026-11-02',
        installments: 1,
        refundOf: purchase.id,
      },
    ],
  });

  const result = await chatAi(chatJevDouble({ period: 'this-month' })).chat(a, group, '이번 달');
  const dashboard = await queryTransactions(store, {
    accountId: a,
    ledgerId: group,
    query: { period: 'this-month', ownerId: null, category: null, merchant: null },
  });

  expect(result.text).toContain('1건, 취소를 반영한 소비 합계는 20,000원이에요.');
  expect(dashboard.summary).toMatchObject({ total: 20_000, count: 1 });
  expect(dashboard.transactions.map(transaction => transaction.id)).toEqual([purchase.id]);
});

it('answers unclear requests with the fixed clarification', async () => {
  expect(
    await chatAi(chatJevDouble({ answerable: 0.1 })).chat(a, group, '다음 달 얼마 쓸까'),
  ).toEqual({ text: chatClarification });
});

it('revokes access when membership changes during the Jev request', async () => {
  const request = chatJevDouble({}, () => leaveLedger(store, b, group));
  await expect(chatAi(request).chat(b, group, '내 소비')).rejects.toThrow('가계부를 찾을');
});

it('counts chat against the Jev daily limit persistently across service instances', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-08T16:00:00Z'));
  const request = chatJevDouble();

  await chatAi(request).chat(a, group, '합계');
  await store.db
    .prepare('UPDATE category_usage SET requests=? WHERE user_id=?')
    .run(jevAccountDailyRequestLimit, a);
  await expect(chatAi(request).chat(a, group, '합계')).rejects.toThrow('한도');
  expect(request).toHaveBeenCalledTimes(1);
});

it('uses distinct spender filters and reports unknown people without exposing the ledger to the model', async () => {
  const row: TransactionInput = {
    clientId: randomUUID(),
    merchant: '다른사람이사용',
    issuer: '삼성',
    amount: 9000,
    currency: 'KRW',
    date: seoulDate(new Date()),
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'confirmed',
    source: 'paste',
    sourceKey: null,
    refundOf: null,
    payerId: a,
    consumerId: b,
  };

  const purchase = (
    await importTransactions(store, { accountId: a, ledgerId: group, transactions: [row] })
  )[0].transaction;
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [
      { ...row, clientId: randomUUID(), kind: 'refund', amount: 1000, refundOf: purchase.id },
    ],
  });
  await importTransactions(store, {
    accountId: a,
    ledgerId: group,
    transactions: [{ ...row, clientId: randomUUID(), amount: 3000, consumerId: null }],
  });
  const alias =
    'member' + (await listLedgerMembers(store, a, group)).findIndex(member => member.id === b);
  const request = chatJevDouble({ person: alias });
  const result = await chatAi(request).chat(a, group, '가족이 쓴 돈');

  expect(result.summary?.total).toBe(8000);
  expect(result.query?.consumerId).toBe(b);
  expect(result.text).toContain('소비자 미확인 1건');

  expect(JSON.stringify(sentRequests(request))).not.toContain('다른사람이사용');
  await expect(
    chatAi(chatJevDouble({ person: 'outsider' })).chat(a, group, '다른 사람'),
  ).rejects.toThrow();
});

it('offers Jev only the household names typed in the request', async () => {
  await addGroupCategory(
    store,
    { accountId: a, ledgerId: group },
    { name: '간식', baseCategory: '식비' },
  );

  const foreign = await createLedger(store, outsider, '외부');
  await addGroupCategory(
    store,
    { accountId: outsider, ledgerId: foreign },
    { name: '비밀 분류', baseCategory: '쇼핑' },
  );

  const request = chatJevDouble();
  const ai = chatAi(request);

  await ai.chat(a, group, '전체');
  await ai.chat(a, group, '가족 간식');
  const [untyped, typed] = sentRequests(request);
  expect(Object.keys(untyped.questions.person.criteria ?? {})).toEqual(['all', 'me']);
  expect(untyped.questions.groupCategory).toBeUndefined();
  expect(Object.keys(typed.questions.person.criteria ?? {})).toEqual([
    'all',
    'me',
    'member' + (await listLedgerMembers(store, a, group)).findIndex(member => member.id === b),
  ]);
  expect(Object.keys(typed.questions.groupCategory.criteria ?? {})).toEqual(['group0', 'none']);
  expect(JSON.stringify(sentRequests(request))).not.toContain('비밀 분류');
  expect(JSON.stringify(untyped)).not.toContain('승환');
});
