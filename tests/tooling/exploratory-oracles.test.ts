import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { TransactionInput } from '../../domain/contracts';
import { schemaMigrations } from '../../db/migrations';
import {
  ledgerViolations,
  vanishedTransactions,
  emptyLedgerSnapshot,
  type LedgerSnapshot,
} from '../../scripts/device/exploratory/ledger-invariants';
import { readLedgerSnapshot } from '../../scripts/device/exploratory/ledger-snapshot';
import {
  logcatOracleHits,
  packageUid,
  productionOracleHits,
  productionWatchFilter,
  serverOracleHits,
} from '../../scripts/device/exploratory/log-oracles';
import {
  parseFindings,
  parseStepNumbers,
  precedingAction,
  recordingsCovering,
  sessionSummary,
} from '../../scripts/device/exploratory/session-report';
import {
  startProductionWatch,
  startServerAndLedgerWatch,
} from '../../scripts/device/exploratory/session-watches';
import { syntheticFixtures } from '../../scripts/device/exploratory/synthetic-fixtures';
import { parseCloudLogEntries, parseServerLogLines } from '../../scripts/device/run-log-records';
import type { ActionLogEntry } from '../../scripts/device/exploratory/phone-daemon';

const serverLines = [
  {
    severity: 'INFO',
    time: '2026-10-24T01:00:00.000Z',
    event: 'http.request',
    method: 'GET',
    route: '/api/me',
    status: 200,
    latencyMs: 3,
  },
  {
    severity: 'INFO',
    time: '2026-10-24T01:00:01.000Z',
    event: 'http.request',
    method: 'POST',
    route: '/api/groups/:groupId/import',
    status: 503,
    latencyMs: 9,
    'logging.googleapis.com/trace': 'projects/p/traces/0123456789abcdef0123456789abcdef',
  },
  {
    severity: 'ERROR',
    time: '2026-10-24T01:00:02.000Z',
    event: 'server.error',
    errorClass: 'TypeError',
    message: 'server.error',
  },
  {
    severity: 'WARNING',
    time: '2026-10-24T01:00:03.000Z',
    event: 'log.rejected',
    message: 'log.rejected',
  },
  {
    severity: 'ERROR',
    time: '2026-10-24T01:00:04.000Z',
    event: 'mail.failed',
    message: 'mail.failed',
  },
]
  .map(line => JSON.stringify(line))
  .join('\n');

it('turns the server log into 5xx, error-level and log.rejected hits, timed for the action log', () => {
  const hits = serverOracleHits(parseServerLogLines(`${serverLines}\nnot json\n{"cut`));
  expect(hits.map(hit => [hit.kind, new Date(hit.timeMs).toISOString()])).toEqual([
    ['server-5xx', '2026-10-24T01:00:01.000Z'],
    ['server-error', '2026-10-24T01:00:02.000Z'],
    ['log-rejected', '2026-10-24T01:00:03.000Z'],
    ['server-error', '2026-10-24T01:00:04.000Z'],
  ]);
  expect(hits[0].detail).toBe(
    'event=http.request severity=INFO method=POST route=/api/groups/:groupId/import status=503 trace=0123456789abcdef0123456789abcdef',
  );
});

it('flags any production request from the test phone, and production failures in the window', () => {
  const records = parseCloudLogEntries([
    {
      timestamp: '2026-10-24T01:00:00Z',
      trace: 'projects/speely/traces/0123456789abcdef0123456789abcdef',
      httpRequest: {
        requestUrl: 'https://speely.app/api/me?x=1',
        status: 200,
        userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) Speely/1.0',
      },
    },
    {
      timestamp: '2026-10-24T01:00:01Z',
      httpRequest: {
        requestUrl: 'https://speely.app/api/me',
        status: 502,
        userAgent: 'Mozilla/5.0 (iPhone)',
      },
    },
    {
      timestamp: '2026-10-24T01:00:02Z',
      severity: 'ERROR',
      jsonPayload: { event: 'server.error' },
    },
    {
      timestamp: '2026-10-24T01:00:03Z',
      severity: 'INFO',
      jsonPayload: { event: 'categorization.outcome', logStream: 'jev-categorization' },
    },
  ]);
  expect(productionOracleHits(records, 'SM-S921N').map(hit => hit.kind)).toEqual([
    'phone-request',
    'server-5xx',
    'server-error',
  ]);
  expect(productionOracleHits(records, 'SM-F971N').map(hit => hit.kind)).toEqual([
    'server-5xx',
    'server-error',
  ]);
});

