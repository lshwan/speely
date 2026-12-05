import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import { randomUUID } from 'node:crypto';
import { createApp } from '../../server/app';
import { apiSend } from '../../app/api';
import { acknowledgementSchema } from '../../domain/contracts';
import {
  categorizationLogStream,
  createCategorizationLog,
  type CategorizationLog,
} from '../../server/telemetry/categorization-log';
import { seoulDate } from '../../domain/ledger';
import { categoryExamplesVersion } from '../../domain/jev-category-examples';
import { jevModel } from '../../domain/jev-model';
import { capturedLog } from './captured-log';
import { chatJevDouble, jevDouble } from './jev-double';
import { openTestStore } from './test-store';

const origin = 'http://127.0.0.1:5173';

const account = {
  name: '김가계',
  email: 'categorizer@example.test',
  password: 'synthetic-password-123!',
};

const business = '가나다커피 역삼점';

const personTransfer = '토스 송금 박지성';

const personName = '최민서';

const state: {
  server?: Awaited<ReturnType<typeof createApp>>;
  categorizationLog?: CategorizationLog;
} = {};

afterEach(async () => {
  state.categorizationLog?.stop();
  await state.server?.app.close();
  await state.server?.store.close();
  state.server = undefined;
  state.categorizationLog = undefined;
  vi.unstubAllGlobals();
});

function capturedCategorizationLog() {
  const written: string[] = [];
  const categorizationLog = createCategorizationLog({ write: line => written.push(line) });
  state.categorizationLog = categorizationLog;
  const entries = () =>
    written.map(line => {
      const entry: Record<string, unknown> = JSON.parse(line);
      return entry;
    });
  return { categorizationLog, written, entries };
}

async function start(categorizationLog: CategorizationLog, jevFetch: typeof fetch) {
  const general = capturedLog();
  state.server = await createApp({
    store: await openTestStore(),
    logger: general.logger,
    categorizationLog,
    jevApiKey: 'synthetic-key',
    jevFetch,
  });
  const registered = await state.server.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { ...account, categoryConsent: 'categories-v1' },
  });
  const headers = {
    origin,
    cookie: registered.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': registered.json().csrf,
  };
  return { app: state.server.app, headers, general, accountId: registered.json().user.id };
}

it('writes anonymous suggestions and outcomes linked only by the batch id, after a flush', async () => {
  const { categorizationLog, written, entries } = capturedCategorizationLog();
  const { app, headers, general, accountId } = await start(
    categorizationLog,
    jevDouble(() => '카페'),
  );
  const batchId = randomUUID();

  const suggested = await app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers,
    payload: { merchants: [business, personTransfer, personName], batchId },
  });
  expect(suggested.statusCode).toBe(200);
  const feedback = await app.inject({
    method: 'POST',
    url: '/api/categories/feedback',
    headers,
    payload: {
      batchId,
      choices: [
        { position: 0, suggested: '카페', final: '카페' },
        { position: 0, suggested: '카페', final: '식비' },
      ],
    },
  });
  expect(feedback.statusCode).toBe(200);
  expect(feedback.json()).toEqual({ ok: true });
  expect(written).toEqual([]);

  categorizationLog.flush();
  const day = seoulDate(new Date());
  const byKind = (kind: string) => entries().filter(entry => entry.kind === kind);
  expect(byKind('suggestion')).toEqual([
    {
      severity: 'INFO',
      logStream: categorizationLogStream,
      message: categorizationLogStream,
      kind: 'suggestion',
      batchId,
      position: 0,
      merchant: business,
      suggestedCategory: '카페',
      confidence: 0.9,
      alternatives: expect.any(Array),
      categoryListVersion: categoryExamplesVersion,
      model: jevModel,
      day,
    },
  ]);
  expect(
    byKind('outcome').map(entry => [entry.position, entry.finalCategory, entry.outcome]),
  ).toEqual(
    expect.arrayContaining([
      [0, '카페', 'accepted'],
      [0, '식비', 'changed'],
    ]),
  );
  expect(byKind('dropped')).toEqual([expect.objectContaining({ droppedCount: 2, day })]);

  const anonymous = written.join('');
  for (const linked of [
    accountId,
    account.email,
    account.name,
    personTransfer,
    personName,
    String(suggested.headers['x-trace-id']),
  ])
    expect(anonymous).not.toContain(linked);
  expect(anonymous).not.toMatch(/T\d{2}:\d{2}/);

  const requestLogs = general.raw.join('');
  for (const merchant of [business, personTransfer, personName, batchId])
    expect(requestLogs).not.toContain(merchant);
  const jevCall = general.lines.find(line => line.event === 'jev.call');
  expect(jevCall).toMatchObject({ feature: 'category', outcome: 'answered' });
  for (const linkable of [
    'requestBytes',
    'responseBytes',
    'inputTokens',
    'outputTokens',
    'attempt',
    'reservedRequests',
    'questionCount',
  ])
    expect(jevCall).not.toHaveProperty(linkable);
  for (const route of ['/api/categories/suggest', '/api/categories/feedback']) {
    const request = general.lines.find(
      line => line.event === 'http.request' && line.route === route,
    );
    expect(request).toMatchObject({ status: expect.any(Number), latencyMs: expect.any(Number) });
    for (const linkable of [
      'requestBytes',
      'responseBytes',
      'accountId',
      'ledgerId',
      'sessionAgeSeconds',
      'rateLimit',
    ])
      expect(request).not.toHaveProperty(linkable);
  }
});

