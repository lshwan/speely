import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  categorizeMerchants,
  readJson,
  type StagingSession,
} from '../../scripts/operations/staging/staging-api';

const session: StagingSession = {
  origin: 'https://staging.example.test',
  cookie: 'speely_session=synthetic',
  csrf: 'synthetic-csrf',
};

const serverTrace = { 'x-trace-id': '0af7651916cd43dd8448eb211c80319c' };

const loadBalancerUnavailable = () => new Response('no healthy upstream', { status: 503 });

const categoryServiceUnavailable = (headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: '분류 서버를 준비 중이에요.' }), {
    status: 503,
    headers: { ...serverTrace, ...headers },
  });

const answered = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: serverTrace });

const suggested = () =>
  answered({ model: 'jev', categories: [{ category: '식비', confidence: 0.9 }] });

/** A fetch stub that gives each answer once, in order. */
function stubFetch(...answers: ReadonlyArray<() => Response>) {
  const pending = [...answers];
  const fetchStub = vi.fn(async (_url: URL, _init: RequestInit) => {
    const next = pending.shift();
    if (!next) throw new TypeError('the test stubbed no further answer');
    return next();
  });
  vi.stubGlobal('fetch', fetchStub);
  return fetchStub;
}

/** Runs the call to its end while fake time passes, so its waits take no real time. */
async function settle<Value>(call: Promise<Value>): Promise<PromiseSettledResult<Value>> {
  const outcome = Promise.allSettled([call]);
  await vi.runAllTimersAsync();
  const [settled] = await outcome;
  return settled;
}

/** The resend lines the script printed, kept out of the test output. */
function capturedWarnings() {
  return vi.spyOn(console, 'warn').mockImplementation(() => undefined);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('staging API answers worth sending again', () => {
  it('resends a categorization the load balancer refused before any server saw it, unchanged', async () => {
    const warnings = capturedWarnings();
    const fetchStub = stubFetch(loadBalancerUnavailable, loadBalancerUnavailable, suggested, () =>
      answered({ ok: true }),
    );

    const outcome = await settle(categorizeMerchants(session, ['합성상점']));

    expect(outcome.status).toBe('fulfilled');
    const suggestBodies = fetchStub.mock.calls
      .filter(([url]) => url.pathname === '/api/categories/suggest')
      .map(([, init]) => init.body);
    expect(suggestBodies).toHaveLength(3);
    expect(new Set(suggestBodies).size).toBe(1);
    expect(warnings.mock.calls.map(([line]) => line)).toEqual([
      'POST /api/categories/suggest answered 503 (no trace: the load balancer answered); sending again in 10s, attempt 2 of 6',
      'POST /api/categories/suggest answered 503 (no trace: the load balancer answered); sending again in 10s, attempt 3 of 6',
    ]);
  });

  it('waits out a server 503 that names its Retry-After, then succeeds', async () => {
    capturedWarnings();
    stubFetch(
      () => categoryServiceUnavailable({ 'retry-after': '4' }),
      () => answered({ ok: 1 }),
    );
    const started = Date.now();

    const outcome = await settle(readJson(session, '/api/me'));

    expect(outcome).toEqual({ status: 'fulfilled', value: { ok: 1 } });
    expect(Date.now() - started).toBe(5000);
  });

  it('fails at once when the server itself answers 503 with no wait: categorization is broken', async () => {
    capturedWarnings();
    const fetchStub = stubFetch(() => categoryServiceUnavailable());

    const outcome = await settle(categorizeMerchants(session, ['합성상점']));

    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe('rejected');
    expect(outcome.status === 'rejected' && String(outcome.reason)).toContain(
      'POST /api/categories/suggest answered 503 (trace 0af7651916cd43dd8448eb211c80319c)',
    );
  });

  it('gives up after a bounded number of sends when the load balancer never takes the request', async () => {
    capturedWarnings();
    const fetchStub = stubFetch(...Array.from({ length: 10 }, () => loadBalancerUnavailable));

    const outcome = await settle(readJson(session, '/api/me'));

    expect(fetchStub).toHaveBeenCalledTimes(6);
    expect(outcome.status === 'rejected' && String(outcome.reason)).toContain(
      'GET /api/me answered 503 (trace none)',
    );
  });
});
