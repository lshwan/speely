import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { parseArgs, promisify } from 'node:util';
import { z } from 'zod';
import { readLogEntries, type LogEntry } from './cloud-logging';
import {
  parsePlannedOutages,
  serverErrorResponseFilter,
  serverErrorResponses,
  type PlannedOutage,
} from './server-error-responses';
import { stagingSettings, type StagingSettings } from './staging-run';

// The logging checks of a staging run, on staging's own Cloud Logging since the run started.
// Every record found is reported by its ids, names and severity only, never by its payload.

const execFileAsync = promisify(execFile);

const ingestionTimeoutMs = 5 * 60 * 1000;

const pollIntervalMs = 15000;

const requestTimeoutMs = 30000;

// The error metric's window starts this far before the probe, so its point cannot fall outside it.
const metricLookbackMs = 60000;

// Cloud Logging lags ingestion; the absence checks wait this long after the other checks.
const ingestionMarginMs = 2 * 60 * 1000;

const listedEntryLimit = 50;

const serverErrorMetric = 'logging.googleapis.com/user/speely_server_errors';

const categorizationBucket = 'jev-categorization';

// Marks the one ERROR record this check writes itself, so the unexpected-ERROR check can tell it apart.
const metricProbeEvent = 'staging.metric_probe';

type CheckResult = { readonly check: string; readonly passed: boolean; readonly detail: string };

type LogCheckContext = {
  readonly settings: StagingSettings;
  readonly since: string;
  readonly region: string;
  readonly plannedOutages: readonly PlannedOutage[];
};

function sinceFilter(context: LogCheckContext): string {
  return `timestamp>="${context.since}"`;
}

function serverLines(context: LogCheckContext): string {
  return `logName="projects/${context.settings.project}/logs/cos_containers" AND jsonPayload.runtime.instance:* AND ${sinceFilter(context)}`;
}

function describeEntry(entry: LogEntry): string {
  const event = entry.jsonPayload?.event;
  return [
    entry.severity ?? 'DEFAULT',
    entry.resource.type,
    entry.resource.labels?.instance_id ?? '',
    entry.logName?.split('/').at(-1) ?? '',
    typeof event === 'string' ? event : '',
  ].join(' ');
}

async function pollUntil<Found>(
  read: () => Promise<Found>,
  isDone: (found: Found) => boolean,
): Promise<Found> {
  const deadline = Date.now() + ingestionTimeoutMs;
  for (;;) {
    const found = await read();
    if (isDone(found) || Date.now() > deadline) return found;
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
  }
}

async function severityParsed(context: LogCheckContext): Promise<CheckResult> {
  const [unparsed, parsed] = await Promise.all([
    readLogEntries({
      project: context.settings.project,
      filter: `${serverLines(context)} AND severity=DEFAULT`,
      limit: listedEntryLimit,
    }),
    readLogEntries({
      project: context.settings.project,
      filter: `${serverLines(context)} AND severity=INFO`,
      limit: 1,
    }),
  ]);
  return {
    check: 'server severity parsed from its JSON',
    passed: unparsed.length === 0 && parsed.length === 1,
    detail: `${String(unparsed.length)} server lines without a severity, INFO lines ${parsed.length ? 'present' : 'missing'}`,
  };
}

/** One request of this check's own, found in the load balancer's records and the server's by its trace id. */
async function traceJoined(context: LogCheckContext): Promise<CheckResult> {
  const response = await fetch(new URL('/api/me', context.settings.origin), {
    signal: AbortSignal.timeout(requestTimeoutMs),
  });
  const traceId = response.headers.get('x-trace-id');
  if (!traceId) return { check: 'trace join', passed: false, detail: 'no x-trace-id header' };

  const byTrace = (filter: string) => () =>
    readLogEntries({
      project: context.settings.project,
      filter: `${filter} AND trace:"${traceId}" AND ${sinceFilter(context)}`,
      limit: 5,
    });
  const [loadBalancer, server] = await Promise.all([
    pollUntil(byTrace('resource.type="http_load_balancer"'), entries => entries.length > 0),
    pollUntil(byTrace('jsonPayload.runtime.instance:*'), entries => entries.length > 0),
  ]);
  return {
    check: 'load balancer and server records share one trace',
    passed: loadBalancer.length > 0 && server.length > 0,
    detail: `trace ${traceId}: ${String(loadBalancer.length)} load balancer and ${String(server.length)} server records`,
  };
}

async function noRejectedRecords(context: LogCheckContext): Promise<CheckResult> {
  const rejected = await readLogEntries({
    project: context.settings.project,
    filter: `jsonPayload.event="log.rejected" AND ${sinceFilter(context)}`,
    limit: listedEntryLimit,
  });
  return {
    check: 'no log.rejected',
    passed: rejected.length === 0,
    detail: rejected.map(describeEntry).join('; ') || 'none',
  };
}

async function noUnexpectedErrors(context: LogCheckContext): Promise<CheckResult> {
  const errors = await readLogEntries({
    project: context.settings.project,
    filter: `severity>=ERROR AND NOT jsonPayload.event="${metricProbeEvent}" AND ${sinceFilter(context)}`,
    limit: listedEntryLimit,
  });
  return {
    check: 'no unexpected ERROR records',
    passed: errors.length === 0,
    detail: errors.map(describeEntry).join('; ') || 'none',
  };
}

