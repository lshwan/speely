import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { request as playwrightRequest, type TestInfo } from '@playwright/test';
import {
  parseCloudLogEntries,
  phoneModelAnnotation,
  type RunLogRecord,
} from '../../scripts/device/run-log-records';
import {
  describeFlow,
  flowGapsOf,
  judgeFlowGaps,
  requestFlowsOf,
  selectCaseRecords,
  type CaseLogRequest,
} from '../../scripts/operations/staging/acceptance-flows';
import {
  reportFileKind,
  reportedCases,
  withResultAttachments,
} from '../../scripts/operations/staging/acceptance-report';
import { caseTraces, tracedApi } from '../acceptance/helpers/case-traces';
import { signInStatus } from '../acceptance/helpers/ios-saved-records';
import { stallRetryAnnotation } from '../acceptance/helpers/ios-stall-retries';

const origin = 'https://staging.speely.app';
const project = 'projects/speely-staging/traces/';
const caseAccount = '8b1f0c5e-3a2d-4f6b-9c7e-1d2e3f4a5b6c';
const caseLedger = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const otherAccount = 'f0e1d2c3-b4a5-4968-8776-a5b4c3d2e1f0';
const phoneModel = 'SM-F971N';
const phoneAgent = `Mozilla/5.0 (Linux; Android 15; ${phoneModel} Build/AP3A; wv) Chrome/141.0 Mobile Safari/537.36`;
const browserAgent = 'Mozilla/5.0 (Macintosh) Chrome/141.0 Safari/537.36';
const caseStartMs = Date.parse('2026-10-24T03:00:00.000Z');
const window = { startMs: caseStartMs, endMs: caseStartMs + 60_000 };

const traceIdOf = (digit: string) => digit.repeat(32);

const at = (offsetSeconds: number) => new Date(caseStartMs + offsetSeconds * 1000).toISOString();

function loadBalancerEntry(
  traceId: string,
  options: {
    offsetSeconds: number;
    path: string;
    status: number;
    userAgent?: string;
    method?: string;
  },
) {
  return {
    timestamp: at(options.offsetSeconds),
    severity: 'INFO',
    trace: `${project}${traceId}`,
    resource: { type: 'http_load_balancer' },
    httpRequest: {
      requestMethod: options.method ?? 'GET',
      requestUrl: `${origin}${options.path}`,
      status: options.status,
      latency: '0.012s',
      userAgent: options.userAgent ?? browserAgent,
      remoteIp: '203.0.113.9',
    },
    jsonPayload: { statusDetails: 'response_sent_by_backend' },
  };
}

function serverEntry(traceId: string | undefined, offsetSeconds: number, payload: object) {
  return {
    timestamp: at(offsetSeconds),
    severity: 'INFO',
    ...(traceId === undefined ? {} : { trace: `${project}${traceId}` }),
    resource: { type: 'gce_instance' },
    jsonPayload: { runtime: { instance: 'speely-staging' }, ...payload },
  };
}

function request(fields: { method: string; route: string; status: number }, extra: object = {}) {
  return { event: 'http.request', latencyMs: 9, ...fields, ...extra };
}