async function inScratch(prefix: string, run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

it('keeps the production watch alive after a failed read, and still stops on a phone request', async () => {
  await inScratch('speely-production-watch-', async directory => {
    const hits: { kind: string }[] = [];
    const phoneRequests: unknown[] = [];
    const filters: string[] = [];
    const replies: Array<() => Promise<unknown[]>> = [
      async () => {
        throw new Error('gcloud: network unreachable');
      },
      async () => [
        {
          timestamp: '2026-10-24T01:10:00Z',
          httpRequest: {
            requestUrl: 'https://speely.app/api/me',
            status: 200,
            userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) Speely/1.0',
          },
        },
      ],
      async () => [],
    ];
    const watch = startProductionWatch({
      phoneModel: 'SM-S921N',
      sinceMs: Date.parse('2026-10-24T01:00:00Z'),
      logPath: join(directory, 'production-watch.jsonl'),
      sink: async found => {
        hits.push(...found);
      },
      onPhoneRequest: hit => phoneRequests.push(hit),
      readEntries: async filter => {
        filters.push(filter);
        const reply = replies.shift();
        if (reply === undefined) throw new Error('no more replies');
        return reply();
      },
    });
    expect(await watch.poll()).toBe('failed');
    expect(await watch.poll()).toBe('read');
    await watch.stop();
    expect(hits.map(hit => hit.kind)).toEqual(['watch-failed', 'phone-request']);
    expect(phoneRequests).toHaveLength(1);
    expect(filters[0]).toContain('2026-10-24T01:00:00.000Z');
    // Late-ingested entries stay reachable: the next read starts before the newest entry seen, not at it.
    expect(filters[2]).toContain('2026-10-24T01:05:00.000Z');
  });
});

it('moves past a full page of production entries instead of rereading it, and records the gap', async () => {
  await inScratch('speely-production-watch-', async directory => {
    const hits: { kind: string }[] = [];
    const filters: string[] = [];
    const page = Array.from({ length: 5000 }, (_, index) => ({
      timestamp: new Date(Date.parse('2026-10-24T01:00:00Z') + index * 10).toISOString(),
      severity: 'ERROR',
      jsonPayload: { event: 'server.error' },
    }));
    const watch = startProductionWatch({
      phoneModel: 'SM-S921N',
      sinceMs: Date.parse('2026-10-24T01:00:00Z'),
      logPath: join(directory, 'production-watch.jsonl'),
      sink: async found => {
        hits.push(...found);
      },
      onPhoneRequest: () => {},
      readEntries: async filter => {
        filters.push(filter);
        return filters.length === 1 ? page : [];
      },
    });
    await watch.poll();
    await watch.poll();
    await watch.stop();
    expect(filters[1]).toContain(page.at(-1)?.timestamp);
    expect(hits.filter(hit => hit.kind === 'watch-failed')).toHaveLength(1);
  });
});

it('stops on a phone request in a full page even when the gap cannot be written', async () => {
  await inScratch('speely-production-watch-', async directory => {
    const phoneRequests: unknown[] = [];
    const page = Array.from({ length: 5000 }, (_, index) => ({
      timestamp: new Date(Date.parse('2026-10-24T01:00:00Z') + index * 10).toISOString(),
      httpRequest: { status: 200, userAgent: `Mozilla/5.0 (Linux; Android 14; SM-S921N) ${index}` },
    }));
    const watch = startProductionWatch({
      phoneModel: 'SM-S921N',
      sinceMs: Date.parse('2026-10-24T01:00:00Z'),
      logPath: join(directory, 'production-watch.jsonl'),
      sink: async () => {
        throw new Error('disk full');
      },
      onPhoneRequest: hit => phoneRequests.push(hit),
      readEntries: async () => page,
    });
    expect(await watch.poll()).toBe('failed');
    await watch.stop();
    expect(phoneRequests).toHaveLength(1);
  });
});

