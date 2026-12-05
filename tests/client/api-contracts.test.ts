import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import { z } from 'zod';
import { apiGet, apiSend, ApiClientError } from '../../app/api';
import { listenForSessionRefusal } from '../../app/account/session-refusal';
import {
  acknowledgementSchema,
  groupCategorySchema,
  ledgerRuleListSchema,
  memberSchema,
  modelDownloadTicketSchema,
  savedDashboardSchema,
  transactionSaveResultsSchema,
  transactionSchema,
} from '../../domain/contracts';
import {
  deletionImpactSchema,
  deletionResultSchema,
  emailVerificationStatusSchema,
  recoveryRequestReplySchema,
  sessionCsrfSchema,
} from '../../domain/account-contracts';
import { chatAnswerSchema } from '../../domain/jev-chat';
import { newWidget, template } from '../../domain/templates';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const anyReply = z.unknown();

const respondWith = (body: unknown, headers: Record<string, string> = {}) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json', ...headers },
        }),
    ),
  );

const memberList = z.array(memberSchema);

test('returns a response that satisfies its contract', async () => {
  respondWith([{ id: 'owner', name: '가계부 주인', extra: 'ignored' }]);
  await expect(apiGet(memberList, '/groups/g/members')).resolves.toEqual([
    { id: 'owner', name: '가계부 주인' },
  ]);
});

test('rejects a response that breaks its contract with a client error instead of passing it to the UI', async () => {
  respondWith([{ id: 42 }]);
  const failure = await apiGet(memberList, '/groups/g/members').catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ApiClientError);
  expect(failure).toMatchObject({
    status: 502,
    message: '서버 응답을 확인하지 못했어요. 앱을 새로고침한 뒤 다시 시도하세요.',
  });
});

const savedTransaction = {
  clientId: '7d0f1b8e-4a4b-4c3e-9a51-0a8f3b0f6c11',
  merchant: '합성카페',
  issuer: '합성카드',
  amount: 5000,
  currency: 'KRW',
  date: '2026-09-08',
  time: '12:00',
  kind: 'purchase',
  installments: 1,
  category: '카페',
  classification: 'suggested',
  source: 'manual',
  sourceKey: null,
  refundOf: null,
  id: 'transaction-1',
  ownerId: 'owner',
  groupId: 'ledger',
  revision: 1,
  createdAt: '2026-09-08T03:00:00.000Z',
};

const dashboard = { id: 'dashboard-1', revision: 2, document: template('paper') };

const deletionImpact = {
  ownedTransactions: 3,
  ownedSharedTransactions: 1,
  ownedGroupsWithOtherMembers: 1,
  ownedGroupsWithoutOtherMembers: 0,
  otherAuthorsLinkedRefunds: 0,
  otherAuthorsPeopleReferences: 0,
  personalDashboards: 1,
  patternContributions: 0,
  groups: [{ id: 'ledger', name: '우리 집', successors: [{ id: 'member', name: '가족' }] }],
};

const rule = {
  merchantContains: '합성',
  maxAmount: null,
  startHour: null,
  endHour: null,
  category: '카페',
};