/** A web sign-up, a phone save the browser never saw, another user's request, and a stray record in the window. */
function stagingRecords(): RunLogRecord[] {
  const signUp = traceIdOf('a');
  const phoneSave = traceIdOf('b');
  const otherUser = traceIdOf('c');
  const phoneLaunch = traceIdOf('d');
  return parseCloudLogEntries([
    loadBalancerEntry(signUp, {
      offsetSeconds: 1,
      path: '/api/auth/register',
      status: 200,
      method: 'POST',
    }),
    serverEntry(signUp, 1, { event: 'account.registered', accountId: caseAccount }),
    serverEntry(signUp, 1, request({ method: 'POST', route: '/api/auth/register', status: 200 })),
    loadBalancerEntry(phoneSave, {
      offsetSeconds: 10,
      path: `/api/groups/${caseLedger}/transactions`,
      status: 200,
      method: 'POST',
      userAgent: phoneAgent,
    }),
    serverEntry(phoneSave, 10, {
      event: 'transactions.saved',
      accountId: caseAccount,
      ledgerId: caseLedger,
    }),
    serverEntry(
      phoneSave,
      10,
      request(
        { method: 'POST', route: '/api/groups/:groupId/transactions', status: 200 },
        {
          accountId: caseAccount,
          ledgerId: caseLedger,
        },
      ),
    ),
    loadBalancerEntry(phoneLaunch, {
      offsetSeconds: 2,
      path: '/api/me',
      status: 401,
      userAgent: phoneAgent,
    }),
    serverEntry(phoneLaunch, 2, {
      event: 'request.refused',
      status: 401,
      errorName: 'ApiError',
      userMessage: '로그인이 필요합니다.',
    }),
    serverEntry(phoneLaunch, 2, request({ method: 'GET', route: '/api/me', status: 401 })),
    loadBalancerEntry(otherUser, { offsetSeconds: 20, path: '/api/me', status: 200 }),
    serverEntry(
      otherUser,
      20,
      request({ method: 'GET', route: '/api/me', status: 200 }, { accountId: otherAccount }),
    ),
    serverEntry(undefined, 30, { event: 'process.health', rssBytes: 1 }),
    // After the case: its account again, outside its window.
    serverEntry(
      traceIdOf('e'),
      120,
      request({ method: 'GET', route: '/api/me', status: 200 }, { accountId: caseAccount }),
    ),
  ]);
}

const webCase: CaseLogRequest = {
  window,
  traceIds: [traceIdOf('a')],
  createdIds: [],
  phoneModel: undefined,
};

describe("selecting a case's records", () => {
  it('follows its traces to the accounts they name, and those accounts to requests it never saw', () => {
    const selected = selectCaseRecords(stagingRecords(), webCase);
    expect(new Set(selected.map(record => record.traceId))).toEqual(
      new Set([traceIdOf('a'), traceIdOf('b')]),
    );
  });

  it('finds the phone by its model on staging, and never by the window alone', () => {
    const phoneCase = { ...webCase, traceIds: [], createdIds: [caseAccount], phoneModel };
    const selected = selectCaseRecords(stagingRecords(), phoneCase);
    expect(new Set(selected.map(record => record.traceId))).toEqual(
      new Set([traceIdOf('a'), traceIdOf('b'), traceIdOf('d')]),
    );
    expect(selected.some(record => record.record.event === 'process.health')).toBe(false);
  });

  it('selects nothing for a case that recorded nothing', () => {
    expect(selectCaseRecords(stagingRecords(), { ...webCase, traceIds: [] })).toEqual([]);
  });

  it('drops the client address and query string of a load-balancer record', () => {
    const [loadBalancer] = parseCloudLogEntries([
      loadBalancerEntry(traceIdOf('a'), { offsetSeconds: 1, path: '/api/me?view=x', status: 200 }),
    ]);
    expect(JSON.stringify(loadBalancer.record)).not.toContain('203.0.113.9');
    expect(JSON.stringify(loadBalancer.record)).not.toContain('view=');
  });
});