it('keeps reading production after the phone is closed, for requests ingested late', async () => {
  await inScratch('speely-production-watch-', async directory => {
    const phoneRequests: unknown[] = [];
    const reads: number[] = [];
    const watch = startProductionWatch({
      settleMs: 300,
      phoneModel: 'SM-S921N',
      sinceMs: Date.parse('2026-10-24T01:00:00Z'),
      logPath: join(directory, 'production-watch.jsonl'),
      sink: async () => {},
      onPhoneRequest: hit => phoneRequests.push(hit),
      // The phone's last request lands in Cloud Logging only on the second read after it is closed.
      readEntries: async () => {
        reads.push(Date.now());
        return reads.length < 2
          ? []
          : [
              {
                timestamp: '2026-10-24T01:10:00Z',
                httpRequest: {
                  status: 200,
                  userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921N)',
                },
              },
            ];
      },
    });
    const settleStartMs = Date.now();
    await watch.settle();
    await watch.stop();
    expect(Date.now() - settleStartMs).toBeGreaterThanOrEqual(300);
    expect(reads.length).toBeGreaterThanOrEqual(2);
    expect(phoneRequests).toHaveLength(1);
  });
});

it('stops the production watch at once when the phone was never pointed anywhere', async () => {
  await inScratch('speely-production-watch-', async directory => {
    const neverPointed = startProductionWatch({
      settleMs: 60000,
      phoneModel: 'SM-S921N',
      sinceMs: Date.now(),
      logPath: join(directory, 'production-watch.jsonl'),
      sink: async () => {},
      onPhoneRequest: () => {},
      readEntries: async () => [],
    });
    const stopStartMs = Date.now();
    await neverPointed.stop();
    expect(Date.now() - stopStartMs).toBeLessThan(1000);
  });
});

it('stops on a phone request even when its report cannot be written', async () => {
  await inScratch('speely-production-watch-', async directory => {
    const phoneRequests: unknown[] = [];
    const hits: { kind: string }[] = [];
    const watch = startProductionWatch({
      phoneModel: 'SM-S921N',
      sinceMs: Date.parse('2026-10-24T01:00:00Z'),
      logPath: join(directory, 'missing-directory', 'production-watch.jsonl'),
      sink: async found => {
        hits.push(...found);
      },
      onPhoneRequest: hit => phoneRequests.push(hit),
      readEntries: async () => [
        {
          timestamp: '2026-10-24T01:10:00Z',
          httpRequest: { status: 200, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921N)' },
        },
      ],
    });
    expect(await watch.poll()).toBe('failed');
    await watch.stop();
    expect(phoneRequests).toHaveLength(1);
    expect(hits.map(hit => hit.kind)).toEqual(['phone-request', 'watch-failed']);
  });
});

it('keeps the server hits when the ledger cannot be read', async () => {
  await inScratch('speely-server-watch-', async directory => {
    const hits: { source: string; kind: string }[] = [];
    const logPath = join(directory, 'server.log');
    const databasePath = join(directory, 'ledger.sqlite');
    await writeFile(logPath, `${serverLines}\n`);
    await writeFile(databasePath, 'not a database');
    const watch = startServerAndLedgerWatch({
      logPath,
      databasePath,
      sink: async found => {
        hits.push(...found);
      },
    });
    expect(await watch.poll()).toBe('failed');
    await watch.stop();
    expect(hits.map(hit => `${hit.source}:${hit.kind}`)).toEqual([
      'server:server-5xx',
      'server:server-error',
      'server:log-rejected',
      'server:server-error',
      'ledger:watch-failed',
      'ledger:watch-failed',
    ]);
  });
});

it('keeps the server and ledger watch alive after a failed read', async () => {
  await inScratch('speely-server-watch-', async directory => {
    const hits: { kind: string }[] = [];
    const logPath = join(directory, 'server.log');
    const watch = startServerAndLedgerWatch({
      logPath,
      databasePath: join(directory, 'ledger.sqlite'),
      sink: async found => {
        hits.push(...found);
      },
    });
    expect(await watch.poll()).toBe('failed');
    await writeFile(logPath, `${serverLines}\n`);
    expect(await watch.poll()).toBe('read');
    await watch.stop();
    expect(hits.map(hit => hit.kind)).toEqual([
      'watch-failed',
      'server-5xx',
      'server-error',
      'log-rejected',
      'server-error',
    ]);
  });
});

