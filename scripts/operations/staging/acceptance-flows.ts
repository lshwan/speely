import { z } from 'zod';
import { categorizationRoutes } from '../../../server/telemetry/categorization-log';
import {
  selectTestRecords,
  type RunLogRecord,
  type TestWindow,
} from '../../device/run-log-records';

/** What ties staging's records to one acceptance case; see `selectCaseRecords`. */
export type CaseLogRequest = {
  window: TestWindow;
  traceIds: ReadonlyArray<string>;
  createdIds: ReadonlyArray<string>;
  phoneModel: string | undefined;
};

/** The load balancer's answer to one request; the client address and query string are already gone. */
type LoadBalancerRequest = {
  method: string | undefined;
  path: string | undefined;
  status: number | undefined;
  latency: string | undefined;
  statusDetails: string | undefined;
};

export type ServerRequest = { method: string; route: string; status: number; latencyMs: number };

/** One request rebuilt from the records of its trace. */
export type RequestFlow = {
  traceId: string;
  loadBalancer: LoadBalancerRequest | undefined;
  server: ServerRequest | undefined;
  /** The release whose server answered it, as its request record names it. */
  release: string | undefined;
  /** The `info` checkpoints the server logged while answering it, in time order. */
  checkpoints: string[];
};

/** Why a case's flow cannot be rebuilt from the records alone. */
export type FlowGap =
  | { type: 'no-records' }
  | { type: 'trace-without-records'; traceId: string }
  | { type: 'untraced-record'; event: string }
  | { type: 'load-balancer-only'; traceId: string; path: string | undefined; status?: number }
  | { type: 'server-only'; traceId: string; route: string; status: number }
  | {
      type: 'missing-checkpoint';
      traceId: string;
      method: string;
      route: string;
      status: number;
      expected: 'state-change' | 'refusal' | 'server-error';
    };

/**
 * The case's records. Seeds are the trace ids it was answered with; the account and ledger ids it made, and those
 * its own traces name, inside its window; and, inside its window, staging load-balancer requests naming the test
 * phone, which no one else drives on staging. Every record sharing a trace with a seed belongs to it too.
 */
export function selectCaseRecords(
  records: ReadonlyArray<RunLogRecord>,
  request: CaseLogRequest,
): RunLogRecord[] {
  const { window, phoneModel } = request;
  const observedTraceIds = new Set(request.traceIds);
  const phoneTraceIds = records.flatMap(record =>
    phoneModel !== undefined &&
    record.source === 'load-balancer' &&
    record.timeMs >= window.startMs &&
    record.timeMs <= window.endMs &&
    record.userAgent?.includes(phoneModel) === true &&
    record.traceId !== undefined
      ? [record.traceId]
      : [],
  );
  const seededTraceIds = new Set([...observedTraceIds, ...phoneTraceIds]);
  // A case's own traces name the accounts it signed up in the browser; the phone's are found by those ids.
  const tracedIds = records.flatMap(record =>
    record.traceId !== undefined && seededTraceIds.has(record.traceId) ? record.linkIds : [],
  );
  return selectTestRecords(records, {
    window,
    traceIds: [...seededTraceIds],
    runCreatedIds: [...new Set([...request.createdIds, ...tracedIds])],
  });
}

const loadBalancerRecordSchema = z.looseObject({
  httpRequest: z.looseObject({
    requestMethod: z.string().optional(),
    path: z.string().optional(),
    status: z.number().optional(),
    latency: z.string().optional(),
  }),
  statusDetails: z.string().optional(),
});

const serverRequestSchema = z.looseObject({
  event: z.literal('http.request'),
  method: z.string(),
  route: z.string(),
  status: z.number(),
  latencyMs: z.number(),
});

const eventSchema = z.looseObject({ event: z.string() });

const releaseSchema = z.looseObject({ runtime: z.looseObject({ release: z.string() }) });

