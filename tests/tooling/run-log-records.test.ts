import { expect, it } from 'vitest';
import {
  parseCloudLogEntries,
  parseServerLogLines,
  selectTestRecords,
  summarizeTestRecords,
  unlinkedPhoneRequestCount,
  type RunLogRecord,
} from '../../scripts/device/run-log-records';

const accountId = '6f1c2f6e-3c1a-4d0e-9a8b-1b2c3d4e5f60';
const ledgerId = '7a2d3e4f-5b6c-4d7e-8f90-a1b2c3d4e5f6';
const otherAccountId = '8b3e4f50-6c7d-4e8f-9a01-b2c3d4e5f607';
const traceIds = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32), 'd'.repeat(32)];

const at = (second: number) => `2026-10-22T10:00:${String(second).padStart(2, '0')}.000Z`;
const secondMs = (second: number) => Date.parse(at(second));

function serverLine(second: number, fields: Record<string, unknown>): string {
  return JSON.stringify({ severity: 'INFO', time: at(second), ...fields });
}

it('reads a local server log, skipping torn lines, non-records and the categorization stream', () => {
  const records = parseServerLogLines(
    [
      serverLine(1, {
        event: 'http.request',
        status: 201,
        accountId,
        ledgerId,
        'logging.googleapis.com/trace': traceIds[0],
      }),
      'Debugger attached.',
      '{"severity":"INFO","time":',
      serverLine(2, { event: 'jev.categorization', logStream: 'jev-categorization' }),
      serverLine(3, { event: 'server.stopping' }),
      '',
    ].join('\n'),
  );

  expect(records.map(record => [record.record.event, record.traceId, record.linkIds])).toEqual([
    ['http.request', traceIds[0], [accountId, ledgerId]],
    ['server.stopping', undefined, []],
  ]);
  expect(records[0].timeMs).toBe(secondMs(1));
});

it('reads Cloud Logging entries without load-balancer addresses, query strings or the categorization stream', () => {
  const records = parseCloudLogEntries([
    {
      timestamp: '2026-10-22T10:00:01.123456Z',
      severity: 'INFO',
      trace: `projects/speely/traces/${traceIds[0]}`,
      resource: { type: 'http_load_balancer' },
      httpRequest: {
        requestMethod: 'POST',
        requestUrl: 'https://speely.app/api/groups/x/transactions?reset=secret',
        status: 503,
        remoteIp: '203.0.113.9',
        serverIp: '10.0.0.2',
        userAgent: 'Mozilla/5.0 (Linux; Android 17; SM-F971N) Version/4.0',
      },
      jsonPayload: { statusDetails: 'failed_to_connect_to_backend' },
    },
    {
      timestamp: '2026-10-22T10:00:01.2Z',
      severity: 'ERROR',
      trace: `projects/speely/traces/${traceIds[0]}`,
      jsonPayload: { event: 'server.error', errorName: 'TypeError', accountId },
    },
    {
      timestamp: '2026-10-22T10:00:02Z',
      jsonPayload: {
        event: 'category.suggested',
        logStream: 'jev-categorization',
        merchant: '가게',
      },
    },
    { timestamp: '2026-10-22T10:00:03Z', textPayload: 'not a server record' },
  ]);

  expect(records).toHaveLength(2);
  const [loadBalancer, server] = records;
  expect(loadBalancer.source).toBe('load-balancer');
  expect(loadBalancer.traceId).toBe(traceIds[0]);
  expect(JSON.stringify(loadBalancer.record)).not.toMatch(/203\.0\.113|10\.0\.0\.2|secret/);
  expect(loadBalancer.record.httpRequest).toMatchObject({
    path: '/api/groups/x/transactions',
    status: 503,
  });
  expect(server).toMatchObject({ source: 'server', traceId: traceIds[0], linkIds: [accountId] });
  expect(summarizeTestRecords(records)).toEqual({
    recordCount: 2,
    serverErrorCount: 1,
    rejectedCount: 0,
    status5xxCount: 1,
    linkedIdCount: 1,
  });
});

function record(second: number, fields: Partial<RunLogRecord> = {}): RunLogRecord {
  return {
    timeMs: secondMs(second),
    source: 'server',
    linkIds: [],
    record: { event: 'http.request', second },
    ...fields,
  };
}

const window = { startMs: secondMs(10), endMs: secondMs(20) };

it('selects the records of a test by its traces and the ids its run created, never by its window alone', () => {
  const records = [
    record(9, { traceId: traceIds[1], linkIds: [accountId] }),
    record(12, { traceId: traceIds[0], linkIds: [accountId] }),
    record(13, { traceId: traceIds[0] }),
    record(14, { traceId: traceIds[1] }),
    record(15),
    record(16, { traceId: traceIds[3], linkIds: [otherAccountId] }),
    record(18, { traceId: traceIds[2] }),
    record(25, { traceId: traceIds[0] }),
  ];

  const selected = selectTestRecords(records, {
    window,
    traceIds: [traceIds[2]],
    runCreatedIds: [accountId],
  });

  expect(selected.map(selectedRecord => selectedRecord.record.second)).toEqual([12, 13, 18, 25]);
});

it('gives a phone-only test the records of an account an earlier test of the run created', () => {
  const earlierTestWindow = { startMs: secondMs(0), endMs: secondMs(9) };
  const records = [record(5, { linkIds: [accountId] }), record(12, { linkIds: [accountId] })];

  const selected = selectTestRecords(records, { window, traceIds: [], runCreatedIds: [accountId] });

  expect(selected.map(selectedRecord => selectedRecord.record.second)).toEqual([12]);
  expect(
    selectTestRecords(records, {
      window: earlierTestWindow,
      traceIds: [],
      runCreatedIds: [accountId],
    }).map(selectedRecord => selectedRecord.record.second),
  ).toEqual([5]);
});

it('keeps load-balancer requests only through a linked trace, and only counts the other requests of the phone model', () => {
  const phoneAgent = 'Mozilla/5.0 (Linux; Android 17; SM-F971N) Version/4.0';
  const records = [
    record(11, { source: 'load-balancer', traceId: traceIds[0], userAgent: phoneAgent }),
    record(11, { traceId: traceIds[0], linkIds: [accountId] }),
    record(13, { source: 'load-balancer', traceId: traceIds[1], userAgent: phoneAgent }),
    record(13, { traceId: traceIds[1], linkIds: [otherAccountId, ledgerId] }),
    record(16, { source: 'load-balancer', traceId: traceIds[3], userAgent: 'Chrome' }),
    record(30, { source: 'load-balancer', traceId: traceIds[2], userAgent: phoneAgent }),
  ];

  const selected = selectTestRecords(records, {
    window,
    traceIds: [],
    runCreatedIds: [accountId],
  });

  expect(selected.map(selectedRecord => [selectedRecord.source, selectedRecord.traceId])).toEqual([
    ['load-balancer', traceIds[0]],
    ['server', traceIds[0]],
  ]);
  expect(unlinkedPhoneRequestCount(records, selected, { window, phoneModel: 'SM-F971N' })).toBe(1);
});

it('selects nothing when the test left no trace and touched no id its run created', () => {
  expect(
    selectTestRecords([record(12, { linkIds: [otherAccountId] }), record(13)], {
      window,
      traceIds: [],
      runCreatedIds: [accountId],
    }),
  ).toEqual([]);
});
