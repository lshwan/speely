import { defaultLogBucket, type LogQuery } from './cloud-logging';
import { allOf, loggedSince, negated, tracedAs } from './cloud-logging-filter';

// The Cloud Logging filters the staging logs step reads with, besides the 5xx one in server-error-responses.ts.

/** What every filter of one run's logs check shares: the project and the run's start. */
export type RunLogScope = { readonly project: string; readonly since: string };

/** The log stream the server writes its categorization entries to, and the name of the bucket that keeps them. */
export const categorizationStream = 'jev-categorization';

/** Marks the one ERROR record the logs check writes itself, so the unexpected-ERROR check can tell it apart. */
export const metricProbeEvent = 'staging.metric_probe';

export function serverLinesFilter(scope: RunLogScope, severity: 'DEFAULT' | 'INFO'): string {
  return allOf([
    `logName="projects/${scope.project}/logs/cos_containers"`,
    'jsonPayload.runtime.instance:*',
    loggedSince(scope.since),
    `severity=${severity}`,
  ]);
}

/** One request's records, from the load balancer or the server, found by its trace id. */
export function tracedRecordsFilter(
  scope: RunLogScope,
  { source, traceId }: { source: 'load-balancer' | 'server'; traceId: string },
): string {
  const sourceClause =
    source === 'load-balancer'
      ? 'resource.type="http_load_balancer"'
      : 'jsonPayload.runtime.instance:*';
  return allOf([sourceClause, tracedAs(traceId), loggedSince(scope.since)]);
}

export function rejectedRecordsFilter(scope: RunLogScope): string {
  return allOf(['jsonPayload.event="log.rejected"', loggedSince(scope.since)]);
}

/** The VM guest agent's line when a reboot or shutdown cancels its metadata watch: the VM's, not the app's. */
function guestAgentCancelled(scope: RunLogScope): string {
  return allOf([
    `logName="projects/${scope.project}/logs/GCEGuestAgent"`,
    'jsonPayload.message="Error watching metadata: context canceled"',
  ]);
}

export function unexpectedErrorsFilter(scope: RunLogScope): string {
  return allOf([
    'severity>=ERROR',
    negated(`jsonPayload.event="${metricProbeEvent}"`),
    negated(guestAgentCancelled(scope)),
    loggedSince(scope.since),
  ]);
}

/** The ERROR records unexpectedErrorsFilter leaves out as the guest agent's, so the check can count them. */
export function excludedGuestAgentErrorsFilter(scope: RunLogScope): string {
  return allOf(['severity>=ERROR', guestAgentCancelled(scope), loggedSince(scope.since)]);
}

export function categorizationEntriesFilter(scope: RunLogScope): string {
  return allOf([`jsonPayload.logStream="${categorizationStream}"`, loggedSince(scope.since)]);
}

/** The reads that show the categorization log in its own bucket and nowhere in _Default. */
export function categorizationReads(
  scope: RunLogScope,
  region: string,
): { readonly ownBucket: LogQuery; readonly defaultBucket: LogQuery } {
  const filter = categorizationEntriesFilter(scope);
  return {
    ownBucket: {
      project: scope.project,
      filter,
      limit: 1,
      bucket: { name: categorizationStream, location: region },
    },
    defaultBucket: { project: scope.project, filter, limit: 1, bucket: defaultLogBucket },
  };
}

export function categorizationRequestsFilter(scope: RunLogScope): string {
  return allOf([
    'resource.type="http_load_balancer"',
    'httpRequest.requestUrl:"/api/categories/"',
    loggedSince(scope.since),
  ]);
}