const contracts = [
  {
    name: 'transactions',
    schema: z.array(transactionSchema),
    valid: [savedTransaction],
    drifted: [{ ...savedTransaction, amount: '5000' }],
  },
  {
    name: 'transaction save results',
    schema: transactionSaveResultsSchema,
    valid: [{ duplicate: false, transaction: savedTransaction }],
    drifted: [{ saved: true }],
  },
  {
    name: 'saved dashboards',
    schema: z.array(savedDashboardSchema),
    valid: [dashboard],
    drifted: [{ ...dashboard, document: { ...dashboard.document, theme: 'neon' } }],
  },
  {
    name: 'group categories',
    schema: z.array(groupCategorySchema),
    valid: [{ id: 'c', name: '간식', baseCategory: '식비', archived: false, revision: 1 }],
    drifted: [{ id: 'c', name: '간식', baseCategory: '간식', archived: false, revision: 1 }],
  },
  {
    name: 'ledger rules',
    schema: ledgerRuleListSchema,
    valid: [{ id: 'r', ownerId: 'owner', rule }],
    drifted: [{ id: 'r', ownerId: 'owner', rule: { ...rule, startHour: 9 } }],
  },
  {
    name: 'chat answer',
    schema: chatAnswerSchema,
    valid: { text: '3건이에요.', widget: newWidget('total', '이번 달 소비') },
    drifted: { answer: '3건이에요.' },
  },
  {
    name: 'model download ticket',
    schema: modelDownloadTicketSchema,
    valid: { token: 'ticket', expiresInSeconds: 60 },
    drifted: { ticket: 'ticket' },
  },
  {
    name: 'session csrf',
    schema: sessionCsrfSchema,
    valid: { user: { id: 'owner', name: '주인' }, csrf: 'token' },
    drifted: { user: { id: 'owner', name: '주인' } },
  },
  {
    name: 'deletion result',
    schema: deletionResultSchema,
    valid: { completed: false },
    drifted: { completed: 'yes' },
  },
  {
    name: 'deletion impact',
    schema: deletionImpactSchema,
    valid: deletionImpact,
    drifted: { ...deletionImpact, groups: null },
  },
  {
    name: 'email verification status',
    schema: emailVerificationStatusSchema,
    valid: { available: true, verified: false },
    drifted: { available: true },
  },
  {
    name: 'recovery request reply',
    schema: recoveryRequestReplySchema,
    valid: { ok: true, message: '복구 안내를 보내드립니다.' },
    drifted: { ok: true },
  },
  {
    name: 'acknowledgement',
    schema: acknowledgementSchema,
    valid: { ok: true },
    drifted: null,
  },
];

test.each(contracts)('a $name reply that keeps its contract reaches the caller', async contract => {
  respondWith(contract.valid);
  await expect(apiGet(contract.schema, '/contract')).resolves.toBeDefined();
});

test.each(contracts)(
  'a drifted $name reply becomes the fixed Korean error, never zod text',
  async contract => {
    respondWith(contract.drifted);
    const failure = await apiGet(contract.schema, '/contract').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({
      status: 502,
      message: '서버 응답을 확인하지 못했어요. 앱을 새로고침한 뒤 다시 시도하세요.',
    });
  },
);

test("a newer server's extra fields at any depth reach the caller, so a saved document round-trips whole", async () => {
  const [widget] = dashboard.document.widgets;
  const newer = {
    ...dashboard,
    document: {
      ...dashboard.document,
      layout: 'grid',
      widgets: [{ ...widget, icon: 'cup', query: { ...widget.query, tag: 'weekly' } }],
    },
  };
  respondWith([newer]);
  await expect(apiGet(z.array(savedDashboardSchema), '/groups/g/dashboards')).resolves.toEqual([
    newer,
  ]);

  respondWith([{ id: 'r', ownerId: 'owner', rule: { ...rule, weekdays: [1, 2] } }]);
  await expect(apiGet(ledgerRuleListSchema, '/groups/g/rules')).resolves.toEqual([
    { id: 'r', ownerId: 'owner', rule: { ...rule, weekdays: [1, 2] } },
  ]);

  const answer = { text: '3건', widget: { ...widget, icon: 'cup' } };
  respondWith(answer);
  await expect(apiGet(chatAnswerSchema, '/groups/g/chat')).resolves.toEqual(answer);
});

test('a drifted reply to a save says the save may have happened and carries its error reference', async () => {
  respondWith({ saved: true }, { 'x-trace-id': '4bf92f3577b34da6a3ce929d0e0e4736' });
  await expect(
    apiSend(transactionSaveResultsSchema, '/groups/g/transactions', {
      method: 'POST',
      body: { transactions: [] },
    }),
  ).rejects.toMatchObject({
    status: 502,
    message:
      '서버 응답을 확인하지 못했어요. 저장 요청이 처리됐는지는 아직 확인할 수 없어요. (오류 번호 4bf92f35)',
  });
});

test('a drifted reply to a read-only request asks for a refresh, not a save check', async () => {
  respondWith({ answer: '3건' });
  await expect(
    apiSend(chatAnswerSchema, '/groups/g/chat', { method: 'POST', body: { prompt: '이번 달' } }),
  ).rejects.toMatchObject({
    status: 502,
    message: '서버 응답을 확인하지 못했어요. 앱을 새로고침한 뒤 다시 시도하세요.',
  });
});

