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

/** The Playwright annotation that carries the account and ledger ids a test created. */
export const createdIdsAnnotation = 'created-ids';

/** The Playwright annotation naming the test phone's model, which its load-balancer requests carry in their user agent. */
export const phoneModelAnnotation = 'phone-model';

/**
 * What ties a record to one test. The window only bounds the search: a server also serves others (production does),
 * so a record is the test's only when it carries a trace id the test saw or, inside the window, an account or ledger
 * id its run created (the run's ledgers are fresh and synthetic), or it shares a trace with such a record. A phone
 * model in a load-balancer user agent names many phones, so it selects nothing by itself; it only counts.
 */
export type TestLogRequest = {
  window: TestWindow;
  traceIds: ReadonlyArray<string>;
  runCreatedIds: ReadonlyArray<string>;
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

function isSeed(record: RunLogRecord, request: TestLogRequest, runCreatedIds: ReadonlySet<string>) {
  if (record.traceId !== undefined && request.traceIds.includes(record.traceId)) return true;
  return (
    isInWindow(record, request.window) && record.linkIds.some(linkId => runCreatedIds.has(linkId))
  );
}

/** The records that belong to one test, in time order: its seeds, then every record sharing a trace with them. */
export function selectTestRecords(
  records: ReadonlyArray<RunLogRecord>,
  request: TestLogRequest,
): RunLogRecord[] {
  const runCreatedIds = new Set(request.runCreatedIds);
  const seeds = new Set(records.filter(record => isSeed(record, request, runCreatedIds)));
  const traces = new Set(
    [...seeds].flatMap(record => (record.traceId === undefined ? [] : [record.traceId])),
  );
  return records
    .filter(
      record => seeds.has(record) || (record.traceId !== undefined && traces.has(record.traceId)),
    )
    .toSorted((left, right) => left.timeMs - right.timeMs);
}

/** Load-balancer requests from the test phone's model in the window that no trace or id ties to the test: a phone request the run cannot explain, or another user's. Counted, never copied. */
export function unlinkedPhoneRequestCount(
  records: ReadonlyArray<RunLogRecord>,
  selected: ReadonlyArray<RunLogRecord>,
  { window, phoneModel }: { window: TestWindow; phoneModel: string },
): number {
  const selectedRecords = new Set(selected);
  return records.filter(
    record =>
      record.source === 'load-balancer' &&
      isInWindow(record, window) &&
      record.userAgent?.includes(phoneModel) === true &&
      !selectedRecords.has(record),
  ).length;
}

/** What a reader checks first: failures and records that tried to log outside the allow-list. */
export type TestLogSummary = {
  recordCount: number;
  serverErrorCount: number;
  rejectedCount: number;
  status5xxCount: number;
  /** Distinct account and ledger ids: one the run's ledgers do not hold came in through a shared trace and is another user's. */
  linkedIdCount: number;
};

const loadBalancerStatusSchema = z.object({ httpRequest: z.object({ status: z.number() }) });

const requestStatusSchema = z.object({ event: z.literal('http.request'), status: z.number() });

/** The HTTP status a server request record or load-balancer entry reports. */
export function responseStatusOf(record: RunLogRecord): number | undefined {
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
