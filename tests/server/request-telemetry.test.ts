import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { request as httpRequest } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpanKind, trace } from '@opentelemetry/api';
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { createApp } from '../../server/app';
import { JevClient } from '../../server/model/jev-client';
import { capturedLog } from './captured-log';
import { ApiError } from '../../server/api-errors';
import { registerStaticWeb } from '../../server/static-web';
import {
  allowListedSpanExporter,
  startTracing,
  tracedFetch,
  type Tracing,
} from '../../server/telemetry/tracing';
import { categorySchema } from '../../domain/contracts';
import { jevModel } from '../../domain/jev-model';
import { categoryConsentVersion } from '../../domain/jev-category';
import { template } from '../../domain/templates';
import { openTestStore } from './test-store';
import { EmailVerification } from '../../server/account/email-verification';
import type { RecoveryMailDelivery } from '../../server/account/password-recovery-api';

const origin = 'http://127.0.0.1:5173';

const incomingTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';

const incomingSpanId = '00f067aa0ba902b7';

const account = {
  email: 'household.owner@example.test',
  name: '김가계',
  password: 'synthetic-password-123!',
};

const secrets = { ...account, merchant: '스타벅스 강남역점 010-9876-5432' };

const exporter = new InMemorySpanExporter();

const state: { tracing?: Tracing; server?: Awaited<ReturnType<typeof createApp>> } = {};

beforeAll(() => {
  state.tracing = startTracing({ sampleRatio: 1 }, exporter);
});

afterEach(async () => {
  await state.server?.app.close();
  await state.server?.store.close();
  state.server = undefined;
  exporter.reset();
  vi.useRealTimers();
});

async function start(
  options: {
    jevApiKey?: string;
    jevFetch?: typeof fetch;
    recoveryMail?: RecoveryMailDelivery;
  } = {},
) {
  const { logger, lines, raw } = capturedLog();
  state.server = await createApp({ store: await openTestStore(), logger, ...options });
  return { app: state.server.app, lines, raw };
}

async function finishedSpans(): Promise<ReadableSpan[]> {
  await state.tracing?.flush();
  return exporter.getFinishedSpans();
}

function events(lines: readonly Record<string, unknown>[]) {
  return lines.map(line => line.event);
}

function exportedText(spans: readonly ReadableSpan[]): string {
  return JSON.stringify(spans.map(span => [span.name, span.attributes, span.events]));
}

it('continues the load balancer trace from traceparent and returns its id', async () => {
  const { app, lines } = await start();
  const response = await app.inject({
    url: '/api/me',
    headers: {
      traceparent: `00-${incomingTraceId}-${incomingSpanId}-01`,
      origin: 'https://localhost',
      'x-speely-client': 'android/0.4.2',
      'user-agent':
        'Mozilla/5.0 (Linux; Android 15; SM-S921N Build/AP3A; wv) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36',
      'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8',
      'x-csrf-token': 'synthetic-csrf-value',
    },
  });

  expect(response.statusCode).toBe(401);
  expect(response.headers['x-trace-id']).toBe(incomingTraceId);
  const [span] = await finishedSpans();
  expect(span.name).toBe('GET /api/me');
  expect(span.kind).toBe(SpanKind.SERVER);
  expect(span.spanContext().traceId).toBe(incomingTraceId);
  expect(span.parentSpanContext?.spanId).toBe(incomingSpanId);
  const trace = {
    'logging.googleapis.com/trace': `projects/speely-test/traces/${incomingTraceId}`,
    'logging.googleapis.com/spanId': span.spanContext().spanId,
  };
  expect(lines).toEqual([
    expect.objectContaining({
      severity: 'INFO',
      event: 'request.refused',
      status: 401,
      errorName: 'ApiError',
      userMessage: '로그인이 필요합니다.',
      ...trace,
    }),
    expect.objectContaining({
      severity: 'INFO',
      event: 'http.request',
      method: 'GET',
      route: '/api/me',
      status: 401,
      httpVersion: '1.1',
      contentType: 'application/json',
      responseBytes: expect.any(Number),
      client: { kind: 'android', version: '0.4.2' },
      userAgentFamily: 'android-webview',
      acceptLanguage: 'ko-KR',
      hasSessionCookie: false,
      hasCsrfToken: true,
      operation: { type: 'request', method: 'GET', route: '/api/me', path: '/api/me' },
      runtime: expect.objectContaining({ node: process.version }),
      ...trace,
    }),
  ]);
  expect(JSON.stringify(lines)).not.toContain('synthetic-csrf-value');
});

