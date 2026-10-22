import { z } from 'zod';

/** One server or load-balancer record of a device run, with the keys a test's records are matched by. */
export type RunLogRecord = {
  timeMs: number;
  source: 'server' | 'load-balancer';
  traceId?: string;
  /** Opaque account and ledger ids the record names. */
  linkIds: ReadonlyArray<string>;
  userAgent?: string;
  record: Readonly<Record<string, unknown>>;
};

export type TestWindow = { startMs: number; endMs: number };

/** Where the device suite's JSON reporter writes the run's results. */
export const deviceResultsReportPath = 'reports/device-results.json';

/** The Playwright annotation that carries a test's web-device trace ids, so a run can be matched again later. */
export const webTraceIdsAnnotation = 'web-trace-ids';

/**
 * A dedicated server serves only the suite, so every record in a test's window is the test's. A shared (deployed)
 * server also serves others, so a record is the test's only when it is linked to one: by a trace id the test saw, by
 * the test phone's user agent at the load balancer, or through those to the same trace or account and ledger ids.
 */
export type TestLogScope =
  { kind: 'dedicated-server' } | { kind: 'shared-server'; phoneModel?: string };

export type TestLogRequest = {
  window: TestWindow;
  traceIds: ReadonlyArray<string>;
  scope: TestLogScope;
};

const traceIdPattern = /^[0-9a-f]{32}$/;

/** Cloud Logging writes `projects/<project>/traces/<id>`; a local server writes the bare id. */
function bareTraceId(trace: string | undefined): string | undefined {
  const traceId = trace?.split('/').at(-1);
  return traceId && traceIdPattern.test(traceId) ? traceId : undefined;
}

function linkIdsOf(payload: { accountId?: string; ledgerId?: string }): string[] {
  return [payload.accountId, payload.ledgerId].filter(linkId => linkId !== undefined);
}

const serverLineSchema = z
  .object({
    time: z.iso.datetime(),
    event: z.string(),
    'logging.googleapis.com/trace': z.string().optional(),
    accountId: z.string().optional(),
    ledgerId: z.string().optional(),
    logStream: z.never().optional(),
  })
  .loose();

/** A local server's stdout: one pino JSON record per line. Lines that are not server records are skipped. */
export function parseServerLogLines(text: string): RunLogRecord[] {
  return text.split('\n').flatMap((line): RunLogRecord[] => {
    if (!line.startsWith('{')) return [];
    let candidate: unknown;
    try {
      candidate = JSON.parse(line);
    } catch {
      // A line cut short by a server still writing it; the next read sees it whole.
      return [];
    }
    const parsed = serverLineSchema.safeParse(candidate);
    if (!parsed.success) return [];
    return [
      {
        timeMs: Date.parse(parsed.data.time),
        source: 'server',
        traceId: bareTraceId(parsed.data['logging.googleapis.com/trace']),
        linkIds: linkIdsOf(parsed.data),
        record: parsed.data,
      },
    ];
  });
}