describe("rebuilding a case's flow", () => {
  it('rebuilds each request with its route, status and checkpoints in order, and finds no gap', () => {
    const selected = selectCaseRecords(stagingRecords(), webCase);
    expect(requestFlowsOf(selected).map(describeFlow)).toEqual([
      'aaaaaaaa POST /api/auth/register 200 9ms → account.registered',
      'bbbbbbbb POST /api/groups/:groupId/transactions 200 9ms → transactions.saved',
    ]);
    expect(flowGapsOf(selected, { observedTraceIds: webCase.traceIds })).toEqual([]);
  });

  it('names every gap: a state change without a checkpoint, a missing side, an unseen trace, an untraced record', () => {
    const records = parseCloudLogEntries([
      loadBalancerEntry(traceIdOf('1'), {
        offsetSeconds: 1,
        path: '/api/auth/password',
        status: 200,
        method: 'POST',
      }),
      serverEntry(
        traceIdOf('1'),
        1,
        request(
          { method: 'POST', route: '/api/auth/password', status: 200 },
          { accountId: caseAccount },
        ),
      ),
      loadBalancerEntry(traceIdOf('2'), { offsetSeconds: 2, path: '/api/me', status: 401 }),
      serverEntry(traceIdOf('2'), 2, request({ method: 'GET', route: '/api/me', status: 401 })),
      serverEntry(
        traceIdOf('3'),
        3,
        request({ method: 'GET', route: '/api/me', status: 200 }, { accountId: caseAccount }),
      ),
      loadBalancerEntry(traceIdOf('4'), { offsetSeconds: 4, path: '/api/groups', status: 200 }),
      serverEntry(
        traceIdOf('5'),
        5,
        request({ method: 'POST', route: '/api/groups', status: 500 }, { accountId: caseAccount }),
      ),
      serverEntry(undefined, 6, {
        event: 'ledger.created',
        accountId: caseAccount,
        ledgerId: caseLedger,
      }),
    ]);
    expect(flowGapsOf(records, { observedTraceIds: [traceIdOf('1'), traceIdOf('9')] })).toEqual([
      { type: 'trace-without-records', traceId: traceIdOf('9') },
      { type: 'untraced-record', event: 'ledger.created' },
      {
        type: 'missing-checkpoint',
        traceId: traceIdOf('1'),
        method: 'POST',
        route: '/api/auth/password',
        status: 200,
        latencyMs: 9,
        expected: 'state-change',
      },
      {
        type: 'missing-checkpoint',
        traceId: traceIdOf('2'),
        method: 'GET',
        route: '/api/me',
        status: 401,
        latencyMs: 9,
        expected: 'refusal',
      },
      { type: 'server-only', traceId: traceIdOf('3'), route: '/api/me', status: 200 },
      { type: 'load-balancer-only', traceId: traceIdOf('4'), path: '/api/groups', status: 200 },
      { type: 'server-only', traceId: traceIdOf('5'), route: '/api/groups', status: 500 },
      {
        type: 'missing-checkpoint',
        traceId: traceIdOf('5'),
        method: 'POST',
        route: '/api/groups',
        status: 500,
        latencyMs: 9,
        expected: 'server-error',
      },
    ]);
  });

  it('expects no load-balancer line for categorization, which it does not log, nor a server line for health', () => {
    const records = parseCloudLogEntries([
      serverEntry(
        traceIdOf('1'),
        1,
        request({ method: 'POST', route: '/api/categories/suggest', status: 200 }),
      ),
      loadBalancerEntry(traceIdOf('2'), { offsetSeconds: 2, path: '/api/health', status: 200 }),
      loadBalancerEntry(traceIdOf('3'), { offsetSeconds: 3, path: '/', status: 200 }),
      serverEntry(traceIdOf('3'), 3, request({ method: 'GET', route: '/*', status: 200 })),
    ]);
    expect(flowGapsOf(records, { observedTraceIds: [] })).toEqual([]);
  });

  it('reports a case without records as one gap', () => {
    expect(flowGapsOf([], { observedTraceIds: [] })).toEqual([{ type: 'no-records' }]);
  });
});