/** No 5xx answered since the run started, whether the load balancer or the server gave it, at any severity. */
async function noServerErrorResponses(context: LogCheckContext): Promise<CheckResult> {
  const responses = serverErrorResponses(
    await readLogEntries({
      project: context.settings.project,
      filter: serverErrorResponseFilter(context.since, context.plannedOutages),
      limit: listedEntryLimit,
    }),
    context.plannedOutages,
  );
  return {
    check: 'no 5xx from the load balancer or the server',
    passed: responses.length === 0,
    detail: `${responses.map(describeEntry).join('; ') || 'none'} (load balancer answers excused in ${String(context.plannedOutages.length)} planned outages)`,
  };
}

async function accessToken(): Promise<string> {
  const { stdout } = await execFileAsync('gcloud', ['auth', 'print-access-token'], {
    timeout: requestTimeoutMs,
  });
  return stdout.trim();
}

const timeSeriesSchema = z.looseObject({
  timeSeries: z
    .array(
      z.looseObject({
        points: z.array(z.looseObject({ value: z.looseObject({ int64Value: z.string() }) })),
      }),
    )
    .optional(),
});

async function metricCount(context: LogCheckContext, startTime: string): Promise<number> {
  const query = new URLSearchParams({
    filter: `metric.type="${serverErrorMetric}"`,
    'interval.startTime': startTime,
    'interval.endTime': new Date().toISOString(),
  });
  const response = await fetch(
    `https://monitoring.googleapis.com/v3/projects/${context.settings.project}/timeSeries?${query.toString()}`,
    {
      headers: { authorization: `Bearer ${await accessToken()}` },
      signal: AbortSignal.timeout(requestTimeoutMs),
    },
  );
  if (!response.ok) throw new Error(`Monitoring answered ${String(response.status)}`);
  const { timeSeries = [] } = timeSeriesSchema.parse(await response.json());
  return timeSeries
    .flatMap(series => series.points)
    .reduce((sum, point) => sum + Number(point.value.int64Value), 0);
}

/** Writes one ERROR line shaped like the server's, then waits for the error metric to count it. */
async function errorMetricCounts(context: LogCheckContext): Promise<CheckResult> {
  const startTime = new Date(Date.now() - metricLookbackMs).toISOString();
  await execFileAsync(
    'gcloud',
    [
      'logging',
      'write',
      'cos_containers',
      JSON.stringify({ runtime: { instance: 'staging-metric-probe' }, event: metricProbeEvent }),
      '--payload-type=json',
      '--severity=ERROR',
      `--project=${context.settings.project}`,
    ],
    { timeout: requestTimeoutMs },
  );
  const counted = await pollUntil(
    () => metricCount(context, startTime),
    count => count > 0,
  );
  return {
    check: 'the server error metric counts an ERROR line',
    passed: counted > 0,
    detail: `${String(counted)} counted`,
  };
}

/** The server flushes these on a graceful stop, which staging.sh triggers before this check. */
async function categorizationKeptApart(context: LogCheckContext): Promise<CheckResult> {
  const filter = `jsonPayload.logStream="${categorizationBucket}" AND ${sinceFilter(context)}`;
  const inOwnBucket = await pollUntil(
    () =>
      readLogEntries({
        project: context.settings.project,
        filter,
        limit: 1,
        bucket: { name: categorizationBucket, location: context.region },
      }),
    entries => entries.length > 0,
  );
  const [inDefault, categorizationRequests] = await Promise.all([
    readLogEntries({ project: context.settings.project, filter, limit: 1 }),
    readLogEntries({
      project: context.settings.project,
      filter: `resource.type="http_load_balancer" AND httpRequest.requestUrl:"/api/categories/" AND ${sinceFilter(context)}`,
      limit: 1,
    }),
  ]);
  return {
    check: 'the categorization log reaches its own bucket only',
    passed: inOwnBucket.length > 0 && inDefault.length === 0 && categorizationRequests.length === 0,
    detail: `own bucket ${inOwnBucket.length ? 'has entries' : 'empty'}, _Default ${inDefault.length ? 'has entries' : 'clear'}, load balancer categorization requests ${categorizationRequests.length ? 'logged' : 'excluded'}`,
  };
}

const { values } = parseArgs({
  options: {
    since: { type: 'string' },
    region: { type: 'string' },
    'planned-outages': { type: 'string' },
  },
  strict: true,
});

if (!values.since || !values.region || !values['planned-outages'])
  throw new Error(
    'Usage: check-staging-logs.ts --since ISO_TIMESTAMP --region REGION --planned-outages FILE',
  );

const context: LogCheckContext = {
  settings: stagingSettings(process.env),
  since: values.since,
  region: values.region,
  plannedOutages: parsePlannedOutages(await readFile(values['planned-outages'], 'utf8')),
};

const presenceResults = await Promise.all([
  severityParsed(context),
  traceJoined(context),
  errorMetricCounts(context),
  categorizationKeptApart(context),
]);

await new Promise(resolve => setTimeout(resolve, ingestionMarginMs));

const absenceResults = await Promise.all([
  noRejectedRecords(context),
  noUnexpectedErrors(context),
  noServerErrorResponses(context),
]);

const results = [...presenceResults, ...absenceResults];

console.log(JSON.stringify(results, null, 2));

process.exitCode = results.every(result => result.passed) ? 0 : 1;
