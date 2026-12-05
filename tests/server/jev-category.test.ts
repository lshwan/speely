import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app';
import { categorySchema } from '../../domain/contracts';
import { jevModel } from '../../domain/jev-model';
import { categoryCriteria } from '../../domain/jev-category-examples';
import { jevAccountDailyRequestLimit } from '../../server/model/jev-client';
import { openTestStore } from './test-store';

let server: Awaited<ReturnType<typeof createApp>> | undefined;

async function closeServer() {
  await server?.app.close();
  await server?.store.close();
  server = undefined;
}

afterEach(async () => {
  await closeServer();
  vi.useRealTimers();
});

const origin = 'http://127.0.0.1:5173';

function answer(category = '교통') {
  return new Response(
    JSON.stringify({
      model: jevModel,
      answers: {
        category: {
          type: 'choice',
          choice: category,
          confidence: 0.99,
          probabilities: Object.fromEntries(
            categorySchema.options.map(c => [c, c === category ? 1 : 0]),
          ),
        },
      },
      usage: { input_tokens: 120, output_tokens: 10 },
    }),
  );
}

async function setup(
  request: typeof fetch,
  options: { configured: boolean } = { configured: true },
) {
  server = await createApp({
    store: await openTestStore(),
    jevFetch: request,
    jevApiKey: options.configured ? 'test-secret-never-in-client' : undefined,
  });

  const response = await server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: {
      name: '테스트',
      email: 'jev@example.test',
      password: 'test-password-123!',
      categoryConsent: 'categories-v1',
    },
  });

  return {
    origin,
    cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; '),
    'x-csrf-token': response.json().csrf,
  };
}

it('authenticates, enforces CSRF and strict minimal input before calling Jev', async () => {
  const request = vi.fn<typeof fetch>(async () => answer());
  const headers = await setup(request);

  const post = (h: Record<string, string>, payload: Record<string, unknown>) =>
    server!.app.inject({ method: 'POST', url: '/api/categories/suggest', headers: h, payload });
  expect((await post({ origin }, { merchants: ['택시'] })).statusCode).toBe(401);
  expect((await post({ origin, cookie: headers.cookie }, { merchants: ['택시'] })).statusCode).toBe(
    403,
  );
  expect((await post(headers, { merchants: ['택시'], rawSms: 'private' })).statusCode).toBe(400);
  expect((await post(headers, { merchants: Array(11).fill('택시') })).statusCode).toBe(400);
  expect(request).not.toHaveBeenCalled();
  const response = await post(headers, { merchants: ['서울택시요금', '서울택시요금'] });

  expect(response.statusCode).toBe(200);
  expect(response.json().categories).toEqual([
    { category: '교통', confidence: 0.99 },
    { category: '교통', confidence: 0.99 },
  ]);

  expect(request).toHaveBeenCalledTimes(1);

  const [url, options] = request.mock.calls[0];
  expect(url).toBe('https://api.typesafe.ai/v1/systemone');

  const sent = JSON.parse(String(options!.body));
  expect(sent.state).toEqual({ merchant: '서울택시요금' });
  expect(sent.questions.category.criteria).toEqual(categoryCriteria);
  expect(response.body).not.toContain('test-secret');
  expect(
    (await server!.store.db.prepare('SELECT requests FROM category_usage').get())?.requests,
  ).toBe(1);
});

it('refuses suggestions until the account agrees, then records the agreement once', async () => {
  const request = vi.fn<typeof fetch>(async () => answer());
  await setup(request);
  const { app, store } = server ?? expect.unreachable('createApp did not start');
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { name: '동의전', email: 'unagreed@example.test', password: 'test-password-123!' },
  });
  const headers = {
    origin,
    cookie: registered.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': registered.json().csrf,
  };
  const categoriesAgreed = async () =>
    (await app.inject({ url: '/api/me', headers })).json().categoriesAgreed;
  const suggest = () =>
    app.inject({
      method: 'POST',
      url: '/api/categories/suggest',
      headers,
      payload: { merchants: ['서울택시요금'] },
    });
  const agree = (version: string) =>
    app.inject({ method: 'PUT', url: '/api/consent/categories', headers, payload: { version } });

  expect(await categoriesAgreed()).toBe(false);
  expect((await suggest()).statusCode).toBe(403);
  expect(request).not.toHaveBeenCalled();

  expect((await agree('categories-v0')).statusCode).toBe(400);
  expect((await agree('categories-v1')).statusCode).toBe(200);
  expect((await agree('categories-v1')).statusCode).toBe(200);
  expect(await categoriesAgreed()).toBe(true);
  const recorded = await store.db
    .prepare('SELECT COUNT(*) AS agreements FROM consent_events WHERE user_id=? AND version=?')
    .get(registered.json().user.id, 'categories-v1');
  expect(Number(recorded?.agreements)).toBe(1);

  expect((await suggest()).statusCode).toBe(200);
  expect(request).toHaveBeenCalledTimes(1);
});