function loadBalancerRequestOf(record: RunLogRecord): LoadBalancerRequest | undefined {
  const parsed = loadBalancerRecordSchema.safeParse(record.record);
  if (!parsed.success) return undefined;
  const { httpRequest, statusDetails } = parsed.data;
  return {
    method: httpRequest.requestMethod,
    path: httpRequest.path,
    status: httpRequest.status,
    latency: httpRequest.latency,
    statusDetails,
  };
}

function serverRequestOf(record: RunLogRecord): ServerRequest | undefined {
  const parsed = serverRequestSchema.safeParse(record.record);
  if (!parsed.success) return undefined;
  const { method, route, status, latencyMs } = parsed.data;
  return { method, route, status, latencyMs };
}

function eventOf(record: RunLogRecord): string | undefined {
  return eventSchema.safeParse(record.record).data?.event;
}

function releaseOf(record: RunLogRecord): string | undefined {
  return releaseSchema.safeParse(record.record).data?.runtime.release;
}

/** The case's traced records as one flow per request, in the order the requests began. */
export function requestFlowsOf(records: ReadonlyArray<RunLogRecord>): RequestFlow[] {
  const byTrace = new Map<string, RunLogRecord[]>();
  for (const record of records)
    if (record.traceId !== undefined)
      byTrace.set(record.traceId, [...(byTrace.get(record.traceId) ?? []), record]);
  return [...byTrace.entries()].map(([traceId, traced]) => {
    const loadBalancer = traced.find(record => record.source === 'load-balancer');
    const server = traced.flatMap(record => {
      const request = record.source === 'server' ? serverRequestOf(record) : undefined;
      return request ? [{ request, release: releaseOf(record) }] : [];
    });
    return {
      traceId,
      loadBalancer: loadBalancer && loadBalancerRequestOf(loadBalancer),
      server: server.at(0)?.request,
      release: server.at(0)?.release,
      checkpoints: traced.flatMap(record => {
        const event = record.source === 'server' ? eventOf(record) : undefined;
        return event === undefined || event === 'http.request' ? [] : [event];
      }),
    };
  });
}

const healthPath = '/api/health';

/** The load balancer passed the request on and the server answered it. */
const backendAnswered = 'response_sent_by_backend';

const mutatingMethods: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** POST routes that change nothing, so their `http.request` line is the whole flow. */
const readOnlyPostRoutes: ReadonlySet<string> = new Set([
  '/api/account/deletion-result',
  '/api/groups/:groupId/query',
]);

const refusalCheckpoints: ReadonlySet<string> = new Set([
  'request.refused',
  'request.invalid',
  'account.sign_in_refused',
  'rate_limit.hit',
]);

const serverErrorCheckpoints: ReadonlySet<string> = new Set(['server.error', 'request.refused']);

/** The checkpoint a server request's outcome must have left, or undefined when its request line is enough. */
export function expectedCheckpoint(request: ServerRequest): RequestCheckpoint | undefined {
  if (!request.route.startsWith('/api/') || categorizationRoutes.has(request.route))
    return undefined;
  if (request.status >= 500) return 'server-error';
  if (request.status >= 400) return 'refusal';
  if (mutatingMethods.has(request.method) && !readOnlyPostRoutes.has(request.route))
    return 'state-change';
  return undefined;
}

export type RequestCheckpoint = Extract<FlowGap, { type: 'missing-checkpoint' }>['expected'];

function hasCheckpoint(flow: RequestFlow, expected: RequestCheckpoint): boolean {
  switch (expected) {
    case 'server-error':
      return flow.checkpoints.some(event => serverErrorCheckpoints.has(event));
    case 'refusal':
      return flow.checkpoints.some(event => refusalCheckpoints.has(event));
    case 'state-change':
      return flow.checkpoints.some(event => event !== 'log.rejected');
    default: {
      const unexpected: never = expected;
      throw new Error(`unknown checkpoint kind ${String(unexpected)}`);
    }
  }
}