it('builds the production watch query without letting a phone model or time inject filter terms', () => {
  expect(
    productionWatchFilter({ sinceIso: '2026-10-24T01:00:00.000Z', phoneModel: 'SM-F971N' }),
  ).toBe(
    'timestamp>="2026-10-24T01:00:00.000Z" AND NOT jsonPayload.logStream:* AND (httpRequest.userAgent:"SM-F971N" OR httpRequest.status>=500 OR severity>=ERROR OR jsonPayload.event="log.rejected")',
  );
  expect(() =>
    productionWatchFilter({ sinceIso: '2026-10-24T01:00:00Z', phoneModel: 'x" OR "' }),
  ).toThrow('phone model');
  expect(() =>
    productionWatchFilter({ sinceIso: 'yesterday" OR true', phoneModel: 'SM-F971N' }),
  ).toThrow('watch start');
});

it("keeps only Speely's crashes and ANRs from logcat events", () => {
  const events = [
    '1792800000.123  1000  1500 I am_crash: [4242,0,app.speely.diary,948452934,java.lang.IllegalStateException,boom,App.java,12,0]',
    '1792800001.000  1000  1500 I am_crash: [5151,0,com.kakao.talk,948452934,java.lang.NullPointerException,their data,Main.java,3,0]',
    '1792800002.500  1000  1500 I am_anr  : [0,4242,app.speely.diary,820526661,Input dispatching timed out]',
    '1792800003.000  1000  1500 I am_proc_start: [0,4243,10234,app.speely.diary,activity,{app.speely.diary/app.speely.diary.MainActivity}]',
    '--------- beginning of events',
  ].join('\n');
  const hits = logcatOracleHits(events, 'app.speely.diary');
  expect(hits.map(hit => [hit.kind, hit.timeMs])).toEqual([
    ['app-crash', 1792800000123],
    ['app-anr', 1792800002500],
  ]);
  expect(JSON.stringify(hits)).not.toContain('kakao');
  expect(
    packageUid(
      'package:com.other uid:10001\npackage:app.speely.diary uid:10234\n',
      'app.speely.diary',
    ),
  ).toBe(10234);
  expect(packageUid('', 'app.speely.diary')).toBeUndefined();
});

const owner = '0b1f7a4e-1111-4c1d-9a51-000000000001';
const ledger = '0b1f7a4e-2222-4c1d-9a51-000000000002';

function input(fields: Partial<TransactionInput> & { clientId: string }): TransactionInput {
  return {
    merchant: '행복식당',
    issuer: '삼성카드',
    amount: 12500,
    currency: 'KRW',
    date: '2026-10-23',
    time: '12:34',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'suggested',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
    ...fields,
  };
}

const purchaseId = '9a3c2f10-3333-4c1d-9a51-000000000003';

function row(
  payload: TransactionInput | string,
  createdAt = '2026-10-24T01:00:00.000Z',
  id?: string,
) {
  const clientId =
    typeof payload === 'string' ? '00000000-0000-4000-8000-000000000000' : payload.clientId;
  return {
    id: id ?? `tx-${clientId}`,
    groupId: ledger,
    ownerId: owner,
    clientId,
    createdAt,
    payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
  };
}

function snapshot(
  transactions: LedgerSnapshot['transactions'],
  extra: Partial<LedgerSnapshot> = {},
): LedgerSnapshot {
  return {
    userIds: [owner],
    groups: [{ id: ledger, ownerId: owner }],
    members: [{ groupId: ledger, userId: owner }],
    transactions,
    aliases: [],
    ...extra,
  };
}

const clientIds = Array.from(
  { length: 8 },
  (_, index) => `5e0c1b2a-0000-4000-8000-00000000000${index}`,
);

it('finds nothing wrong in a consistent ledger with a partial refund', () => {
  const purchase = row(input({ clientId: clientIds[0] }), '2026-10-24T01:00:00.000Z', purchaseId);
  const refund = row(
    input({ clientId: clientIds[1], kind: 'refund', amount: 1000, refundOf: purchaseId }),
  );
  const other = row(input({ clientId: clientIds[2], amount: 12500 }), '2026-10-24T02:00:00.000Z');
  expect(ledgerViolations(snapshot([purchase, refund, other]))).toEqual([]);
  expect(ledgerViolations(emptyLedgerSnapshot)).toEqual([]);
});

it('reports payloads that break the contract, such as fractional or negative won', () => {
  const kinds = ledgerViolations(
    snapshot([
      row(input({ clientId: clientIds[0], amount: 12.5 })),
      row(input({ clientId: clientIds[1], amount: -500 })),
      row('{not json'),
      { ...row(input({ clientId: clientIds[2] })), clientId: clientIds[3] },
    ]),
  );
  expect(kinds.map(violation => violation.kind)).toEqual([
    'invalid-payload',
    'invalid-payload',
    'invalid-payload',
    'invalid-payload',
  ]);
  expect(kinds[0].detail).toContain('amount');
});

