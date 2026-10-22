import { afterEach, expect, it, vi } from 'vitest';
import type { Store } from '../../server/store';
import { capturedLog } from './captured-log';
import {
  JevClient,
  JevUpstreamError,
  jevAccountDailyRequestLimit,
} from '../../server/model/jev-client';
import { jevModel, type JevQuestions } from '../../domain/jev-model';
import { openTestStore } from './test-store';

const stores: Store[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// 01:00 KST: the Seoul and UTC dates differ, so a UTC-day quota would fail these tests.
const pinnedInstant = new Date('2026-09-08T16:00:00Z');
const pinnedSeoulDay = '2026-09-09';

const questions: JevQuestions = {
  payment: { type: 'noul', instructions: 'This is a payment.' },
  category: { type: 'choice', instructions: 'Category', criteria: { 카페: null, 기타: null } },
};

const validAnswers = {
  payment: { type: 'noul', noul: 0.9 },
  category: {
    type: 'choice',
    choice: '카페',
    confidence: 0.98,
    probabilities: { 카페: 0.99, 기타: 0.01 },
  },
};

function reply(body: unknown) {
  return new Response(JSON.stringify(body));
}

async function client(request: typeof fetch) {
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret');
  const store = await openTestStore();
  stores.push(store);
  return { jev: new JevClient(store, request), store };
}

const usage = async (store: Store) =>
  (await store.db.prepare('SELECT requests FROM category_usage').get())?.requests;

it('returns validated noul and choice answers from the pinned model', async () => {
  const request = vi.fn<typeof fetch>(async () =>
    reply({
      model: jevModel,
      answers: validAnswers,
      usage: { input_tokens: 300, output_tokens: 40 },
    }),
  );
  const { jev } = await client(request);
  const answers = await (
    await jev.reserve('synthetic-user', 1, 'category')
  ).ask({ state: '카페 4,500원', questions }, AbortSignal.timeout(1000));

  expect(answers.noul('payment')).toBe(0.9);
  expect(answers.choice('category')).toBe('카페');
  expect(() => answers.noul('category')).toThrow(JevUpstreamError);
  const body = request.mock.calls[0][1]?.body;
  if (typeof body !== 'string') throw new Error('Jev request body must be a JSON string');
  expect(JSON.parse(body).model).toBe(jevModel);
});

it.each([
  ['an out-of-range noul', { ...validAnswers, payment: { type: 'noul', noul: 1.2 } }],
  ['a noul answered as a choice', { ...validAnswers, payment: validAnswers.category }],
  ['an answer to an unasked question', { ...validAnswers, extra: { type: 'noul', noul: 0.1 } }],
  ['a missing answer', { category: validAnswers.category }],
  [
    'an option outside the criteria',
    {
      ...validAnswers,
      category: { ...validAnswers.category, probabilities: { 카페: 0.99, 기타: 0, 쇼핑: 0.01 } },
    },
  ],
  [
    'a choice that is not the most likely option',
    { ...validAnswers, category: { ...validAnswers.category, choice: '기타' } },
  ],
])('rejects %s', async (_label, answers) => {
  const { jev } = await client(async () =>
    reply({ model: jevModel, answers, usage: { input_tokens: 1, output_tokens: 1 } }),
  );
  await expect(
    (await jev.reserve('synthetic-user', 1, 'category')).ask(
      { state: 'x', questions },
      AbortSignal.timeout(1000),
    ),
  ).rejects.toThrow(JevUpstreamError);
});

it.each([
  ['a missing usage', { model: jevModel, answers: validAnswers }],
  [
    'another model',
    { model: 'jev-1.13.0', answers: validAnswers, usage: { input_tokens: 1, output_tokens: 1 } },
  ],
  [
    'an extra top-level field',
    {
      model: jevModel,
      answers: validAnswers,
      usage: { input_tokens: 1, output_tokens: 1 },
      debug: 'x',
    },
  ],
])('rejects a response with %s', async (_label, body) => {
  const { jev } = await client(async () => reply(body));
  await expect(
    (await jev.reserve('synthetic-user', 1, 'category')).ask(
      { state: 'x', questions },
      AbortSignal.timeout(1000),
    ),
  ).rejects.toThrow(JevUpstreamError);
});

it('refuses a whole reservation over the limit before any request, and returns unsent requests', async () => {
  const request = vi.fn<typeof fetch>(async () =>
    reply({ model: jevModel, answers: validAnswers, usage: { input_tokens: 1, output_tokens: 1 } }),
  );
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(pinnedInstant);
  const { jev, store } = await client(request);
  await store.db
    .prepare('INSERT INTO category_usage VALUES(?,?,?)')
    .run('synthetic-user', pinnedSeoulDay, jevAccountDailyRequestLimit - 1);

  await expect(jev.reserve('synthetic-user', 2, 'category')).rejects.toThrow('한도');
  expect(request).not.toHaveBeenCalled();
  expect(await usage(store)).toBe(jevAccountDailyRequestLimit - 1);

  await store.db.prepare('UPDATE category_usage SET requests=0').run();
  const budget = await jev.reserve('synthetic-user', 3, 'category');
  await budget.ask({ state: 'x', questions }, AbortSignal.timeout(1000));
  await budget.finish();
  await budget.finish();

  expect(await usage(store)).toBe(1);
  await expect(budget.ask({ state: 'x', questions }, AbortSignal.timeout(1000))).rejects.toThrow(
    JevUpstreamError,
  );
});

it('counts a failed request and never sends without a key', async () => {
  const request = vi.fn<typeof fetch>(
    async () => new Response('upstream secret body', { status: 500 }),
  );
  const { jev, store } = await client(request);
  const budget = await jev.reserve('synthetic-user', 1, 'category');

  await expect(budget.ask({ state: 'x', questions }, AbortSignal.timeout(1000))).rejects.toThrow(
    'status 500',
  );
  await budget.finish();
  expect(await usage(store)).toBe(1);

  vi.stubEnv('TYPESAFE_API_KEY', '');
  await expect(jev.reserve('synthetic-user', 1, 'category')).rejects.toThrow(JevUpstreamError);
  expect(request).toHaveBeenCalledTimes(1);
});

it('reports a non-JSON answer as a contract failure', async () => {
  const { logger, lines } = capturedLog();
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret');
  const store = await openTestStore();
  stores.push(store);
  const jev = new JevClient(store, async () => new Response('<html>busy</html>'), logger);

  await expect(
    (await jev.reserve('synthetic-user', 1, 'extraction')).ask(
      { state: 'x', questions },
      AbortSignal.timeout(1000),
    ),
  ).rejects.toThrow(JevUpstreamError);
  expect(lines).toEqual([
    expect.objectContaining({ event: 'jev.call', outcome: 'invalid_response', httpStatus: 200 }),
  ]);
});

it('reports a body cut off mid-read as a network failure, not a contract failure', async () => {
  const { logger, lines } = capturedLog();
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret');
  const store = await openTestStore();
  stores.push(store);
  const cutOff = new ReadableStream({
    start(controller) {
      controller.error(new DOMException('The operation timed out.', 'TimeoutError'));
    },
  });
  const jev = new JevClient(store, async () => new Response(cutOff), logger);

  await expect(
    (await jev.reserve('synthetic-user', 1, 'extraction')).ask(
      { state: 'x', questions },
      AbortSignal.timeout(1000),
    ),
  ).rejects.toThrow('timed out');
  expect(lines).toEqual([
    expect.objectContaining({
      event: 'jev.call',
      outcome: 'network_error',
      httpStatus: 200,
      errorName: 'TimeoutError',
    }),
  ]);
});

it('reports an answer that fails the distribution check as invalid, once', async () => {
  const { logger, lines } = capturedLog();
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret');
  const store = await openTestStore();
  stores.push(store);
  const skewed = {
    ...validAnswers,
    category: { ...validAnswers.category, probabilities: { 카페: 0.5, 기타: 0.1 } },
  };
  const jev = new JevClient(
    store,
    async () =>
      reply({ model: jevModel, answers: skewed, usage: { input_tokens: 1, output_tokens: 1 } }),
    logger,
  );

  await expect(
    (await jev.reserve('synthetic-user', 1, 'extraction')).ask(
      { state: 'x', questions },
      AbortSignal.timeout(1000),
    ),
  ).rejects.toThrow(JevUpstreamError);
  expect(lines).toEqual([
    expect.objectContaining({
      event: 'jev.call',
      outcome: 'invalid_response',
      severity: 'WARNING',
    }),
  ]);
});

it('logs sizes and token counts for every feature but category', async () => {
  const { logger, lines } = capturedLog();
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret');
  const store = await openTestStore();
  stores.push(store);
  const jev = new JevClient(
    store,
    async () =>
      reply({
        model: jevModel,
        answers: validAnswers,
        usage: { input_tokens: 300, output_tokens: 40 },
      }),
    logger,
  );
  const runJob = async (feature: 'extraction' | 'category', calls: number) => {
    const budget = await jev.reserve('synthetic-user', calls, feature);
    for (let i = 0; i < calls; i++)
      await budget.ask({ state: 'x', questions }, AbortSignal.timeout(1000));
    await budget.finish();
  };

  await runJob('extraction', 1);
  expect(lines).toEqual([
    expect.objectContaining({
      feature: 'extraction',
      requestBytes: expect.any(Number),
      responseBytes: expect.any(Number),
      inputTokens: 300,
      outputTokens: 40,
      attempt: 1,
      reservedRequests: 1,
      questionCount: Object.keys(questions).length,
    }),
  ]);

  const categoryLines = async (calls: number) => {
    lines.length = 0;
    await runJob('category', calls);
    return lines.map(({ time: _time, latencyMs: _latency, ...line }) => line);
  };
  const single = await categoryLines(1);
  expect(single).toEqual([expect.objectContaining({ feature: 'category', outcome: 'answered' })]);
  expect(await categoryLines(3)).toEqual(single);
  for (const linkable of [
    'requestBytes',
    'responseBytes',
    'inputTokens',
    'outputTokens',
    'attempt',
    'reservedRequests',
    'questionCount',
    'providerRequestId',
  ])
    expect(single[0]).not.toHaveProperty(linkable);
});

it('reports an anonymous job by its first failure, once', async () => {
  const { logger, lines } = capturedLog();
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret');
  const store = await openTestStore();
  stores.push(store);
  const jev = new JevClient(store, async () => new Response('busy', { status: 503 }), logger);
  const budget = await jev.reserve('synthetic-user', 2, 'category');

  await expect(budget.ask({ state: 'x', questions }, AbortSignal.timeout(1000))).rejects.toThrow(
    JevUpstreamError,
  );
  expect(lines).toEqual([]);
  await budget.finish();
  await budget.finish();
  expect(lines).toEqual([
    expect.objectContaining({
      event: 'jev.call',
      feature: 'category',
      outcome: 'http_error',
      httpStatus: 503,
    }),
  ]);
});

it('reports an anonymous job stopped between calls as interrupted, not answered', async () => {
  const { logger, lines } = capturedLog();
  vi.stubEnv('TYPESAFE_API_KEY', 'test-secret');
  const store = await openTestStore();
  stores.push(store);
  const jev = new JevClient(
    store,
    async () =>
      reply({
        model: jevModel,
        answers: validAnswers,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    logger,
  );
  const budget = await jev.reserve('synthetic-user', 2, 'category');
  const controller = new AbortController();

  await budget.ask({ state: 'x', questions }, controller.signal);
  controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  await expect(budget.ask({ state: 'x', questions }, controller.signal)).rejects.toThrow(
    'timed out',
  );
  await budget.finish();

  expect(lines).toEqual([
    expect.objectContaining({
      feature: 'category',
      outcome: 'network_error',
      errorName: 'TimeoutError',
    }),
  ]);
});

it('returns a budget’s unsent requests once when two finishes overlap', async () => {
  const { jev, store } = await client(vi.fn<typeof fetch>());
  await jev.reserve('synthetic-user', 3, 'category');
  const budget = await jev.reserve('synthetic-user', 3, 'category');

  await Promise.all([budget.finish(), budget.finish()]);

  expect(await usage(store)).toBe(3);
});
