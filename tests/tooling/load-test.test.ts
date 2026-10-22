import { describe, expect, it } from 'vitest';
import { createApp } from '../../server/app';
import {
  syntheticClientAddress,
  type LoadTarget,
} from '../../scripts/operations/load-test/load-client';
import {
  createSampleRecorder,
  firstDegradedStage,
  percentile,
  summarizeStage,
  type RequestOutcome,
} from '../../scripts/operations/load-test/load-metrics';
import { probeRateLimits } from '../../scripts/operations/load-test/rate-limit-probe';
import { parseRunParameters, reportPath } from '../../scripts/operations/load-test/run-parameters';
import { parseCpuTime } from '../../scripts/operations/load-test/temporary-server';

function recordDurations(
  recorder: ReturnType<typeof createSampleRecorder>,
  durationsMs: ReadonlyArray<number>,
  outcome: RequestOutcome = { type: 'response', status: 200 },
): void {
  for (const durationMs of durationsMs)
    recorder.record({ route: 'GET /api/me', durationMs, outcome });
}

describe('load-test metrics', () => {
  it('takes nearest-rank percentiles', () => {
    const durations = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentile(durations, 0.5)).toBe(50);
    expect(percentile(durations, 0.95)).toBe(95);
    expect(percentile(durations, 0.99)).toBe(99);
    expect(percentile([7], 0.99)).toBe(7);
    expect(percentile([], 0.5)).toBe(0);
  });

  it('summarizes each route per stage with throughput and every kind of error', () => {
    const recorder = createSampleRecorder();
    recordDurations(recorder, [10, 20, 30, 40]);
    recordDurations(recorder, [50], { type: 'response', status: 429 });
    recordDurations(recorder, [60], { type: 'response', status: 503 });
    recordDurations(recorder, [70], { type: 'network-error' });
    recordDurations(recorder, [80], { type: 'response', status: 401 });
    recorder.beginStage(1);
    recordDurations(recorder, [5]);

    const [route] = summarizeStage(recorder.samples(), {
      stage: 0,
      users: 2,
      durationSeconds: 4,
    }).routes;

    expect(route).toEqual({
      route: 'GET /api/me',
      requests: 8,
      throughputPerSecond: 2,
      errorRate: 0.5,
      rateLimited: 1,
      serverErrors: 1,
      networkErrors: 1,
      p50Ms: 40,
      p95Ms: 80,
      p99Ms: 80,
      maxMs: 80,
    });
  });

  it('names the first stage past the error-rate or p95 threshold', () => {
    const recorder = createSampleRecorder();
    recordDurations(recorder, Array(100).fill(20));
    recorder.beginStage(1);
    recordDurations(recorder, Array(98).fill(20));
    recordDurations(recorder, [20, 20], { type: 'response', status: 500 });
    recorder.beginStage(2);
    recordDurations(recorder, Array(100).fill(1500));

    const stages = [0, 1, 2].map(stage =>
      summarizeStage(recorder.samples(), { stage, users: 1, durationSeconds: 1 }),
    );

    expect(firstDegradedStage(stages)).toBe(1);
    expect(firstDegradedStage(stages.filter(stage => stage.stage !== 1))).toBe(2);
    expect(firstDegradedStage(stages.slice(0, 1))).toBeUndefined();
  });

  it('gives every virtual user its own benchmarking address', () => {
    const addresses = Array.from({ length: 70_000 }, (_, index) => syntheticClientAddress(index));
    expect(new Set(addresses).size).toBe(addresses.length);
    expect(addresses.every(address => /^198\.1[89]\.\d{1,3}\.\d{1,3}$/.test(address))).toBe(true);
    expect(syntheticClientAddress(65536 + 258)).toBe('198.19.1.2');
  });
});