it("accepts Google's X-Cloud-Trace-Context with a decimal span id", async () => {
  const { app } = await start();
  const response = await app.inject({
    url: '/api/me',
    headers: { 'x-cloud-trace-context': `${incomingTraceId}/1234567890123456789;o=1` },
  });

  expect(response.headers['x-trace-id']).toBe(incomingTraceId);
  const [span] = await finishedSpans();
  expect(span.parentSpanContext?.spanId).toBe(1234567890123456789n.toString(16).padStart(16, '0'));
});

it('starts a new trace when no header arrives and leaves health probes out', async () => {
  const { app, lines } = await start();
  const first = await app.inject({ url: '/api/me' });
  const health = await app.inject({ url: '/api/health' });

  expect(first.headers['x-trace-id']).toMatch(/^[0-9a-f]{32}$/);
  expect(first.headers['x-trace-id']).not.toBe(incomingTraceId);
  expect(health.headers['x-trace-id']).toMatch(/^[0-9a-f]{32}$/);
  expect(lines.filter(line => line.event === 'http.request').map(line => line.route)).toEqual([
    '/api/me',
  ]);
  expect((await finishedSpans()).map(span => span.name)).toEqual(['GET /api/me']);
});

it('records account events and spans without credentials, names or bodies', async () => {
  // A frozen clock, advanced a fixed step below, keeps sessionAgeSeconds exact however slow the host is.
  vi.useFakeTimers({ toFake: ['Date'] });
  const { app, lines, raw } = await start();
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: account,
  });
  const cookie = registered.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  const csrf = registered.json().csrf;
  const accountId = registered.json().user.id;
  await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin },
    payload: { email: secrets.email, password: 'wrong-password-123!' },
  });
  vi.setSystemTime(Date.now() + 2_400);
  const ledger = await app.inject({
    method: 'POST',
    url: '/api/groups',
    headers: { origin, cookie, 'x-csrf-token': csrf },
    payload: { name: `${secrets.name}네 가계부` },
  });

  expect(events(lines)).toEqual([
    'account.registered',
    'http.request',
    'account.sign_in_refused',
    'request.refused',
    'http.request',
    'ledger.created',
    'http.request',
  ]);
  expect(lines[2]).toMatchObject({ reason: 'credentials' });
  expect(lines[5]).toMatchObject({ accountId, ledgerId: ledger.json().id });
  expect(lines[6]).toMatchObject({
    route: '/api/groups',
    accountId,
    status: 200,
    hasSessionCookie: true,
    sessionAgeSeconds: 2,
    rateLimit: { limit: 300, remaining: 299 },
  });

  const spans = await finishedSpans();
  const ledgerRequest = spans.find(span => span.name === 'POST /api/groups');
  const children = spans.filter(
    span => span.parentSpanContext?.spanId === ledgerRequest?.spanContext().spanId,
  );
  expect(children.map(span => span.name).sort()).toEqual([
    'auth.session_check',
    'database.transaction',
  ]);
  expect(ledgerRequest?.attributes).toMatchObject({
    'http.route': '/api/groups',
    'http.response.status_code': 200,
    'speely.account_id': accountId,
  });

  const everything = raw.join('') + exportedText(spans);
  for (const secret of [...Object.values(secrets), cookie, csrf])
    expect(everything).not.toContain(secret);
});