it('reports orphans, refunds beyond their purchase and refunds of nothing', () => {
  const purchase = row(input({ clientId: clientIds[0], amount: 5000 }), undefined, purchaseId);
  const violations = ledgerViolations(
    snapshot(
      [
        purchase,
        row(
          input({
            clientId: clientIds[1],
            kind: 'refund',
            amount: 3000,
            refundOf: purchaseId,
            time: '13:00',
          }),
        ),
        row(
          input({
            clientId: clientIds[2],
            kind: 'refund',
            amount: 3000,
            refundOf: purchaseId,
            time: '14:00',
          }),
        ),
        row(
          input({
            clientId: clientIds[3],
            kind: 'refund',
            amount: 100,
            refundOf: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
          }),
        ),
        { ...row(input({ clientId: clientIds[4], amount: 1 })), groupId: 'deleted-ledger' },
      ],
      { aliases: [{ ownerId: owner, clientId: clientIds[5], transactionId: 'gone' }] },
    ),
  );
  expect(violations.map(violation => violation.kind).toSorted()).toEqual([
    'orphan-row',
    'orphan-row',
    'refund-exceeds-purchase',
    'refund-without-purchase',
  ]);
  expect(
    violations.find(violation => violation.kind === 'refund-exceeds-purchase')?.detail,
  ).toContain('6000 won, more than its 5000 won');
});

it('reports the same purchase saved twice moments apart, but not a repeat purchase hours later', () => {
  const first = row(input({ clientId: clientIds[0] }), '2026-10-24T01:00:00.000Z');
  const retried = row(input({ clientId: clientIds[1] }), '2026-10-24T01:00:05.000Z');
  const nextDay = row(input({ clientId: clientIds[2] }), '2026-10-24T09:00:00.000Z');
  const violations = ledgerViolations(snapshot([first, retried, nextDay]));
  expect(violations).toEqual([
    {
      kind: 'retry-duplicate',
      key: `duplicate:${retried.id}`,
      detail: `transaction ${retried.id} repeats ${first.id} 5000 ms later with another client id`,
    },
  ]);
});

it('reports transactions that vanish while their account and ledger remain, not those removed with an account', () => {
  const kept = row(input({ clientId: clientIds[0] }));
  const lost = row(input({ clientId: clientIds[1], amount: 7000 }));
  const before = snapshot([kept, lost]);
  expect(vanishedTransactions(before, snapshot([kept]))).toEqual([
    {
      kind: 'vanished-transaction',
      key: `vanished:${lost.id}`,
      detail: `transaction ${lost.id} disappeared while its account and ledger remain`,
    },
  ]);
  expect(
    vanishedTransactions(before, snapshot([], { userIds: [], groups: [], members: [] })),
  ).toEqual([]);
});