it('records nothing for an older client that sends no batch id and never showed the disclosure', async () => {
  const { categorizationLog, written } = capturedCategorizationLog();
  const { app, headers } = await start(
    categorizationLog,
    jevDouble(() => '카페'),
  );
  const suggested = await app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers,
    payload: { merchants: [business] },
  });
  categorizationLog.flush();

  expect(suggested.statusCode).toBe(200);
  expect(written).toEqual([]);
});

it('records nothing and asks Jev nothing for an account that never agreed', async () => {
  const { categorizationLog, written } = capturedCategorizationLog();
  const jevFetch = vi.fn(jevDouble(() => '카페'));
  const { app } = await start(categorizationLog, jevFetch);
  const unagreed = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { ...account, email: 'never-agreed@example.test' },
  });
  const suggested = await app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers: {
      origin,
      cookie: unagreed.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
      'x-csrf-token': unagreed.json().csrf,
    },
    payload: { merchants: [business, personName], batchId: randomUUID() },
  });
  categorizationLog.flush();

  expect(suggested.statusCode).toBe(403);
  expect(jevFetch).not.toHaveBeenCalled();
  expect(written).toEqual([]);
});

it('counts an entry the schema refuses as dropped instead of writing it', () => {
  const { categorizationLog, entries } = capturedCategorizationLog();
  categorizationLog.recordSuggestions({
    batchId: randomUUID(),
    model: 'not a model id',
    suggestions: [
      { position: 0, merchant: business, category: '카페', confidence: 0.9, probabilities: {} },
    ],
  });
  categorizationLog.flush();

  expect(entries()).toEqual([expect.objectContaining({ kind: 'dropped', droppedCount: 1 })]);
});

it('refuses feedback that carries anything but positions and categories', async () => {
  const { categorizationLog, entries } = capturedCategorizationLog();
  const { app, headers } = await start(
    categorizationLog,
    jevDouble(() => '카페'),
  );
  for (const payload of [
    {
      batchId: randomUUID(),
      choices: [{ position: 0, suggested: '카페', final: '카페', merchant: business }],
    },
    { batchId: 'not-a-uuid', choices: [{ position: 0, suggested: '카페', final: '카페' }] },
    { batchId: randomUUID(), choices: [{ position: 10, suggested: '카페', final: '카페' }] },
    { batchId: randomUUID(), choices: [{ position: 0, suggested: '카페', final: '술값' }] },
  ])
    expect(
      (await app.inject({ method: 'POST', url: '/api/categories/feedback', headers, payload }))
        .statusCode,
    ).toBe(400);
  expect(
    (
      await app.inject({
        method: 'POST',
        url: '/api/categories/feedback',
        headers: { origin },
        payload: {
          batchId: randomUUID(),
          choices: [{ position: 0, suggested: '카페', final: '카페' }],
        },
      })
    ).statusCode,
  ).toBe(401);

  categorizationLog.flush();
  expect(entries()).toEqual([]);
});

it('records nothing from extraction, column suggestion or ledger chat, and logs none of their text', async () => {
  const { categorizationLog, written } = capturedCategorizationLog();
  const jevFetch = chatJevDouble();
  const { app, headers, general } = await start(categorizationLog, jevFetch);
  const cardText = '신한카드 승인 6,800원 가나다커피 역삼점';
  const header = '담당자 최민서';
  const question = '최민서가 지난달 쓴 돈';
  const ledgerId = (
    await app.inject({ method: 'POST', url: '/api/groups', headers, payload: { name: '가계부' } })
  ).json().id;

  await app.inject({
    method: 'POST',
    url: '/api/extraction/read',
    headers,
    payload: { text: cardText },
  });
  await app.inject({
    method: 'POST',
    url: '/api/extraction/columns',
    headers,
    payload: { headers: ['가맹점', '이용금액', header] },
  });
  await app.inject({
    method: 'POST',
    url: `/api/groups/${ledgerId}/chat`,
    headers,
    payload: { prompt: question },
  });
  categorizationLog.flush();

  expect(jevFetch).toHaveBeenCalled();
  expect(
    new Set(general.lines.filter(line => line.event === 'jev.call').map(line => line.feature)),
  ).toEqual(new Set(['extraction', 'columns', 'chat']));
  expect(written).toEqual([]);
  for (const text of [cardText, '가나다커피', header, question])
    expect(general.raw.join('')).not.toContain(text);
});

it('flushes a full buffer early and shuffles across batches', () => {
  const written: string[] = [];
  const categorizationLog = createCategorizationLog({ write: line => written.push(line) });
  state.categorizationLog = categorizationLog;
  const choices = Array.from({ length: 100 }, (_unused, index) => ({
    position: index % 10,
    suggested: '카페' as const,
    final: '카페' as const,
  }));
  for (let i = 0; i < 50; i++) categorizationLog.recordOutcomes({ batchId: randomUUID(), choices });

  expect(written).toHaveLength(5000);
  const positions = written.slice(0, 100).map(line => JSON.parse(line).position);
  expect(positions).not.toEqual(choices.map(choice => choice.position));
});

it('answers feedback with a body the client can read', async () => {
  const { categorizationLog } = capturedCategorizationLog();
  const { app, headers } = await start(
    categorizationLog,
    jevDouble(() => '카페'),
  );
  const payload = {
    batchId: randomUUID(),
    choices: [{ position: 0, suggested: '카페', final: '카페' }],
  };
  const reply = await app.inject({
    method: 'POST',
    url: '/api/categories/feedback',
    headers,
    payload,
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(reply.body || null, {
          status: reply.statusCode,
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );

  await expect(
    apiSend(acknowledgementSchema, '/categories/feedback', { method: 'POST', body: payload }),
  ).resolves.toEqual({});
});
