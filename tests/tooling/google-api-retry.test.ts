import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyGcloudFailure,
  GoogleApiAnswerError,
  retryTransientAnswers,
  type RetryClock,
} from '../../scripts/operations/staging/google-api-retry';
import { countMetricPoints } from '../../scripts/operations/staging/monitoring-metric';

const project = 'synthetic-staging';

const counted = (count: number) =>
  new Response(
    JSON.stringify({ timeSeries: [{ points: [{ value: { int64Value: String(count) } }] }] }),
    {
      status: 200,
    },
  );

const rateLimited = (headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }), {
    status: 429,
    headers,
  });

const answeredStatus = (status: number) => () => new Response('{}', { status });

/** A fetch stub that gives each answer once, in order. */
function stubFetch(...answers: ReadonlyArray<() => Response>) {
  const pending = [...answers];
  const fetchStub = vi.fn(async (_url: string, _init: RequestInit) => {
    const next = pending.shift();
    if (!next) throw new TypeError('the test stubbed no further answer');
    return next();
  });
  vi.stubGlobal('fetch', fetchStub);
  return fetchStub;
}

/** A clock whose sleeps only move its time forward, recording each wait. */
function fakeClock(): RetryClock & { readonly waitsMs: number[] } {
  const state = { nowMs: 0 };
  const waitsMs: number[] = [];
  return {
    waitsMs,
    now: () => state.nowMs,
    sleep: async waitMs => {
      waitsMs.push(waitMs);
      state.nowMs += waitMs;
    },
  };
}

function readMetric() {
  return countMetricPoints({
    project,
    metricType: 'logging.googleapis.com/user/synthetic_errors',
    startTime: '2026-12-11T00:00:00.000Z',
    accessToken: async () => 'synthetic-token',
  });
}

describe('Monitoring metric reads under rate limits', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('waits out the Retry-After a 429 names, prints the retry, then counts', async () => {
    const fetchStub = stubFetch(
      () => rateLimited({ 'Retry-After': '7' }),
      () => counted(2),
    );
    const clock = fakeClock();

    const count = await retryTransientAnswers(readMetric, {
      label: 'error metric',
      deadlineMs: 300000,
      clock,
    });

    expect(count).toBe(2);
    expect(clock.waitsMs).toEqual([7000]);
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledWith(
      'error metric: Monitoring answered 429; retry 1 in 7s',
    );
  });

  it('waits at least a second on a Retry-After of 0', async () => {
    stubFetch(
      () => rateLimited({ 'Retry-After': '0' }),
      () => counted(1),
    );
    const clock = fakeClock();

    await retryTransientAnswers(readMetric, { label: 'error metric', deadlineMs: 300000, clock });

    expect(clock.waitsMs).toEqual([1000]);
  });

  it('backs off doubling on a 429 without Retry-After and on a 5xx', async () => {
    stubFetch(rateLimited, answeredStatus(503), answeredStatus(500), () => counted(1));
    const clock = fakeClock();

    const count = await retryTransientAnswers(readMetric, {
      label: 'error metric',
      deadlineMs: 300000,
      clock,
    });

    expect(count).toBe(1);
    expect(clock.waitsMs).toEqual([5000, 10000, 20000]);
  });

  it('stops retrying once the next attempt would start past the deadline, failing with the last answer', async () => {
    const fetchStub = stubFetch(rateLimited, rateLimited, rateLimited, () => counted(1));
    const clock = fakeClock();

    await expect(
      retryTransientAnswers(readMetric, { label: 'error metric', deadlineMs: 12000, clock }),
    ).rejects.toThrow('Monitoring answered 429');
    expect(clock.waitsMs).toEqual([5000]);
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it('fails at once on any other error answer', async () => {
    const fetchStub = stubFetch(answeredStatus(403), () => counted(1));
    const clock = fakeClock();

    await expect(
      retryTransientAnswers(readMetric, { label: 'error metric', deadlineMs: 300000, clock }),
    ).rejects.toThrow('Monitoring answered 403');
    expect(clock.waitsMs).toEqual([]);
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("charges the read to the project it reads, not gcloud's shared client project", async () => {
    const fetchStub = stubFetch(() => counted(0));

    await readMetric();

    const [, init] = fetchStub.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get('x-goog-user-project')).toBe(project);
  });
});

describe('gcloud failures', () => {
  // Shaped like gcloud's stderr when Google answers an HTTP error: its JSON body, indented.
  const gcloudFailure = (code: number) =>
    Object.assign(new Error('Command failed: gcloud logging read'), {
      stderr: `ERROR: (gcloud.logging.read) HttpError accessing <https://logging.googleapis.com/v2/entries:list?alt=json>: response: <{'status': ${String(code)}}>, content <{\n  "error": {\n    "code": ${String(code)},\n    "status": "SYNTHETIC"\n  }\n}>\n`,
    });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('retries a Cloud Logging rate limit gcloud reports, then reads', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const attempts = { count: 0 };
    const clock = fakeClock();

    const read = () =>
      classifyGcloudFailure('Cloud Logging', async () => {
        attempts.count += 1;
        if (attempts.count === 1) throw gcloudFailure(429);
        return 'entries';
      });

    await expect(
      retryTransientAnswers(read, { label: 'Cloud Logging read', deadlineMs: 300000, clock }),
    ).resolves.toBe('entries');
    expect(clock.waitsMs).toEqual([5000]);
  });

  it("keeps gcloud's own error for a non-transient answer, such as a filter it cannot parse", async () => {
    const failure = gcloudFailure(400);

    const read = classifyGcloudFailure('Cloud Logging', () => Promise.reject(failure));

    await expect(read).rejects.toBe(failure);
    await expect(read).rejects.not.toBeInstanceOf(GoogleApiAnswerError);
  });
});