it('logs the categorization agreement once, from sign-up or the in-app prompt', async () => {
  const { app, lines } = await start();
  await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { ...account, categoryConsent: 'categories-v1' },
  });
  const later = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { ...account, email: 'later-agreement@example.test' },
  });
  const headers = {
    origin,
    cookie: later.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': later.json().csrf,
  };
  for (let i = 0; i < 2; i++)
    await app.inject({
      method: 'PUT',
      url: '/api/consent/categories',
      headers,
      payload: { version: 'categories-v1' },
    });

  const granted = lines.filter(line => line.event === 'consent.granted');
  expect(granted).toEqual([
    expect.objectContaining({ consentVersion: 'categories-v1', accountId: expect.any(String) }),
    expect.objectContaining({ consentVersion: 'categories-v1', accountId: later.json().user.id }),
  ]);
});

it('stamps events from deeper layers with the API call they serve, path ids included', async () => {
  const { app, lines } = await start();
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: account,
  });
  const headers = {
    origin,
    cookie: registered.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': registered.json().csrf,
  };
  const ledgerId = (
    await app.inject({ method: 'POST', url: '/api/groups', headers, payload: { name: '가계부' } })
  ).json().id;
  const saved = await app.inject({
    method: 'POST',
    url: `/api/groups/${ledgerId}/transactions?view=${encodeURIComponent(secrets.merchant)}`,
    headers,
    payload: {
      transactions: [
        {
          clientId: '0d4f2b1e-7c39-4f0a-9a51-3b8e2c6d1f70',
          merchant: secrets.merchant,
          issuer: '테스트카드',
          amount: 4500,
          currency: 'KRW',
          date: '2026-10-01',
          time: null,
          kind: 'purchase',
          installments: 1,
          category: '식비',
          classification: 'suggested',
          source: 'manual',
          sourceKey: null,
          refundOf: null,
        },
      ],
    },
  });

  expect(saved.statusCode).toBe(200);
  const event = lines.find(line => line.event === 'transactions.saved');
  expect(event).toMatchObject({
    operation: {
      type: 'request',
      method: 'POST',
      route: '/api/groups/:groupId/transactions',
      path: `/api/groups/${ledgerId}/transactions`,
    },
    'logging.googleapis.com/trace': `projects/speely-test/traces/${String(saved.headers['x-trace-id'])}`,
  });
  expect(raw(lines)).not.toContain('스타벅스');
  expect(raw(lines)).not.toContain('view=');
});

