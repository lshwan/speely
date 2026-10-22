import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../server/app';
import { extractionReadResponseSchema } from '../../domain/extraction/jev-extraction';
import { columnSuggestionResponseSchema } from '../../domain/extraction/jev-table-mapping';
import { syntheticJevKey, syntheticJevResponse } from '../../scripts/device/synthetic-jev';

const running: { server?: Awaited<ReturnType<typeof createApp>> } = {};

afterEach(async () => {
  await running.server?.app.close();
  await running.server?.store.close();
  running.server = undefined;
  vi.unstubAllEnvs();
});

const origin = 'capacitor://localhost';

const syntheticJevFetch: typeof fetch = async (_url, init) => {
  if (typeof init?.body !== 'string') throw new Error('Jev request body must be a JSON string');
  return new Response(syntheticJevResponse(init.body));
};

async function signedInHeaders() {
  vi.stubEnv('TYPESAFE_API_KEY', syntheticJevKey);
  const server = await createApp({ jevFetch: syntheticJevFetch, origins: [origin] });
  running.server = server;
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '합성', email: 'synthetic-jev@example.test', password: 'test-password-123!' },
  });
  return {
    origin,
    cookie: response.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': response.json().csrf,
  };
}

async function post(url: string, payload: Record<string, unknown>): Promise<unknown> {
  const headers = await signedInHeaders();
  if (!running.server) throw new Error('server not started');
  const response = await running.server.app.inject({ method: 'POST', url, headers, payload });
  expect(response.statusCode).toBe(200);
  return response.json();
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