it('records the agreement given at sign-up and refuses an unknown agreement version', async () => {
  const headers = await setup(vi.fn<typeof fetch>(async () => answer()));
  const { app } = server ?? expect.unreachable('createApp did not start');

  expect((await app.inject({ url: '/api/me', headers })).json().categoriesAgreed).toBe(true);
  const refused = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: {
      name: '다른판',
      email: 'other-version@example.test',
      password: 'test-password-123!',
      categoryConsent: 'categories-v0',
    },
  });
  expect(refused.statusCode).toBe(400);
});

it('strips phone and card numbers from merchants before they reach Jev', async () => {
  const request = vi.fn<typeof fetch>(async () => answer('기타'));
  const headers = await setup(request);
  if (!server) throw new Error('setup did not start the server');

  const response = await server.app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers,
    payload: { merchants: ['김합성 010-1234-5678', '합성상점 1234-5678-9012-3456'] },
  });
  expect(response.statusCode).toBe(200);

  const sentMerchants = request.mock.calls.map(([, options]) => {
    if (typeof options?.body !== 'string')
      throw new Error('Jev request body must be a JSON string');
    return JSON.parse(options.body).state.merchant;
  });
  expect(sentMerchants).toEqual(['김합성 [전화번호]', '합성상점 [카드번호]']);
});

it('sends two names that redact to the same text once and answers both', async () => {
  const request = vi.fn<typeof fetch>(async () => answer('기타'));
  const headers = await setup(request);
  const { app } = server ?? expect.unreachable('createApp did not start');

  const response = await app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers,
    payload: { merchants: ['합성상점 010-1111-2222', '합성상점 010-3333-4444'] },
  });

  expect(response.statusCode).toBe(200);
  expect(response.json().categories).toEqual([
    { category: '기타', confidence: 0.99 },
    { category: '기타', confidence: 0.99 },
  ]);
  expect(request).toHaveBeenCalledTimes(1);
});

it('does not fall back or expose provider errors, and rejects wrong model/distributions', async () => {
  const request = vi.fn<typeof fetch>(
    async () => new Response('test-secret-never-in-client private merchant', { status: 401 }),
  );
  const headers = await setup(request);

  const post = () =>
    server!.app.inject({
      method: 'POST',
      url: '/api/categories/suggest',
      headers,
      payload: { merchants: ['택시'] },
    });

  expect((await post()).statusCode).toBe(503);
  expect((await post()).body).not.toContain('test-secret');

  request.mockImplementation(
    async () => new Response(JSON.stringify({ model: 'wrong', answers: {} })),
  );
  expect((await post()).statusCode).toBe(503);
  request.mockImplementation(async () => answer('not-a-category'));
  expect((await post()).statusCode).toBe(503);

  await closeServer();
  request.mockClear();
  const unconfigured = await setup(request, { configured: false });
  const refused = await server?.app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers: unconfigured,
    payload: { merchants: ['택시'] },
  });
  expect(refused?.statusCode).toBe(503);
  expect(request).not.toHaveBeenCalled();
});

it('reserves durable per-user and global limits per Seoul day before spending', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-08T16:00:00Z'));

  const request = vi.fn<typeof fetch>(async () => answer());
  const headers = await setup(request);
  const { app, store } = server ?? expect.unreachable('createApp did not start');
  const suggest = () =>
    app.inject({
      method: 'POST',
      url: '/api/categories/suggest',
      headers,
      payload: { merchants: ['택시'] },
    });

  await store.db
    .prepare("INSERT INTO category_usage SELECT id,'2026-09-08',? FROM users")
    .run(jevAccountDailyRequestLimit);
  expect((await suggest()).statusCode).toBe(200);
  expect(await store.db.prepare('SELECT day,requests FROM category_usage').all()).toEqual([
    { day: '2026-09-09', requests: 1 },
  ]);

  request.mockClear();
  await store.db.prepare('UPDATE category_usage SET requests=?').run(jevAccountDailyRequestLimit);
  expect((await suggest()).statusCode).toBe(429);
  expect(request).not.toHaveBeenCalled();
});

it('discards results after logout and stops subsequent provider requests', async () => {
  let headers: Record<string, string> = {};

  const request = vi.fn<typeof fetch>(async () => {
    await server!.app.inject({ method: 'POST', url: '/api/auth/logout', headers });
    return answer();
  });

  headers = await setup(request);

  const response = await server!.app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers,
    payload: { merchants: ['택시', '버스'] },
  });

  expect(response.statusCode).toBe(401);
  expect(request).toHaveBeenCalledTimes(1);
});

it('refuses a batch that would cross the account limit without calling Jev', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-08T16:00:00Z'));
  const request = vi.fn<typeof fetch>(async () => answer());
  const headers = await setup(request);
  const { app, store } = server ?? expect.unreachable('createApp did not start');
  await store.db
    .prepare("INSERT INTO category_usage SELECT id,'2026-09-09',? FROM users")
    .run(jevAccountDailyRequestLimit - 1);

  const response = await app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers,
    payload: { merchants: ['택시', '카페'] },
  });

  expect(response.statusCode).toBe(429);
  expect(response.json()).toEqual({
    error: '오늘의 Jev 사용 한도에 도달했어요. 직접 입력하거나 내일 다시 시도하세요.',
  });
  expect(response.headers['retry-after']).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});