it('records a checkpoint, with only its ids, for each state change a flow is rebuilt from', async () => {
  const { app, lines, raw } = await start();
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: account,
  });
  const accountId = registered.json().user.id;
  const cookieOf = (response: { cookies: { name: string; value: string }[] }) =>
    response.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  const headers = { origin, cookie: cookieOf(registered), 'x-csrf-token': registered.json().csrf };
  const ledgerId = (
    await app.inject({ method: 'POST', url: '/api/groups', headers, payload: { name: '가계부' } })
  ).json().id;
  const ledgerUrl = `/api/groups/${ledgerId}`;
  const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers, ...(payload ? { payload } : {}) });

  const category = await send('POST', `${ledgerUrl}/categories`, {
    name: secrets.merchant,
    baseCategory: '식비',
  });
  await send('PUT', `${ledgerUrl}/categories/${category.json().id}`, {
    name: '학교 간식',
    archived: false,
    revision: 1,
  });
  const invite = await send('POST', `${ledgerUrl}/invites`);
  await send('POST', `${ledgerUrl}/invites/revoke`, { inviteId: invite.json().id });
  const rule = await send('POST', `${ledgerUrl}/rules`, {
    merchantContains: secrets.merchant,
    maxAmount: null,
    startHour: null,
    endHour: null,
    category: '카페',
  });
  await send('DELETE', `${ledgerUrl}/rules/${rule.json().id}`);
  const dashboardId = '6f1c3c4e-2b8a-4d5e-9f0a-1b2c3d4e5f60';
  await send('PUT', `${ledgerUrl}/dashboards/${dashboardId}`, {
    revision: 0,
    document: template('paper'),
  });
  const newPassword = 'synthetic-password-456!';
  const changed = await send('POST', '/api/auth/password', {
    currentPassword: account.password,
    newPassword,
  });
  await app.inject({
    method: 'POST',
    url: '/api/auth/logout',
    headers: { ...headers, cookie: cookieOf(changed), 'x-csrf-token': changed.json().csrf },
  });

  const categoryId = category.json().id;
  const ruleId = rule.json().id;
  const checkpoints = lines.filter(
    line => line.event !== 'http.request' && line.event !== 'account.registered',
  );
  expect(checkpoints).toEqual([
    expect.objectContaining({ event: 'ledger.created' }),
    expect.objectContaining({ event: 'ledger.category_added', accountId, ledgerId, categoryId }),
    expect.objectContaining({ event: 'ledger.category_updated', accountId, ledgerId, categoryId }),
    expect.objectContaining({ event: 'ledger.invite_created', accountId, ledgerId }),
    expect.objectContaining({ event: 'ledger.invite_revoked', accountId, ledgerId }),
    expect.objectContaining({ event: 'rule.added', accountId, ledgerId, ruleId }),
    expect.objectContaining({ event: 'rule.deleted', accountId, ledgerId, ruleId }),
    expect.objectContaining({
      event: 'dashboard.saved',
      accountId,
      ledgerId,
      dashboardId,
      revision: 1,
    }),
    expect.objectContaining({ event: 'account.password_changed', accountId }),
    expect.objectContaining({ event: 'account.signed_out', accountId }),
  ]);
  expect(lines.filter(line => line.event === 'http.request').map(line => line.status)).toEqual(
    Array.from({ length: 11 }, () => 200),
  );
  for (const secret of [...Object.values(secrets), newPassword, invite.json().token])
    expect(raw.join('')).not.toContain(secret);
});

it('records a checkpoint for each repeat of an idempotent change, never its key', async () => {
  const { app, lines, raw } = await start();
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: account,
  });
  const accountId = registered.json().user.id;
  const cookie = registered.cookies.map(entry => `${entry.name}=${entry.value}`).join('; ');
  const headers = { origin, cookie, 'x-csrf-token': registered.json().csrf };
  const ledgerId = (
    await app.inject({ method: 'POST', url: '/api/groups', headers, payload: { name: '가계부' } })
  ).json().id;
  const receiptToken = 'c'.repeat(64);
  const send = (method: 'POST' | 'PUT', url: string, payload: object) =>
    app.inject({ method, url, headers, payload });

  for (let i = 0; i < 2; i++) {
    await send('POST', '/api/account/device-erasure-key', { ownerId: accountId, receiptToken });
    await send('PUT', '/api/consent/categories', { version: categoryConsentVersion });
  }
  await send('POST', `/api/groups/${ledgerId}/design/review`, {
    request: '이번 달 식비 요약',
    texts: ['   '],
  });

  const checkpoints = lines.filter(
    line => !['http.request', 'account.registered', 'ledger.created'].includes(String(line.event)),
  );
  const consentVersion = categoryConsentVersion;
  expect(checkpoints).toEqual([
    expect.objectContaining({
      event: 'account.device_erasure_key_linked',
      accountId,
      outcome: 'linked',
    }),
    expect.objectContaining({ event: 'consent.granted', accountId, consentVersion }),
    expect.objectContaining({
      event: 'account.device_erasure_key_linked',
      accountId,
      outcome: 'already_linked',
    }),
    expect.objectContaining({ event: 'consent.already_granted', accountId, consentVersion }),
    expect.objectContaining({
      event: 'design.reviewed',
      accountId,
      ledgerId,
      outcome: 'no_new_text',
      textCount: 0,
    }),
  ]);
  expect(lines.filter(line => line.event === 'http.request').map(line => line.status)).toEqual(
    Array.from({ length: 7 }, () => 200),
  );
  expect(raw.join('')).not.toContain(receiptToken);
});

