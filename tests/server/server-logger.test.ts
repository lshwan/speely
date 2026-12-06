import { beforeAll, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { context, trace } from '@opentelemetry/api';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { capturedLog } from './captured-log';
import { ApiError } from '../../server/api-errors';
import {
  listeningTextResolver,
  logError,
  logEvent,
  logLostDatabaseConnection,
  logRequest,
} from '../../server/telemetry/server-logger';
import { startTracing } from '../../server/telemetry/tracing';
import { telemetrySettings } from '../../server/telemetry/telemetry-settings';
import { runAsJob } from '../../server/telemetry/operation-scope';
import { startProcessHealthReports } from '../../server/telemetry/process-health';

const accountId = '6f1c2a54-3d1b-4a8e-9f4e-0c2b7d9a1e33';

const secrets = [
  'household@example.test',
  '010-1234-5678',
  '4111-1111-1111-1111',
  '스타벅스 강남점',
  '45,000원',
  'speely_session=abc',
];

beforeAll(() => {
  startTracing({ sampleRatio: 1 }, new InMemorySpanExporter());
});

it('writes allow-listed events as Cloud Logging structured entries', () => {
  const { logger, lines } = capturedLog('info');
  logEvent(logger, { event: 'account.signed_in', accountId });

  expect(lines).toEqual([
    {
      severity: 'INFO',
      time: expect.any(String),
      event: 'account.signed_in',
      accountId,
      runtime: {
        release: 'unknown',
        instance: expect.any(String),
        node: process.version,
        uptimeSeconds: expect.any(Number),
      },
      message: 'account.signed_in',
    },
  ]);
});

it('replaces anything that is not an allow-listed record, whatever the call shape', () => {
  const { logger, lines, raw } = capturedLog('debug');
  const request = logger.child({ reqId: 'req-1', email: secrets[0] }).child({ name: secrets[3] });

  logger.info({ body: { email: secrets[0], text: secrets[3] } }, `amount ${secrets[4]}`);
  logger.warn(`card ${secrets[2]} phone ${secrets[1]}`);
  logger.error(new Error(`failed for ${secrets[0]}`));
  request.info({ event: 'transactions.saved', amount: secrets[4] }, secrets[5]);
  request.info({ event: 'account.signed_in', accountId: secrets[0] });
  logger.debug({ event: 'account.registered', accountId, email: secrets[0] });

  expect(lines.map(line => [line.severity, line.event, line.rejectedShape])).toEqual([
    ['INFO', 'log.rejected', 'object'],
    ['WARNING', 'log.rejected', 'string'],
    ['ERROR', 'log.rejected', 'error'],
    ['INFO', 'log.rejected', 'object'],
    ['INFO', 'log.rejected', 'object'],
    ['DEBUG', 'log.rejected', 'object'],
  ]);
  for (const secret of [...secrets, 'req-1']) expect(raw.join('')).not.toContain(secret);
});

it("drops only Fastify's fixed listening text, never the address or any other string", () => {
  const { logger, lines } = capturedLog('debug');

  logger.info(listeningTextResolver());
  logger.info('Server listening at http://127.0.0.1:8787');
  logger.info({ address: 'http://127.0.0.1:8787' }, listeningTextResolver());

  expect(lines.map(line => [line.event, line.rejectedShape])).toEqual([
    ['log.rejected', 'string'],
    ['log.rejected', 'object'],
  ]);
});

it('logs 5xx requests at ERROR and others at INFO', () => {
  const { logger, lines } = capturedLog('info');
  const request = {
    event: 'http.request',
    method: 'GET',
    route: '/api/me',
    latencyMs: 3,
    client: { kind: 'web' },
    userAgentFamily: 'chrome',
    hasSessionCookie: false,
    hasCsrfToken: false,
  } as const;
  logRequest(logger, { ...request, status: 401 });
  logRequest(logger, { ...request, status: 503 });

  expect(lines.map(line => [line.severity, line.message])).toEqual([
    ['INFO', 'GET /api/me 401'],
    ['ERROR', 'GET /api/me 503'],
  ]);
});

it('warns of a lost database connection with its SQLSTATE and never its message', () => {
  const { logger, lines } = capturedLog('info');
  logLostDatabaseConnection(
    logger,
    Object.assign(new Error(`terminating connection for ${secrets[0]}`), { code: '57P01' }),
  );
  logLostDatabaseConnection(logger, new Error('Connection terminated unexpectedly'));

  expect(lines).toMatchObject([
    {
      severity: 'WARNING',
      event: 'database.connection_lost',
      errorName: 'Error',
      sqlState: '57P01',
    },
    { severity: 'WARNING', event: 'database.connection_lost', errorName: 'Error' },
  ]);
  expect(lines[1]).not.toHaveProperty('sqlState');
  expect(JSON.stringify(lines)).not.toContain(secrets[0]);
});

it('warns when a recovery mail is dropped because the mail queue is full', () => {
  const { logger, lines } = capturedLog('info');
  logEvent(logger, { event: 'account.recovery_requested', outcome: 'mail_busy' });
  logEvent(logger, { event: 'account.recovery_requested', outcome: 'mail_queued' });

  expect(lines).toMatchObject([
    { severity: 'WARNING', event: 'account.recovery_requested', outcome: 'mail_busy' },
    { severity: 'INFO', event: 'account.recovery_requested', outcome: 'mail_queued' },
  ]);
});

it('rejects a request line carrying a concrete path instead of a route template', () => {
  const { logger, lines } = capturedLog('info');
  logRequest(logger, {
    event: 'http.request',
    method: 'GET',
    route: `/api/reset?token=${'a'.repeat(64)}`,
    status: 200,
    latencyMs: 1,
    client: { kind: 'web' },
    userAgentFamily: 'chrome',
    hasSessionCookie: false,
    hasCsrfToken: false,
  });
  expect(lines.map(line => line.event)).toEqual(['log.rejected']);
});

it('reports errors in the Error Reporting shape with identifiers redacted from the stack', () => {
  const { logger, lines } = capturedLog('info');
  const error = new TypeError(
    `no ledger for ${secrets[0]} at ${secrets[1]}: ${secrets[3]} ${secrets[4]} 김민수`,
  );
  logError(logger, error, '/api/groups/:groupId/transactions');

  const [line] = lines;
  expect(line).toMatchObject({
    severity: 'ERROR',
    event: 'server.error',
    errorName: 'TypeError',
    route: '/api/groups/:groupId/transactions',
    '@type': 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent',
    serviceContext: { service: 'speely-server' },
  });
  expect(line.message).toMatch(/^TypeError: \[message withheld\]\n\s+at /);
  for (const secret of [...secrets, '김민수']) expect(JSON.stringify(line)).not.toContain(secret);
  expect(line).not.toHaveProperty('stack');
});

it('keeps an ApiError fixed message on its stack', () => {
  const { logger, lines } = capturedLog('info');
  logError(logger, new ApiError(503, 'Jev 분류 서버를 준비 중이에요.'));
  expect(String(lines[0].message)).toMatch(/^ApiError: Jev 분류 서버를 준비 중이에요\.\n\s+at /);
});

it('stamps every line inside a span with its trace and span ids', () => {
  const { logger, lines } = capturedLog('info');
  const span = trace.getTracer('test').startSpan('test');
  const { traceId, spanId } = span.spanContext();
  context.with(trace.setSpan(context.active(), span), () =>
    logEvent(logger, { event: 'server.stopping' }),
  );
  span.end();
  logEvent(logger, { event: 'server.stopping' });

  expect(lines[0]).toMatchObject({
    'logging.googleapis.com/trace': `projects/speely-test/traces/${traceId}`,
    'logging.googleapis.com/spanId': spanId,
    'logging.googleapis.com/trace_sampled': true,
  });
  expect(lines[1]).not.toHaveProperty('logging.googleapis.com/trace');
});

it('names the background job a line was written for, apart from any request', () => {
  const { logger, lines } = capturedLog('info');
  runAsJob('privacy_log.delivery', () =>
    logEvent(logger, { event: 'privacy_log.delivered', entryCount: 2 }),
  );
  logEvent(logger, { event: 'server.stopping' });

  expect(lines[0]).toMatchObject({ operation: { type: 'job', job: 'privacy_log.delivery' } });
  expect(lines[1]).not.toHaveProperty('operation');
});

it('stays quiet outside production unless a level is set, and refuses malformed settings', () => {
  expect(telemetrySettings({}, false).log.level).toBe('silent');
  expect(telemetrySettings({}, true)).toEqual({
    log: { level: 'info', format: 'json', gcpProject: undefined, release: undefined },
    tracing: { otlpTracesEndpoint: undefined, sampleRatio: 1 },
    categorizationLog: true,
  });
  expect(telemetrySettings({}, false).categorizationLog).toBe(false);
  expect(
    telemetrySettings(
      {
        SPEELY_LOG_LEVEL: 'debug',
        SPEELY_LOG_FORMAT: 'pretty',
        SPEELY_GCP_PROJECT: 'speely-prod',
        SPEELY_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
        SPEELY_TRACE_SAMPLE_RATIO: '0.25',
        SPEELY_RELEASE: '3f9a1c2b7d4e',
        SPEELY_CATEGORIZATION_LOG: 'off',
      },
      false,
    ),
  ).toEqual({
    log: { level: 'debug', format: 'pretty', gcpProject: 'speely-prod', release: '3f9a1c2b7d4e' },
    tracing: { otlpTracesEndpoint: 'http://127.0.0.1:4318/v1/traces', sampleRatio: 0.25 },
    categorizationLog: false,
  });
  expect(() => telemetrySettings({ SPEELY_TRACE_SAMPLE_RATIO: '2' }, true)).toThrow(
    'SPEELY_TRACE_SAMPLE_RATIO',
  );
  expect(() => telemetrySettings({ SPEELY_LOG_LEVEL: 'verbose' }, true)).toThrow(
    'SPEELY_LOG_LEVEL',
  );
});

it('reports process health as a job with ledger file sizes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'speely-health-'));
  const databasePath = join(directory, 'ledger.sqlite');
  await writeFile(databasePath, 'x'.repeat(4096));
  const { logger, lines } = capturedLog('info');
  const stop = startProcessHealthReports({ logger, databasePath, intervalMs: 10 });

  try {
    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
  } finally {
    stop();
    await rm(directory, { recursive: true });
  }
  expect(lines[0]).toMatchObject({
    event: 'process.health',
    operation: { type: 'job', job: 'process.health' },
    databaseBytes: 4096,
    rssBytes: expect.any(Number),
    eventLoopDelayP99Ms: expect.any(Number),
    activeResourceCount: expect.any(Number),
  });
  expect(lines[0]).not.toHaveProperty('walBytes');
});
