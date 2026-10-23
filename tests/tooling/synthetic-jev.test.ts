import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../server/app';
import { extractionReadResponseSchema } from '../../domain/extraction/jev-extraction';
import { columnSuggestionResponseSchema } from '../../domain/extraction/jev-table-mapping';
import { syntheticJevKey, syntheticJevResponse } from '../../scripts/device/synthetic-jev';
import { seoulDate } from '../../domain/ledger';

type SuiteServer = Awaited<ReturnType<typeof createApp>>;

const running: { servers: SuiteServer[] } = { servers: [] };

const originalFetch = globalThis.fetch;

afterEach(async () => {
  for (const server of running.servers.splice(0)) {
    await server.app.close();
    await server.store.close();
  }
  globalThis.fetch = originalFetch;
  vi.unstubAllEnvs();
});

const origin = 'capacitor://localhost';

const syntheticJevFetch: typeof fetch = async (_url, init) => {
  if (typeof init?.body !== 'string') throw new Error('Jev request body must be a JSON string');
  return new Response(syntheticJevResponse(init.body));
};

/** Starts a server whose Jev calls go through jevFetch, or the global fetch when it is left out. */
async function startSignedIn(jevFetch?: typeof fetch) {
  vi.stubEnv('TYPESAFE_API_KEY', syntheticJevKey);
  const server = await createApp({ jevFetch, origins: [origin] });
  running.servers.push(server);
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '합성', email: 'synthetic-jev@example.test', password: 'test-password-123!' },
  });
  const headers = {
    origin,
    cookie: response.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': response.json().csrf,
  };
  return { server, headers };
}

async function postTo(
  started: Awaited<ReturnType<typeof startSignedIn>>,
  url: string,
  payload: Record<string, unknown>,
): Promise<unknown> {
  const response = await started.server.app.inject({
    method: 'POST',
    url,
    headers: started.headers,
    payload,
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

async function post(url: string, payload: Record<string, unknown>): Promise<unknown> {
  return postTo(await startSignedIn(syntheticJevFetch), url, payload);
}

it('reads one pasted card message through the server into exact fields', async () => {
  const read = extractionReadResponseSchema.parse(
    await post('/api/extraction/read', {
      text: '삼성카드 승인 9,000원 KRW IOSMODELCAFE 2026-10-23 12:30 일시불',
    }),
  );

  expect(read.transactions).toEqual([
    expect.objectContaining({
      merchant: 'IOSMODELCAFE',
      amount: 9000,
      date: '2026-10-23',
      time: '12:30',
      issuer: '삼성카드',
      kind: 'purchase',
    }),
  ]);
});

it('reads two pasted payments line by line, and a refund as a refund', async () => {
  const read = extractionReadResponseSchema.parse(
    await post('/api/extraction/read', {
      text: '삼성카드 승인 9,000원 테스트식당 2026-10-23 12:30\n삼성카드 취소 5,000원 다정카페 2026-10-23 10:20',
    }),
  );

  expect(
    read.transactions.map(({ merchant, amount, kind }) => ({ merchant, amount, kind })),
  ).toEqual([
    { merchant: '테스트식당', amount: 9000, kind: 'purchase' },
    { merchant: '다정카페', amount: 5000, kind: 'refund' },
  ]);
});

it('finds no payment in text that names no merchant kind', async () => {
  const read = extractionReadResponseSchema.parse(
    await post('/api/extraction/read', { text: '삼성카드 승인 9,000원 합성가맹 2026-10-23 12:30' }),
  );

  expect(read.transactions).toEqual([]);
});

it('suggests the merchant, amount and date columns by their headers', async () => {
  const suggestion = columnSuggestionResponseSchema.parse(
    await post('/api/extraction/columns', {
      headers: ['가맹점', '결제원금', '거래일자', '이용금액'],
    }),
  );

  expect(suggestion.mapping).toMatchObject({ merchantColumn: 1, amountColumn: 4, dateColumn: 3 });
});

it('suggests categories from the kind a merchant names', async () => {
  const suggestion = z.object({ categories: z.array(z.object({ category: z.string() })) }).parse(
    await post('/api/categories/suggest', {
      merchants: ['테스트식당', '다정카페', '중지시험 1호 커피전문점', '합성가맹'],
    }),
  );

  expect(suggestion.categories.map(({ category }) => category)).toEqual([
    '식비',
    '카페',
    '카페',
    '기타',
  ]);
});

it('reads the first row of the iOS unreadable-row table and finds no payment in the second', async () => {
  const header = '금액\t가맹점\t날짜\t시간\t카드사\t구분\t할부\t통화\n';
  const readRow = async (row: string) =>
    extractionReadResponseSchema.parse(await post('/api/extraction/read', { text: header + row }))
      .transactions;

  expect(
    await readRow('5,000원\t다정카페\t2026-10-23\t10:20\t삼성카드\t승인\t일시불\tKRW\n'),
  ).toEqual([expect.objectContaining({ merchant: '다정카페', amount: 5000 })]);
  expect(
    await readRow('9,000원\t합성가맹\t2026-10-23\t12:30\t삼성카드\t승인\t일시불\tKRW\n'),
  ).toEqual([]);
});

it('answers a ledger-chat question with the total the ledger holds for the category it names', async () => {
  const started = await startSignedIn(syntheticJevFetch);
  const me = z
    .object({ groups: z.array(z.object({ id: z.string() })) })
    .parse((await started.server.app.inject({ url: '/api/me', headers: started.headers })).json());
  const groupId = me.groups[0].id;
  const purchase = (merchant: string, amount: number, category: string) => ({
    clientId: crypto.randomUUID(),
    merchant,
    issuer: '합성카드',
    amount,
    currency: 'KRW',
    date: seoulDate(new Date()),
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category,
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
  });
  await postTo(started, `/api/groups/${groupId}/transactions`, {
    transactions: [
      purchase('아침카페', 5600, '카페'),
      purchase('오후카페', 4400, '카페'),
      purchase('점심식당', 9000, '식비'),
    ],
  });

  const answer = z
    .object({ text: z.string() })
    .parse(
      await postTo(started, `/api/groups/${groupId}/chat`, { prompt: '이번 달 카페에 얼마 썼어?' }),
    );
  expect(answer.text).toContain('10,000원');
});

it('refuses to preload into a server that holds any key but the placeholder', async () => {
  vi.stubEnv('TYPESAFE_API_KEY', 'not-the-placeholder');
  vi.resetModules();

  await expect(import('../../scripts/device/synthetic-jev-preload')).rejects.toThrow(
    syntheticJevKey,
  );
});

it('once preloaded, answers the Jev endpoint in-process and passes other requests through', async () => {
  vi.stubEnv('TYPESAFE_API_KEY', syntheticJevKey);
  vi.resetModules();
  const passedThrough = vi.fn<typeof fetch>(async () => new Response('elsewhere'));
  globalThis.fetch = passedThrough;
  await import('../../scripts/device/synthetic-jev-preload');

  const read = extractionReadResponseSchema.parse(
    await postTo(await startSignedIn(), '/api/extraction/read', {
      text: '삼성카드 승인 9,000원 KRW IOSMODELCAFE 2026-10-23 12:30 일시불',
    }),
  );
  expect(read.transactions).toEqual([
    expect.objectContaining({ merchant: 'IOSMODELCAFE', amount: 9000 }),
  ]);
  expect(passedThrough).not.toHaveBeenCalled();

  expect(await (await fetch('http://127.0.0.1:9/elsewhere')).text()).toBe('elsewhere');
  expect(passedThrough).toHaveBeenCalledTimes(1);
});