it('records each recovery request outcome as a reason class, never the address', async () => {
  const { app, lines, raw } = await start({ recoveryMail: { sendPasswordReset: async () => {} } });
  const request = () =>
    app.inject({
      method: 'POST',
      url: '/api/auth/recovery/request',
      headers: { origin },
      payload: { email: account.email },
    });
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: account,
  });
  const accountId = registered.json().user.id;

  const statuses = [(await request()).statusCode];
  if (!state.server) throw new Error('server not started');
  const proof = await EmailVerification.create(state.server.store);
  await proof.confirm(accountId, (await proof.issue(accountId, async () => true)).token);
  for (let i = 0; i < 2; i++) statuses.push((await request()).statusCode);

  expect(statuses).toEqual([200, 200, 200]);
  expect(
    lines.filter(line => line.event === 'account.recovery_requested').map(line => line.outcome),
  ).toEqual(['not_eligible', 'mail_queued', 'cooldown']);
  expect(raw.join('')).not.toContain(account.email);
});

it('warns, without the address, when a full mail queue drops a recovery mail', async () => {
  const mailQueueCapacity = 20;
  const pendingDelivery = (_message: unknown, options: { signal: AbortSignal }) =>
    new Promise<void>((_resolve, reject) =>
      options.signal.addEventListener('abort', () => reject(options.signal.reason)),
    );
  const { app, lines, raw } = await start({ recoveryMail: { sendPasswordReset: pendingDelivery } });
  if (!state.server) throw new Error('server not started');
  const proof = await EmailVerification.create(state.server.store);
  const emails = Array.from(
    { length: mailQueueCapacity + 1 },
    (_unused, index) => `recovery.${index}@example.test`,
  );

  for (const [index, email] of emails.entries()) {
    const remoteAddress = `10.0.0.${index + 1}`;
    const registered = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin },
      remoteAddress,
      payload: { ...account, email },
    });
    const accountId = registered.json().user.id;
    await proof.confirm(accountId, (await proof.issue(accountId, async () => true)).token);
    await app.inject({
      method: 'POST',
      url: '/api/auth/recovery/request',
      headers: { origin },
      remoteAddress,
      payload: { email },
    });
  }

  const outcomes = lines.filter(line => line.event === 'account.recovery_requested');
  expect(outcomes.at(-1)).toEqual(
    expect.objectContaining({ severity: 'WARNING', outcome: 'mail_busy' }),
  );
  expect(outcomes.slice(0, -1).map(line => line.outcome)).toEqual(
    Array.from({ length: mailQueueCapacity }, () => 'mail_queued'),
  );
  for (const email of emails) expect(raw.join('')).not.toContain(email);
});

it('records why a join was refused as a fixed reason class, never the invite code', async () => {
  const { app, lines, raw } = await start();
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: account,
  });
  const accountId = registered.json().user.id;
  const cookie = registered.cookies.map(entry => `${entry.name}=${entry.value}`).join('; ');
  const headers = { origin, cookie, 'x-csrf-token': registered.json().csrf };
  const ledgerId = (
    await app.inject({ method: 'POST', url: '/api/groups', headers, payload: { name: '가계부' } })
  ).json().id;
  const invite = await app.inject({
    method: 'POST',
    url: `/api/groups/${ledgerId}/invites`,
    headers,
  });

  const refused = await app.inject({
    method: 'POST',
    url: '/api/invites/join',
    headers,
    payload: { token: invite.json().token },
  });

  expect(refused.statusCode).toBe(409);
  expect(lines.find(line => line.event === 'ledger.join_refused')).toEqual(
    expect.objectContaining({ accountId, reason: 'own_invite' }),
  );
  expect(raw.join('')).not.toContain(invite.json().token);
});