test('a drifted reply does not end the session', async () => {
  vi.stubGlobal('window', new EventTarget());
  const ended = vi.fn();
  const stopListening = listenForSessionRefusal(ended);
  respondWith({ user: { id: 'owner', name: '주인' } });
  await expect(apiGet(sessionCsrfSchema, '/me')).rejects.toBeInstanceOf(ApiClientError);
  stopListening();
  expect(ended).not.toHaveBeenCalled();
});

const respondWithPage = (status: number) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('<html><body>Bad Gateway</body></html>', {
          status,
          headers: { 'content-type': 'text/html' },
        }),
    ),
  );

test.each([502, 200])(
  'turns a non-JSON %i page into an uncertain client error with a Korean message',
  async status => {
    respondWithPage(status);
    const failure = await apiSend(anyReply, '/groups/g/transactions', {
      method: 'POST',
      body: { transactions: [] },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({
      status: 502,
      details: { status },
      message:
        '서버 응답을 읽지 못했어요. 연결을 확인하고 다시 시도하세요. 저장 요청이 처리됐는지는 아직 확인할 수 없어요.',
    });
  },
);

test('keeps a proxy 400 page from reading as a definite refusal of a read', async () => {
  respondWithPage(400);
  await expect(apiGet(anyReply, '/me')).rejects.toMatchObject({
    status: 502,
    message: '서버 응답을 읽지 못했어요. 연결을 확인하고 다시 시도하세요.',
  });
});

const respondWithError = (status: number, traceId?: string) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: '요청을 처리하지 못했습니다.' }), {
          status,
          headers: {
            'content-type': 'application/json',
            ...(traceId ? { 'x-trace-id': traceId } : {}),
          },
        }),
    ),
  );

test('adds the server trace reference to server failures so support can find the request', async () => {
  respondWithError(500, '4bf92f3577b34da6a3ce929d0e0e4736');
  await expect(apiGet(anyReply, '/me')).rejects.toMatchObject({
    status: 500,
    message: '요청을 처리하지 못했습니다. (오류 번호 4bf92f35)',
  });
});

test('leaves refusals and responses without a trace id as the server wrote them', async () => {
  respondWithError(400, '4bf92f3577b34da6a3ce929d0e0e4736');
  await expect(apiGet(anyReply, '/me')).rejects.toMatchObject({
    message: '요청을 처리하지 못했습니다.',
  });
  respondWithError(503);
  await expect(apiGet(anyReply, '/me')).rejects.toMatchObject({
    message: '요청을 처리하지 못했습니다.',
  });
  respondWithError(500, '<script>');
  await expect(apiGet(anyReply, '/me')).rejects.toMatchObject({
    message: '요청을 처리하지 못했습니다.',
  });
});

test('names the web client and its version on every request', async () => {
  respondWith({ ok: true });
  await apiGet(anyReply, '/me');
  const [, init] = vi.mocked(fetch).mock.calls[0];
  expect(new Headers(init?.headers).get('x-speely-client')).toMatch(/^web\/\d+\.\d+\.\d+/);
});

const failTransport = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch http://127.0.0.1:4183/api/me');
    }),
  );

const unreachable = '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.';
const uncertainSave = ' 저장 요청이 처리됐는지는 아직 확인할 수 없어요.';

test.each([
  { path: '/me', method: 'GET' as const, message: unreachable },
  { path: '/groups/g/chat', method: 'POST' as const, message: unreachable },
  { path: '/extraction/read', method: 'POST' as const, message: unreachable },
  { path: '/groups/g/transactions', method: 'POST' as const, message: unreachable + uncertainSave },
  { path: '/groups/g/dashboards/d', method: 'PUT' as const, message: unreachable + uncertainSave },
])(
  'a $method $path that cannot reach the server says only what the request could have changed',
  async ({ path, method, message }) => {
    failTransport();
    await expect(
      method === 'GET' ? apiGet(anyReply, path) : apiSend(anyReply, path, { method, body: {} }),
    ).rejects.toMatchObject({
      status: 0,
      message,
    });
  },
);

test('a device that knows it is offline says so instead of blaming the server', async () => {
  failTransport();
  vi.stubGlobal('navigator', { onLine: false });
  await expect(apiGet(anyReply, '/me')).rejects.toMatchObject({
    status: 0,
    message: '인터넷에 연결되어 있지 않아요. 연결을 확인한 뒤 다시 시도하세요.',
  });
});