const cloudEntrySchema = z
  .object({
    timestamp: z.iso.datetime({ offset: true }),
    severity: z.string().optional(),
    trace: z.string().optional(),
    httpRequest: z
      .object({
        requestMethod: z.string().optional(),
        requestUrl: z.string().optional(),
        status: z.number().optional(),
        latency: z.string().optional(),
        requestSize: z.string().optional(),
        responseSize: z.string().optional(),
        protocol: z.string().optional(),
        userAgent: z.string().optional(),
      })
      .optional(),
    jsonPayload: z
      .object({
        event: z.string().optional(),
        accountId: z.string().optional(),
        ledgerId: z.string().optional(),
        logStream: z.string().optional(),
        statusDetails: z.string().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

/** A load-balancer URL without its query string, which the run's records never need. */
function pathOf(requestUrl: string | undefined): string | undefined {
  if (requestUrl === undefined) return undefined;
  try {
    return new URL(requestUrl).pathname;
  } catch {
    return undefined;
  }
}

/** Entries from `gcloud logging read --format=json`; the categorization stream and load-balancer client addresses are dropped. */
export function parseCloudLogEntries(entries: unknown): RunLogRecord[] {
  return z
    .array(z.unknown())
    .parse(entries)
    .flatMap((entry): RunLogRecord[] => {
      const parsed = cloudEntrySchema.safeParse(entry);
      if (!parsed.success) return [];
      const { timestamp, severity, trace, httpRequest, jsonPayload } = parsed.data;
      const timeMs = Date.parse(timestamp);
      const traceId = bareTraceId(trace);
      if (jsonPayload?.logStream !== undefined) return [];
      if (httpRequest) {
        const { requestUrl, ...request } = httpRequest;
        return [
          {
            timeMs,
            source: 'load-balancer',
            traceId,
            linkIds: [],
            userAgent: httpRequest.userAgent,
            record: {
              timestamp,
              severity,
              traceId,
              httpRequest: { ...request, path: pathOf(requestUrl) },
              statusDetails: jsonPayload?.statusDetails,
            },
          },
        ];
      }
      if (jsonPayload?.event === undefined) return [];
      return [
        {
          timeMs,
          source: 'server',
          traceId,
          linkIds: linkIdsOf(jsonPayload),
          record: { timestamp, severity, traceId, ...jsonPayload },
        },
      ];
    });
}

function isInWindow(record: RunLogRecord, window: TestWindow): boolean {
  return record.timeMs >= window.startMs && record.timeMs <= window.endMs;
}

function isSeed(record: RunLogRecord, request: TestLogRequest, seedTraces: ReadonlySet<string>) {
  if (record.traceId !== undefined && seedTraces.has(record.traceId)) return true;
  if (!isInWindow(record, request.window)) return false;
  switch (request.scope.kind) {
    case 'dedicated-server':
      return true;
    case 'shared-server': {
      const { phoneModel } = request.scope;
      return (
        phoneModel !== undefined &&
        record.source === 'load-balancer' &&
        record.userAgent?.includes(phoneModel) === true
      );
    }
    default: {
      const unknownScope: never = request.scope;
      throw new Error(`Unknown log scope ${JSON.stringify(unknownScope)}`);
    }
  }
}

/** The records that belong to one test, in time order: its seeds, then whatever shares a trace (at any time) or an account or ledger id (inside the window) with them. */
export function selectTestRecords(
  records: ReadonlyArray<RunLogRecord>,
  request: TestLogRequest,
): RunLogRecord[] {
  const traces = new Set(request.traceIds);
  const linkIds = new Set<string>();
  const selected = new Set(records.filter(record => isSeed(record, request, traces)));

  const isLinked = (record: RunLogRecord) =>
    (record.traceId !== undefined && traces.has(record.traceId)) ||
    (isInWindow(record, request.window) && record.linkIds.some(linkId => linkIds.has(linkId)));

  let previousSize = -1;
  while (selected.size !== previousSize) {
    previousSize = selected.size;
    for (const record of selected) {
      if (record.traceId !== undefined) traces.add(record.traceId);
      for (const linkId of record.linkIds) linkIds.add(linkId);
    }
    for (const record of records) if (isLinked(record)) selected.add(record);
  }
  return [...selected].toSorted((left, right) => left.timeMs - right.timeMs);
}

/** What a reader checks first: failures and records that tried to log outside the allow-list. */
export type TestLogSummary = {
  recordCount: number;
  serverErrorCount: number;
  rejectedCount: number;
  status5xxCount: number;
  /** Distinct account and ledger ids: more than the test created means another user's records were linked in. */
  linkedIdCount: number;
};

const loadBalancerStatusSchema = z.object({ httpRequest: z.object({ status: z.number() }) });

const requestStatusSchema = z.object({ event: z.literal('http.request'), status: z.number() });

function responseStatusOf(record: RunLogRecord): number | undefined {
  if (record.source === 'load-balancer')
    return loadBalancerStatusSchema.safeParse(record.record).data?.httpRequest.status;
  return requestStatusSchema.safeParse(record.record).data?.status;
}

export function summarizeTestRecords(records: ReadonlyArray<RunLogRecord>): TestLogSummary {
  const eventOf = (record: RunLogRecord) => record.record.event;
  return {
    recordCount: records.length,
    serverErrorCount: records.filter(record => eventOf(record) === 'server.error').length,
    rejectedCount: records.filter(record => eventOf(record) === 'log.rejected').length,
    status5xxCount: records.filter(record => (responseStatusOf(record) ?? 0) >= 500).length,
    linkedIdCount: new Set(records.flatMap(record => record.linkIds)).size,
  };
}