it('keeps the typed path of a wildcard route out of every line', async () => {
  const { app, lines, raw } = await start();
  const root = await mkdtemp(join(tmpdir(), 'speely-telemetry-static-'));

  try {
    await writeFile(join(root, 'index.html'), '<!doctype html><title>fixture</title>');
    await registerStaticWeb(app, root);
    const typedPath = `/${encodeURIComponent(account.name)}/${encodeURIComponent(account.email)}`;
    await app.inject({ url: typedPath });

    const request = lines.find(line => line.event === 'http.request');
    expect(request).toMatchObject({ operation: { type: 'request', route: '/*' } });
    expect(request?.operation).not.toHaveProperty('path');
    expect(raw.join('')).not.toContain(typedPath);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps a path whose parameter is not an id out of every line', async () => {
  const { app, lines, raw } = await start();
  const typedPath = `/api/groups/${encodeURIComponent(account.email)}/transactions`;
  await app.inject({ url: typedPath });

  const request = lines.find(line => line.event === 'http.request');
  expect(request).toMatchObject({
    operation: { type: 'request', route: '/api/groups/:groupId/transactions' },
  });
  expect(request?.operation).not.toHaveProperty('path');
  expect(raw.join('')).not.toContain(encodeURIComponent(account.email));
});

it('logs a request the client abandons once, as 499', async () => {
  const { app, lines } = await start();
  const handler = { release: () => {} };
  const handlerStarted = new Promise<void>(resolveStarted => {
    app.get('/synthetic-slow', async () => {
      resolveStarted();
      await new Promise<void>(resolveRelease => {
        handler.release = resolveRelease;
      });
      return { done: true };
    });
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('expected a TCP address');

  const abandoned = httpRequest({ host: '127.0.0.1', port: address.port, path: '/synthetic-slow' });
  abandoned.on('error', () => {
    // The test destroys this request on purpose; its socket error is the point.
  });
  abandoned.end();
  await handlerStarted;
  abandoned.destroy();
  await vi.waitFor(() =>
    expect(lines.filter(line => line.event === 'http.request')).toHaveLength(1),
  );
  handler.release();
  await new Promise(resolveTick => setTimeout(resolveTick, 50));

  const requests = lines.filter(line => line.event === 'http.request');
  expect(requests).toEqual([
    expect.objectContaining({ route: '/synthetic-slow', status: 499, aborted: true }),
  ]);
});

it('logs unexpected failures with a stack at ERROR and returns the trace id', async () => {
  const { app, lines } = await start();
  app.get('/synthetic-failure', async () => {
    throw new Error(`lost ${secrets.email}`);
  });
  const response = await app.inject({ url: '/synthetic-failure' });

  expect(response.statusCode).toBe(500);
  expect(response.json()).toEqual({ error: '요청을 처리하지 못했습니다.' });
  const traceId = response.headers['x-trace-id'];
  expect(lines.map(line => [line.severity, line.event])).toEqual([
    ['ERROR', 'server.error'],
    ['ERROR', 'http.request'],
  ]);
  expect(lines[0]).toMatchObject({
    route: '/synthetic-failure',
    serviceContext: { service: 'speely-server' },
    'logging.googleapis.com/trace': `projects/speely-test/traces/${String(traceId)}`,
  });
  expect(String(lines[0].message)).toMatch(/^Error: \[message withheld\]\n\s+at /);
  expect(String(lines[0].message)).not.toContain(secrets.email);
});

it('logs a handled 5xx refusal once as a warning, never as a server error', async () => {
  const { app, lines } = await start();
  app.get('/synthetic-unavailable', async () => {
    throw new ApiError(503, '잠시 후 다시 시도하세요.');
  });
  const response = await app.inject({ url: '/synthetic-unavailable' });

  expect(response.statusCode).toBe(503);
  expect(events(lines)).not.toContain('server.error');
  expect(lines.find(line => line.event === 'request.refused')).toMatchObject({
    severity: 'WARNING',
    status: 503,
  });
});

it('logs rate-limit hits by route', async () => {
  const { app, lines } = await start();
  for (let i = 0; i < 4; i++)
    await app.inject({
      method: 'POST',
      url: '/api/auth/recovery/request',
      headers: { origin },
      payload: { email: secrets.email },
    });

  expect(lines.filter(line => line.event === 'rate_limit.hit')).toEqual([
    expect.objectContaining({ route: '/api/auth/recovery/request' }),
  ]);
  expect(raw(lines)).not.toContain(secrets.email);
});

function raw(lines: readonly Record<string, unknown>[]): string {
  return JSON.stringify(lines);
}

function jevAnswer(): Response {
  return new Response(
    JSON.stringify({
      model: jevModel,
      answers: {
        category: {
          type: 'choice',
          choice: '식비',
          confidence: 0.9,
          probabilities: Object.fromEntries(
            categorySchema.options.map(option => [option, option === '식비' ? 1 : 0]),
          ),
        },
      },
      usage: { input_tokens: 120, output_tokens: 10 },
    }),
  );
}

const categoryQuestion = {
  category: {
    type: 'choice' as const,
    instructions: '카테고리 하나를 고르세요.',
    criteria: Object.fromEntries(categorySchema.options.map(option => [option, option])),
  },
};

it('carries the trace to Jev as a client span for a linkable feature', async () => {
  const jevFetch = vi.fn<typeof fetch>(async () => jevAnswer());
  const store = await openTestStore();
  const jev = new JevClient(store, { apiKey: 'synthetic-key-never-logged', request: jevFetch });

  await trace.getTracer('test').startActiveSpan('synthetic-parent', async parent => {
    await (
      await jev.reserve('synthetic-user', 1, 'extraction')
    ).ask({ state: 'x', questions: categoryQuestion }, AbortSignal.timeout(1000));
    parent.end();
  });
  await store.close();

  expect(jevFetch.mock.calls[0][1]?.headers).toMatchObject({
    traceparent: expect.stringMatching(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/),
  });
  const jevSpan = (await finishedSpans()).find(span => span.name === 'jev.request');
  expect(jevSpan?.kind).toBe(SpanKind.CLIENT);
  expect(jevSpan?.attributes).toMatchObject({
    'server.address': 'api.typesafe.ai',
    'http.response.status_code': 200,
  });
});

it('logs one categorization Jev line per request, with no span or trace sent per merchant', async () => {
  const jevFetch = vi.fn<typeof fetch>(async () => jevAnswer());
  const { app, lines } = await start({ jevApiKey: 'synthetic-key-never-logged', jevFetch });
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: { ...account, categoryConsent: 'categories-v1' },
  });
  const response = await app.inject({
    method: 'POST',
    url: '/api/categories/suggest',
    headers: {
      origin,
      cookie: registered.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
      'x-csrf-token': registered.json().csrf,
      traceparent: `00-${incomingTraceId}-${incomingSpanId}-01`,
    },
    payload: { merchants: [secrets.merchant, '합성 김밥', '합성 버스'] },
  });

  expect(response.statusCode).toBe(200);
  expect(jevFetch).toHaveBeenCalledTimes(3);
  for (const [, init] of jevFetch.mock.calls)
    expect(init?.headers).not.toHaveProperty('traceparent');
  const spanNames = (await finishedSpans()).map(span => span.name);
  expect(spanNames).not.toContain('jev.request');
  const jevCalls = lines.filter(line => line.event === 'jev.call');
  expect(jevCalls).toHaveLength(1);
  expect(Object.keys(jevCalls[0]).sort()).toEqual(
    [
      'event',
      'feature',
      'latencyMs',
      'logging.googleapis.com/trace',
      'logging.googleapis.com/spanId',
      'logging.googleapis.com/trace_sampled',
      'message',
      'model',
      'operation',
      'outcome',
      'runtime',
      'severity',
      'time',
    ].sort(),
  );
  expect(jevCalls[0]).toMatchObject({
    feature: 'category',
    outcome: 'answered',
    'logging.googleapis.com/trace': `projects/speely-test/traces/${incomingTraceId}`,
  });
  const logged = raw(lines);
  expect(logged).not.toContain('스타벅스');
  expect(logged).not.toContain('synthetic-key-never-logged');
});

it('injects traceparent into Headers and tuple headers alike', async () => {
  const sent: HeadersInit[] = [];
  const request = tracedFetch('mail.send', async (_input, init) => {
    sent.push(init?.headers ?? {});
    return new Response('{}');
  });
  await request('https://api.resend.com/emails', { headers: new Headers({ 'x-synthetic': '1' }) });
  await request('https://api.resend.com/emails', { headers: [['x-synthetic', '1']] });

  expect(new Headers(sent[0]).get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  expect(new Headers(sent[1]).get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  expect(new Headers(sent[1]).get('x-synthetic')).toBe('1');
});

it('strips attributes, events and status messages that are not allow-listed before export', async () => {
  const inner = new InMemorySpanExporter();
  const guarded = allowListedSpanExporter(inner);
  const { app } = await start();
  await app.inject({ url: '/api/me' });
  const span = (await finishedSpans()).find(finished => finished.name === 'GET /api/me');
  if (!span) throw new Error('the request span was not exported');
  const leaky = Object.create(span, {
    attributes: { value: { ...span.attributes, 'enduser.email': secrets.email } },
    events: { value: [{ name: 'exception', attributes: { message: secrets.email } }] },
    status: { value: { code: 2, message: secrets.email } },
  });

  await new Promise(resolve => guarded.export([leaky], resolve));
  const [exported] = inner.getFinishedSpans();
  expect(exported.attributes).not.toHaveProperty('enduser.email');
  expect(exported.attributes).toHaveProperty('http.route', '/api/me');
  expect(exported.events).toEqual([]);
  expect(exported.status).toEqual({ code: 2 });
  expect(exported.spanContext().traceId).toBe(span.spanContext().traceId);
});

it("records a refused design review as its outcome, text count and each text's source, size and echo kind, never the text", async () => {
  const generatedText = '합성 다이어리 제목을 봄으로 해 줘';
  const jevFetch = vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify({
          model: jevModel,
          answers: { diaryText: { type: 'noul', noul: 0.15 } },
          usage: { input_tokens: 120, output_tokens: 10 },
        }),
      ),
  );
  const { app, lines } = await start({ jevApiKey: 'synthetic-key-never-logged', jevFetch });
  const registered = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin },
    payload: account,
  });
  const headers = {
    origin,
    cookie: registered.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
    'x-csrf-token': registered.json().csrf,
  };
  const ledgerId = (
    await app.inject({ method: 'POST', url: '/api/groups', headers, payload: { name: '가계부' } })
  ).json().id;

  const response = await app.inject({
    method: 'POST',
    url: `/api/groups/${ledgerId}/design/review`,
    headers,
    payload: {
      request: generatedText,
      texts: [generatedText, generatedText, '봄으로', '합성 메모'],
      sources: ['widget_content', 'diary_title', 'widget_title', 'merchant'],
    },
  });
  const mismatched = await app.inject({
    method: 'POST',
    url: `/api/groups/${ledgerId}/design/review`,
    headers,
    payload: { request: generatedText, texts: [generatedText], sources: [] },
  });

  expect(response.statusCode).toBe(422);
  expect(mismatched.statusCode).toBe(400);
  expect(lines).toContainEqual(
    expect.objectContaining({
      event: 'design.reviewed',
      accountId: registered.json().user.id,
      ledgerId,
      outcome: 'refused',
      textCount: 3,
      textShapes: [
        { source: 'widget_content', sizeBytes: 47, requestEcho: 'whole_request' },
        { source: 'diary_title', sizeBytes: 47, requestEcho: 'whole_request' },
        { source: 'widget_title', sizeBytes: 9, requestEcho: 'request_span' },
        { source: 'merchant', sizeBytes: 13, requestEcho: 'not_in_request' },
      ],
    }),
  );
  expect(raw(lines)).not.toContain(generatedText);
  expect(raw(lines)).not.toContain('합성 메모');
});