describe("judging a case's gaps across the upgrade rehearsal's switch", () => {
  const previousCommit = '05775efadacb59e5409f371a0a4cca63501d627f';
  const answeredBy = (release: string) => ({ runtime: { instance: 'speely', release } });

  /** A state change the previous release answered without a checkpoint, the same after the switch, and a stray line. */
  function rehearsalRecords(): RunLogRecord[] {
    const route = { method: 'POST', route: '/api/account/device-erasure-key', status: 200 };
    return parseCloudLogEntries([
      loadBalancerEntry(traceIdOf('1'), {
        offsetSeconds: 1,
        path: '/api/account/device-erasure-key',
        status: 200,
        method: 'POST',
      }),
      serverEntry(traceIdOf('1'), 1, request(route, answeredBy('05775efadacb'))),
      loadBalancerEntry(traceIdOf('2'), {
        offsetSeconds: 2,
        path: '/api/account/device-erasure-key',
        status: 200,
        method: 'POST',
      }),
      serverEntry(traceIdOf('2'), 2, request(route, answeredBy('3c60958abcde'))),
      serverEntry(traceIdOf('3'), 3, {
        ...request({ method: 'GET', route: '/api/me', status: 200 }),
        ...answeredBy('05775efadacb'),
      }),
    ]);
  }

  it("lists apart a checkpoint missing on a request the previous release's server answered", () => {
    const judged = judgeFlowGaps(rehearsalRecords(), {
      observedTraceIds: [],
      previousRelease: previousCommit,
    });
    expect(judged.previousReleaseGaps).toEqual([
      expect.objectContaining({ type: 'missing-checkpoint', traceId: traceIdOf('1') }),
    ]);
    // The candidate's own missing checkpoint and a request the load balancer never logged stay defects.
    expect(judged.defects).toEqual([
      expect.objectContaining({ type: 'missing-checkpoint', traceId: traceIdOf('2') }),
      { type: 'server-only', traceId: traceIdOf('3'), route: '/api/me', status: 200 },
    ]);
  });

  it('keeps every gap a defect when no previous release is named', () => {
    const records = rehearsalRecords();
    expect(judgeFlowGaps(records, { observedTraceIds: [], previousRelease: undefined })).toEqual({
      defects: flowGapsOf(records, { observedTraceIds: [] }),
      previousReleaseGaps: [],
    });
  });

  it('never matches a release name too short to identify a commit', () => {
    const records = parseCloudLogEntries([
      loadBalancerEntry(traceIdOf('1'), {
        offsetSeconds: 1,
        path: '/api/auth/logout',
        status: 200,
        method: 'POST',
      }),
      serverEntry(
        traceIdOf('1'),
        1,
        request({ method: 'POST', route: '/api/auth/logout', status: 200 }, answeredBy('0577')),
      ),
    ]);
    expect(
      judgeFlowGaps(records, { observedTraceIds: [], previousRelease: previousCommit }),
    ).toEqual({
      defects: [expect.objectContaining({ type: 'missing-checkpoint' })],
      previousReleaseGaps: [],
    });
  });
});