function requestGapsOf(flow: RequestFlow): FlowGap[] {
  const { traceId, loadBalancer, server } = flow;
  if (server === undefined) {
    const answeredByServer = loadBalancer?.statusDetails === backendAnswered;
    if (loadBalancer === undefined || !answeredByServer || loadBalancer.path === healthPath)
      return [];
    return [
      {
        type: 'load-balancer-only',
        traceId,
        path: loadBalancer.path,
        ...(loadBalancer.status === undefined ? {} : { status: loadBalancer.status }),
      },
    ];
  }
  const gaps: FlowGap[] = [];
  // The load balancer does not log categorization requests, which would re-link the anonymous log.
  if (loadBalancer === undefined && !categorizationRoutes.has(server.route))
    gaps.push({ type: 'server-only', traceId, route: server.route, status: server.status });
  const expected = expectedCheckpoint(server);
  if (expected !== undefined && !hasCheckpoint(flow, expected))
    gaps.push({ type: 'missing-checkpoint', traceId, ...server, expected });
  return gaps;
}

/** Every gap between what the case did and what its records show; empty when its whole flow can be rebuilt. */
export function flowGapsOf(
  records: ReadonlyArray<RunLogRecord>,
  { observedTraceIds }: { observedTraceIds: ReadonlyArray<string> },
): FlowGap[] {
  if (records.length === 0) return [{ type: 'no-records' }];
  const flows = requestFlowsOf(records);
  const tracesWithRecords = new Set(flows.map(flow => flow.traceId));
  return [
    ...observedTraceIds
      .filter(traceId => !tracesWithRecords.has(traceId))
      .map((traceId): FlowGap => ({ type: 'trace-without-records', traceId })),
    ...records
      .filter(record => record.traceId === undefined)
      .map((record): FlowGap => ({ type: 'untraced-record', event: eventOf(record) ?? 'unknown' })),
    ...flows.flatMap(requestGapsOf),
  ];
}

/** A case's gaps, judged: the defects, and those of requests the previous release's server answered. */
export type JudgedGaps = { defects: FlowGap[]; previousReleaseGaps: FlowGap[] };

/** The shell's shortest accepted git revision (infra/scripts/staging/upgrade.sh, release_commit_of). */
const shortestRevisionLength = 7;

/** Whether a server's `runtime.release`, a prefix of its commit, names this commit. */
function isReleaseOf(release: string | undefined, commit: string): boolean {
  return (
    release !== undefined && release.length >= shortestRevisionLength && commit.startsWith(release)
  );
}

/**
 * Splits off the checkpoints missing on requests the previous release's server answered: they show what that server
 * could log, not what the candidate does. Every other gap, and every gap on a request the candidate answered, stays a
 * defect.
 */
export function judgeFlowGaps(
  records: ReadonlyArray<RunLogRecord>,
  options: { observedTraceIds: ReadonlyArray<string>; previousRelease: string | undefined },
): JudgedGaps {
  const { previousRelease } = options;
  const gaps = flowGapsOf(records, options);
  if (previousRelease === undefined) return { defects: gaps, previousReleaseGaps: [] };
  const releaseByTrace = new Map(requestFlowsOf(records).map(flow => [flow.traceId, flow.release]));
  const isPreviousReleaseGap = (gap: FlowGap): boolean =>
    gap.type === 'missing-checkpoint' &&
    isReleaseOf(releaseByTrace.get(gap.traceId), previousRelease);
  return {
    defects: gaps.filter(gap => !isPreviousReleaseGap(gap)),
    previousReleaseGaps: gaps.filter(isPreviousReleaseGap),
  };
}

/** One line a reader can place: the request, its route and status, and the checkpoints in order. */
export function describeFlow(flow: RequestFlow): string {
  const { server, loadBalancer } = flow;
  const request = server
    ? `${server.method} ${server.route} ${String(server.status)} ${String(server.latencyMs)}ms`
    : `${loadBalancer?.method ?? '?'} ${loadBalancer?.path ?? '?'} ${String(loadBalancer?.status ?? '?')} (load balancer only)`;
  const checkpoints = flow.checkpoints.length > 0 ? ` → ${flow.checkpoints.join(' → ')}` : '';
  return `${flow.traceId.slice(0, 8)} ${request}${checkpoints}`;
}