describe('load-test rate-limit probe', () => {
  async function probeServer(trustProxy: string) {
    const server = await createApp({ trustProxy, origins: ['http://127.0.0.1'] });
    const origin = await server.app.listen({ port: 0, host: '127.0.0.1' });
    const target: LoadTarget = {
      origin,
      requestOrigin: 'http://127.0.0.1',
      clientAddresses: 'simulated',
    };

    try {
      return await probeRateLimits({
        target,
        probeClientAddress: syntheticClientAddress(0),
        otherClientAddress: syntheticClientAddress(1),
      });
    } finally {
      await server.app.close();
      await server.store.close();
    }
  }

  it('reports limits as held per client when the target trusts only its proxy', async () => {
    const probe = await probeServer('127.0.0.1');
    expect(probe.spoofVerdict).toBe('held');
    expect(probe.distinctClientVerdict).toBe('separate');
  });

  it('reports spoofing as evading a target that trusts the hops clients write', async () => {
    const probe = await probeServer('127.0.0.1,198.18.0.0/15,203.0.113.0/24');
    expect(probe.spoofedStatuses).not.toContain(429);
    expect(probe.spoofVerdict).toBe('evaded');
  });

  it('reports distinct clients as sharing a bucket when the target does not trust its proxy', async () => {
    const probe = await probeServer('192.0.2.1');
    expect(probe.spoofVerdict).toBe('held');
    expect(probe.distinctClientVerdict).toBe('shared');
  });
});

describe('load-test targets', () => {
  const parse = (argument: string) => () => parseRunParameters(argument.split(' '));

  it('runs the temporary local server without confirmation', () => {
    expect(parseRunParameters([])).toMatchObject({
      target: undefined,
      clientAddresses: 'simulated',
      stages: [5, 20, 50],
    });
  });

  it('refuses every --target, loopback tunnels included, unless confirmed by its host name', () => {
    expect(() => parseRunParameters(['--target='])).toThrow('--target needs an origin');
    expect(parse('--target https://speely.app')).toThrow('--confirm-remote speely.app');
    expect(parse('--target https://speely.app --confirm-remote example.test')).toThrow(
      '--confirm-remote speely.app',
    );
    expect(parse('--target http://127.0.0.1:4183')).toThrow('--confirm-remote 127.0.0.1');
    expect(parse('--target http://localhost:8787 --stages 50 --confirm-remote localhost')).toThrow(
      'capped',
    );
  });

  it('caps a confirmed target at the remote limits', () => {
    const confirmed = '--target https://speely.app --confirm-remote speely.app';
    expect(
      parseRunParameters(`${confirmed} --stages 2,5,8 --stage-seconds 120`.split(' ')),
    ).toMatchObject({ clientAddresses: 'real', stages: [2, 5, 8] });
    expect(parse(`${confirmed} --stages 9`)).toThrow('capped');
    expect(parse(`${confirmed} --stages 1,2,3,4`)).toThrow('capped');
    expect(parse(`${confirmed} --stages 1 --stage-seconds 121`)).toThrow('capped');
  });

  it('lifts the caps only for a private address', () => {
    expect(parse('--target https://speely.app --confirm-remote speely.app --uncapped')).toThrow(
      'private address',
    );
    expect(parse('--target http://127.0.0.1:8787 --confirm-remote 127.0.0.1 --uncapped')).toThrow(
      'private address',
    );
    expect(parse('--target http://172.32.0.1:8787 --confirm-remote 172.32.0.1 --uncapped')).toThrow(
      'private address',
    );
    for (const host of ['10.0.0.5', '172.16.4.2', '192.168.1.9'])
      expect(
        parseRunParameters(
          `--target http://${host}:8787 --confirm-remote ${host} --uncapped --stages 100`.split(
            ' ',
          ),
        ).stages,
      ).toEqual([100]);
  });

  it('names a report by every parameter, and a probe-only run as such', () => {
    const startedAt = new Date('2026-10-22T10:00:00.000Z');
    expect(
      reportPath(parseRunParameters('--stages 3,6 --stage-seconds 15'.split(' ')), startedAt),
    ).toMatch(
      /temporary-local_clients-simulated_stages-3-6_stage-15s_import-20_2026-10-22T10-00-00-000Z\.json$/,
    );
    expect(
      reportPath(
        parseRunParameters(
          '--probe-only --target https://speely.app --confirm-remote speely.app'.split(' '),
        ),
        startedAt,
      ),
    ).toMatch(/speely\.app_clients-real_probe-only_2026-10-22T10-00-00-000Z\.json$/);
  });
});

describe('load-test server sampling', () => {
  it('reads ps CPU time on macOS and Linux', () => {
    expect(parseCpuTime('0:01.52')).toBeCloseTo(1.52);
    expect(parseCpuTime('1:02:03.50')).toBeCloseTo(3723.5);
    expect(parseCpuTime('00:00:07')).toBe(7);
    expect(parseCpuTime('2-01:00:00')).toBe(2 * 86_400 + 3600);
    expect(parseCpuTime('garbage')).toBeUndefined();
  });
});
