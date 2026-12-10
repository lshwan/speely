import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { parseArgs, promisify } from 'node:util';
import { readLogEntries, type LogEntry } from './cloud-logging';
import { isTraceId } from './cloud-logging-filter';
import { classifyGcloudFailure, retryTransientAnswers } from './google-api-retry';
import { countMetricPoints } from './monitoring-metric';
import {
  parsePlannedOutages,
  serverErrorResponseFilter,
  serverErrorResponses,
  type PlannedOutage,
} from './server-error-responses';
import { releaseOfEntry, splitRejectedRecords } from './rejected-records';
import {
  categorizationEntriesFilter,
  categorizationRequestsFilter,
  categorizationStream,
  excludedGuestAgentErrorsFilter,
  metricProbeEvent,
  rejectedRecordsFilter,
  serverLinesFilter,
  type RunLogScope,
  tracedRecordsFilter,
  unexpectedErrorsFilter,
} from './staging-log-filters';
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

// Every log.rejected record is read and sorted by release; a full page could hide the candidate's behind the old release's.
const rejectedListingLimit = 500;

// The guest agent lines the ERROR check leaves out are only counted; a full page says the count is a floor.
const excludedListingLimit = 500;

const commitPattern = /^[0-9a-f]{40}$/;

const serverErrorMetric = 'logging.googleapis.com/user/speely_server_errors';

type CheckResult = { readonly check: string; readonly passed: boolean; readonly detail: string };

type LogCheckContext = {
  readonly settings: StagingSettings;
  readonly since: string;
  readonly region: string;
  readonly plannedOutages: readonly PlannedOutage[];
  /** The commit of the release the run upgraded from, when the candidate was built from another one. */
  readonly previousReleaseCommit: string | undefined;
};

function runScope(context: LogCheckContext): RunLogScope {
  return { project: context.settings.project, since: context.since };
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

/** Reads until done or past the deadline, which each read's retries of transient answers also keep to. */
async function pollUntil<Found>(
  read: (deadlineMs: number) => Promise<Found>,
  isDone: (found: Found) => boolean,
): Promise<Found> {
  const deadline = Date.now() + ingestionTimeoutMs;
  for (;;) {
    const found = await read(deadline);
    if (isDone(found) || Date.now() > deadline) return found;
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
  }
}

async function severityParsed(context: LogCheckContext): Promise<CheckResult> {
  const [unparsed, parsed] = await Promise.all([
    readLogEntries({
      project: context.settings.project,
      filter: serverLinesFilter(runScope(context), 'DEFAULT'),
      limit: listedEntryLimit,
    }),
    readLogEntries({
      project: context.settings.project,
      filter: serverLinesFilter(runScope(context), 'INFO'),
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
  if (!isTraceId(traceId))
    return { check: 'trace join', passed: false, detail: 'x-trace-id is not 32 hex digits' };

  const byTrace = (source: 'load-balancer' | 'server') => (deadlineMs: number) =>
    readLogEntries(
      {
        project: context.settings.project,
        filter: tracedRecordsFilter(runScope(context), { source, traceId }),
        limit: 5,
      },
      deadlineMs,
    );
  const [loadBalancer, server] = await Promise.all([
    pollUntil(byTrace('load-balancer'), entries => entries.length > 0),
    pollUntil(byTrace('server'), entries => entries.length > 0),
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
    filter: rejectedRecordsFilter(runScope(context)),
    limit: rejectedListingLimit,
  });
  const { failing, previousRelease } = splitRejectedRecords(
    rejected,
    context.previousReleaseCommit,
  );
  const fullPage = rejected.length >= rejectedListingLimit;
  const previousReleases = [...new Set(previousRelease.map(releaseOfEntry))].join(', ');
  return {
    check: 'no log.rejected from the candidate',
    passed: failing.length === 0 && !fullPage,
    detail: [
      failing.map(describeEntry).join('; ') || 'none',
      `${String(previousRelease.length)} from the previous release ${previousReleases || '(none)'}, not the candidate's`,
      ...(fullPage ? [`a full page of ${String(rejectedListingLimit)}: more may be unread`] : []),
    ].join('; '),
  };
}

async function noUnexpectedErrors(context: LogCheckContext): Promise<CheckResult> {
  const [errors, guestAgentErrors] = await Promise.all([
    readLogEntries({
      project: context.settings.project,
      filter: unexpectedErrorsFilter(runScope(context)),
      limit: listedEntryLimit,
    }),
    readLogEntries({
      project: context.settings.project,
      filter: excludedGuestAgentErrorsFilter(runScope(context)),
      limit: excludedListingLimit,
    }),
  ]);
  return {
    check: 'no unexpected ERROR records',
    passed: errors.length === 0,
    detail: `${errors.map(describeEntry).join('; ') || 'none'}; excluded ${guestAgentErrors.length >= excludedListingLimit ? 'at least ' : ''}${String(guestAgentErrors.length)} guest agent 'context canceled' lines`,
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
  const { stdout } = await classifyGcloudFailure('gcloud auth', () =>
    execFileAsync('gcloud', ['auth', 'print-access-token'], { timeout: requestTimeoutMs }),
  );
  return stdout.trim();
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
    deadlineMs =>
      retryTransientAnswers(
        () =>
          countMetricPoints({
            project: context.settings.project,
            metricType: serverErrorMetric,
            startTime,
            accessToken,
          }),
        { label: 'error metric', deadlineMs },
      ),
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
  const filter = categorizationEntriesFilter(runScope(context));
  const inOwnBucket = await pollUntil(
    deadlineMs =>
      readLogEntries(
        {
          project: context.settings.project,
          filter,
          limit: 1,
          bucket: { name: categorizationStream, location: context.region },
        },
        deadlineMs,
      ),
    entries => entries.length > 0,
  );
  const [inDefault, categorizationRequests] = await Promise.all([
    readLogEntries({ project: context.settings.project, filter, limit: 1 }),
    readLogEntries({
      project: context.settings.project,
      filter: categorizationRequestsFilter(runScope(context)),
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
    'previous-release': { type: 'string' },
    'candidate-release': { type: 'string' },
  },
  strict: true,
});

const previousReleaseCommit = values['previous-release'];
const candidateReleaseCommit = values['candidate-release'];

if (
  !values.since ||
  !values.region ||
  !values['planned-outages'] ||
  (previousReleaseCommit !== undefined && !commitPattern.test(previousReleaseCommit)) ||
  (candidateReleaseCommit !== undefined && !commitPattern.test(candidateReleaseCommit))
)
  throw new Error(
    'Usage: check-staging-logs.ts --since ISO_TIMESTAMP --region REGION --planned-outages FILE [--previous-release COMMIT --candidate-release COMMIT]',
  );

if (
  previousReleaseCommit !== undefined &&
  (candidateReleaseCommit === undefined || candidateReleaseCommit === previousReleaseCommit)
)
  throw new Error(
    "--previous-release needs --candidate-release naming another commit: the candidate's server logs its own commit as its release, so its records would be set apart too",
  );

const context: LogCheckContext = {
  settings: stagingSettings(process.env),
  since: values.since,
  region: values.region,
  plannedOutages: parsePlannedOutages(await readFile(values['planned-outages'], 'utf8')),
  previousReleaseCommit,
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