it('reads the invariant rows from a migrated ledger without writing to it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'speely-ledger-snapshot-'));
  try {
    const databasePath = join(directory, 'ledger.sqlite');
    expect(readLedgerSnapshot(databasePath)).toEqual(emptyLedgerSnapshot);
    const database = new DatabaseSync(databasePath);
    database.exec(schemaMigrations[0].sql.sqlite);
    database
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(owner, 'a@example.test', '테스터', 'hash');
    database.prepare('INSERT INTO groups VALUES(?,?,?)').run(ledger, '우리집', owner);
    database.prepare('INSERT INTO members VALUES(?,?)').run(ledger, owner);
    const payload = input({ clientId: clientIds[0] });
    database
      .prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?,?)')
      .run(
        'tx-a',
        ledger,
        owner,
        payload.clientId,
        null,
        1,
        JSON.stringify(payload),
        '2026-10-24T01:00:00.000Z',
      );
    database.close();
    const read = readLedgerSnapshot(databasePath);
    expect(read).toMatchObject({
      userIds: [owner],
      groups: [{ id: ledger, ownerId: owner }],
      transactions: [{ id: 'tx-a', clientId: payload.clientId }],
    });
    expect(ledgerViolations(read)).toEqual([]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const findingsMarkdown = `# Findings

Some notes before the first finding.

## Refund total goes negative after relaunch
Severity: wrong data
Steps:
1. Sign up and add a purchase of 5,000원 by hand.
2. Add a refund of 6,000원 linked to it.
3) Relaunch.
Expected: the refund is refused.
Actual: the month total shows -1,000원.
Phone steps: 12-14, 20
Screens: screens/0014.png, screens/0020.png

## Typo on the sharing screen
Severity: cosmetic
Steps:
1. Open 함께 쓰기.
Expected: no typo
Actual: typo
Phone steps: 3
`;

it('parses the findings the brief asks for, with their phone steps and screens', () => {
  const findings = parseFindings(findingsMarkdown);
  expect(findings).toHaveLength(2);
  expect(findings[0]).toEqual({
    title: 'Refund total goes negative after relaunch',
    severity: 'wrong data',
    steps: [
      'Sign up and add a purchase of 5,000원 by hand.',
      'Add a refund of 6,000원 linked to it.',
      'Relaunch.',
    ],
    expected: 'the refund is refused.',
    actual: 'the month total shows -1,000원.',
    phoneSteps: [12, 13, 14, 20],
    screens: ['screens/0014.png', 'screens/0020.png'],
  });
  expect(findings[1].phoneSteps).toEqual([3]);
  expect(parseFindings('# Findings\n\n')).toEqual([]);
  expect(parseStepNumbers('5-3, 7, 1-100000')).toEqual([1, 5, 7]);
});

function action(step: number, startMs: number): ActionLogEntry {
  return {
    step,
    startMs,
    endMs: startMs + 500,
    argv: ['tap', '1', '2'],
    action: 'tap',
    outcome: 'done',
    output: 'tap',
  };
}

it('places each oracle hit after the action that preceded it, with the recordings around it', () => {
  const actions = [action(1, 1000), action(2, 5000), action(3, 9000)];
  expect(precedingAction(actions, 999)).toBeUndefined();
  expect(precedingAction(actions, 5000)?.step).toBe(2);
  expect(precedingAction(actions, 8999)?.step).toBe(2);
  const recordings = [
    { path: 'recordings/recording-001.h264', startMs: 0, endMs: 170000 },
    { path: 'recordings/recording-002.h264', startMs: 170000, endMs: 340000 },
  ];
  expect(recordingsCovering(recordings, { fromMs: 160000, toMs: 175000 })).toEqual([
    'recordings/recording-001.h264',
    'recordings/recording-002.h264',
  ]);

  const summary = sessionSummary({
    session: { sessionId: 's1' },
    findings: parseFindings(findingsMarkdown),
    hits: [{ source: 'server', kind: 'server-5xx', timeMs: 6000, detail: 'status=503' }],
    actions: [...actions, action(12, 200000), action(14, 201000)],
    recordings,
    evidence: { actionLog: 'action-log.jsonl' },
  });
  expect(summary).toMatchObject({
    sessionId: 's1',
    oracleHits: [
      {
        kind: 'server-5xx',
        precedingAction: { step: 2, command: 'tap 1 2' },
        recordings: ['recordings/recording-001.h264'],
      },
    ],
    findings: [
      { phoneActions: [{ step: 12 }, { step: 14 }], recordings: ['recordings/recording-002.h264'] },
      { phoneActions: [{ step: 3 }] },
    ],
  });
});

it('writes invented fixtures in four encodings and a workbook, dated around the session day', () => {
  const fixtures = syntheticFixtures('2026-10-24');
  const byName = new Map(fixtures.map(fixture => [fixture.name, fixture.bytes]));
  const utf8 = new TextDecoder('utf-8').decode(byName.get('statement-utf8.csv'));
  expect(utf8).toContain('2026-10-23,행복식당,12500,삼성카드');
  expect(utf8).toContain('"줄바꿈\n식당"');
  expect(utf8).toContain('-45000');
  expect(
    new TextDecoder('utf-8', { ignoreBOM: true })
      .decode(byName.get('statement-utf8-bom.csv'))
      .startsWith('﻿이용일'),
  ).toBe(true);
  expect(new TextDecoder('utf-16le').decode(byName.get('statement-utf16.csv'))).toBe(utf8);
  expect(new TextDecoder('euc-kr').decode(byName.get('statement-euc-kr.csv'))).toContain(
    '2026-10-22,모모카페,4800,신한카드',
  );
  expect(new TextDecoder().decode(byName.get('card-notifications.txt'))).toContain(
    '10/23 12:34 행복식당',
  );
  expect(byName.get('statement.xlsx')?.slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
});