function syntheticReport(model = phoneModel) {
  const result = (retry: number, annotations: object[]) => ({
    workerIndex: 0,
    status: retry === 0 ? 'failed' : 'passed',
    retry,
    startTime: new Date(caseStartMs + retry * 120_000).toISOString(),
    duration: 60_000,
    annotations,
    ...(retry === 0 && {
      errors: [{ message: 'Error: 폰 화면이 다릅니다', stack: 'at app.spec.ts:40' }],
    }),
    attachments: [
      { name: 'phone-screen', path: '/test-results/phone-screen.png', contentType: 'image/png' },
    ],
  });
  return {
    config: { metadata: { target: origin } },
    suites: [
      {
        title: 'app.spec.ts',
        file: 'app.spec.ts',
        suites: [
          {
            title: 'nested',
            specs: [
              {
                id: 'abc123-def456',
                title: '[P01] 폰에서 기록',
                file: 'app.spec.ts',
                line: 36,
                ok: true,
                tests: [
                  {
                    projectName: 'phone',
                    annotations: [{ type: phoneModelAnnotation, description: model }],
                    results: [
                      result(0, [
                        {
                          type: 'web-trace-ids',
                          description: `${traceIdOf('a')} ${traceIdOf('b')}`,
                        },
                        { type: 'created-ids', description: caseAccount },
                      ]),
                      result(1, []),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    stats: { expected: 1 },
  };
}

describe('the acceptance report', () => {
  it("recognises every suite's results, labelled or not, and flags other acceptance JSON", () => {
    for (const name of [
      'acceptance-results.json',
      'acceptance-phone-results.json',
      'acceptance-ios-results.json',
      'acceptance-results-previous-release-seed.json',
    ])
      expect(reportFileKind(name)).toBe('results');
    for (const name of ['acceptance-summary.json', 'acceptance_results.json'])
      expect(reportFileKind(name)).toBe('unrecognised');
    for (const name of ['acceptance-test-logs', 'acceptance-ios', 'device-results.json'])
      expect(reportFileKind(name)).toBe('other');
  });

  it('lists each result with its window, ids and phone model', () => {
    expect(reportedCases(syntheticReport(), 'acceptance-phone-results')).toEqual([
      {
        key: 'acceptance-phone-results-app-spec-ts-36-phone-0',
        file: 'app.spec.ts',
        line: 36,
        title: '[P01] 폰에서 기록',
        project: 'phone',
        retry: 0,
        status: 'failed',
        window,
        traceIds: [traceIdOf('a'), traceIdOf('b')],
        createdIds: [caseAccount],
        phoneModel,
        errors: ['Error: 폰 화면이 다릅니다'],
      },
      expect.objectContaining({
        key: 'acceptance-phone-results-app-spec-ts-36-phone-1',
        traceIds: [],
        createdIds: [],
        phoneModel,
        errors: [],
      }),
    ]);
  });

  it('keys each phone case apart by the shape its pass ran in, so a failure names the shape', () => {
    const keys = ['acceptance-phone-results-folded', 'acceptance-phone-results-unfolded'].map(
      name => {
        expect(reportFileKind(`${name}.json`)).toBe('results');
        return reportedCases(syntheticReport(), name)[0].key;
      },
    );
    expect(keys).toEqual([
      'acceptance-phone-results-folded-app-spec-ts-36-phone-0',
      'acceptance-phone-results-unfolded-app-spec-ts-36-phone-0',
    ]);
  });

  it('reads a phone model with a space whole', () => {
    expect(
      reportedCases(syntheticReport('Pixel 8'), 'phone').map(entry => entry.phoneModel),
    ).toEqual(['Pixel 8', 'Pixel 8']);
  });

  it("attaches each extract to its result once, keeping the report's other fields", () => {
    const extract = {
      name: 'staging-records',
      path: '/reports/x.jsonl',
      contentType: 'application/x-ndjson',
    };
    const attachments = new Map([['acceptance-phone-results-app-spec-ts-36-phone-0', [extract]]]);
    const once = withResultAttachments(syntheticReport(), 'acceptance-phone-results', attachments);
    const twice = withResultAttachments(once, 'acceptance-phone-results', attachments);
    expect(twice).toEqual(once);
    expect(once).toMatchObject({
      config: { metadata: { target: origin } },
      stats: { expected: 1 },
      suites: [
        {
          suites: [
            {
              specs: [
                {
                  ok: true,
                  tests: [
                    {
                      results: [
                        {
                          workerIndex: 0,
                          attachments: [{ name: 'phone-screen' }, extract],
                        },
                        { attachments: [{ name: 'phone-screen' }] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
  });
});

describe("a case's traces", () => {
  const response = (url: string, traceId: string | undefined) => ({
    url: () => url,
    headers: (): Record<string, string> => (traceId === undefined ? {} : { 'x-trace-id': traceId }),
  });

  it('keeps the trace ids the deployment answered with and the accounts the case made, as annotations', () => {
    const traces = caseTraces(origin);
    traces.recordResponse(response(`${origin}/api/me`, traceIdOf('a')));
    traces.recordResponse(response(`${origin}/assets/app.js`, traceIdOf('a')));
    traces.recordResponse(response('https://fonts.example.test/font.woff2', traceIdOf('f')));
    traces.recordResponse(response(`${origin}/api/me`, 'not-a-trace-id'));
    traces.recordResponse(response(`${origin}/api/me`, undefined));
    traces.recordAccountId(caseAccount);
    const annotations: TestInfo['annotations'] = [];
    traces.annotate({ annotations });
    expect(annotations).toEqual([
      { type: 'web-trace-ids', description: traceIdOf('a') },
      { type: 'created-ids', description: caseAccount },
    ]);
  });

  it("skips a file the CDN answered from its cache, whose trace id is another request's", () => {
    const traces = caseTraces(origin);
    traces.recordResponse({
      url: () => `${origin}/assets/app.js`,
      headers: () => ({ 'x-trace-id': traceIdOf('c'), age: '120' }),
    });
    const annotations: TestInfo['annotations'] = [];
    traces.annotate({ annotations });
    expect(annotations).toEqual([]);
  });

  it('keeps the trace of every response an API client wrapped for the case receives', async () => {
    const server = createServer((_incoming, outgoing) => {
      outgoing.setHeader('x-trace-id', traceIdOf('a'));
      outgoing.end('{}');
    });
    await new Promise<void>(resolveListening => server.listen(0, '127.0.0.1', resolveListening));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
    const localOrigin = `http://127.0.0.1:${String(address.port)}`;
    const traces = caseTraces(localOrigin);
    const api = tracedApi(await playwrightRequest.newContext({ baseURL: localOrigin }), traces);
    try {
      expect((await api.post('/api/groups', { data: {} })).status()).toBe(200);
    } finally {
      await api.dispose();
      await new Promise(resolveClosed => server.close(resolveClosed));
    }
    const annotations: TestInfo['annotations'] = [];
    traces.annotate({ annotations });
    expect(annotations).toEqual([{ type: 'web-trace-ids', description: traceIdOf('a') }]);
  });

  it('annotates nothing for a case that met no response', () => {
    const annotations: TestInfo['annotations'] = [];
    caseTraces(origin).annotate({ annotations });
    expect(annotations).toEqual([]);
  });
});

describe('the case tracer with no case results', () => {
  const entryPoint = resolve(__dirname, '../../scripts/operations/staging/acceptance-test-logs.ts');

  function traceEmptyRun(results: 'required' | 'optional', releases: readonly string[] = []) {
    const directory = mkdtempSync(join(tmpdir(), 'speely-acceptance-trace-'));
    try {
      const outcome = spawnSync(
        process.execPath,
        [
          '--import',
          import.meta.resolve('tsx'),
          entryPoint,
          '--since',
          '2026-10-24T02:59:00Z',
          '--production-project',
          'speely',
          '--results',
          results,
          ...releases,
        ],
        {
          cwd: directory,
          encoding: 'utf8',
          env: {
            ...process.env,
            SPEELY_STAGING_ORIGIN: origin,
            SPEELY_STAGING_PROJECT: 'speely-staging',
            SPEELY_STAGING_RUN_DIRECTORY: directory,
          },
        },
      );
      return { status: outcome.status, output: outcome.stdout + outcome.stderr };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  it('fails after checks that passed, which must have left results', () => {
    const { status, output } = traceEmptyRun('required');
    expect(status).not.toBe(0);
    expect(output).toContain('though the checks passed');
  });

  it('reads nothing and passes after checks that stopped before any case', () => {
    const { status, output } = traceEmptyRun('optional');
    expect(status).toBe(0);
    expect(output).toContain('nothing to trace');
  });

  it("refuses to exempt the previous release's gaps when it is the candidate's own commit, or the candidate is unnamed", () => {
    const commit = 'a'.repeat(40);
    for (const releases of [
      ['--previous-release', commit, '--candidate-release', commit],
      ['--previous-release', commit],
    ]) {
      const { status, output } = traceEmptyRun('optional', releases);
      expect(status).not.toBe(0);
      expect(output).toContain('--candidate-release');
      expect(output).not.toContain('nothing to trace');
    }
  });
});

describe('an iOS case', () => {
  async function withLocalDeployment<Outcome>(
    status: number,
    exercise: (localOrigin: string) => Promise<Outcome>,
  ): Promise<Outcome> {
    const server = createServer((_incoming, outgoing) => {
      outgoing.statusCode = status;
      outgoing.setHeader('x-trace-id', traceIdOf('a'));
      outgoing.end(
        status === 200 ? JSON.stringify({ csrf: 'x', user: { id: caseAccount } }) : '{}',
      );
    });
    await new Promise<void>(resolveListening => server.listen(0, '127.0.0.1', resolveListening));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
    try {
      return await exercise(`http://127.0.0.1:${String(address.port)}`);
    } finally {
      await new Promise(resolveClosed => server.close(resolveClosed));
    }
  }

  const account = { email: 'ios-synthetic@example.test', password: 'synthetic-password' };

  it("keeps the trace and account of the fixture's own sign-in, and only the trace of a refused one", async () => {
    for (const [status, expected] of [
      [
        200,
        [
          { type: 'web-trace-ids', description: traceIdOf('a') },
          { type: 'created-ids', description: caseAccount },
        ],
      ],
      [401, [{ type: 'web-trace-ids', description: traceIdOf('a') }]],
    ] as const) {
      const annotations: TestInfo['annotations'] = [];
      await withLocalDeployment(status, async localOrigin => {
        const traces = caseTraces(localOrigin);
        expect(await signInStatus({ origin: localOrigin, traces }, account)).toBe(status);
        traces.annotate({ annotations });
      });
      expect(annotations).toEqual(expected);
    }
  });

  it("rebuilds the flow of a retried iOS case from its report, the app's own save found through its account", () => {
    const report = {
      config: { metadata: { target: origin } },
      suites: [
        {
          title: 'ledger.spec.ts',
          file: 'ledger.spec.ts',
          specs: [
            {
              id: 'ios-1',
              title: '[I05] 합성 기록',
              file: 'ledger.spec.ts',
              line: 12,
              ok: true,
              tests: [
                {
                  projectName: 'ios',
                  annotations: [],
                  results: [
                    {
                      workerIndex: 0,
                      status: 'passed',
                      retry: 0,
                      startTime: new Date(caseStartMs).toISOString(),
                      duration: 60_000,
                      annotations: [
                        { type: 'xcresult', description: '/test-results/a.xcresult' },
                        { type: stallRetryAnnotation, description: 'testSynthetic stalled' },
                        { type: 'web-trace-ids', description: traceIdOf('a') },
                        { type: 'created-ids', description: caseAccount },
                      ],
                      attachments: [],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      stats: { expected: 1 },
    };
    const [iosCase] = reportedCases(report, 'acceptance-ios-results');
    expect(iosCase).toMatchObject({
      key: 'acceptance-ios-results-ledger-spec-ts-12-ios-0',
      project: 'ios',
      traceIds: [traceIdOf('a')],
      createdIds: [caseAccount],
      phoneModel: undefined,
    });
    if (!iosCase) throw new Error('the iOS report lists no case');
    const selected = selectCaseRecords(stagingRecords(), iosCase);
    expect(requestFlowsOf(selected).map(describeFlow)).toEqual([
      'aaaaaaaa POST /api/auth/register 200 9ms → account.registered',
      'bbbbbbbb POST /api/groups/:groupId/transactions 200 9ms → transactions.saved',
    ]);
    expect(flowGapsOf(selected, { observedTraceIds: iosCase.traceIds })).toEqual([]);
  });
});
