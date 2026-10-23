import { z } from 'zod';
import type { LogEntry } from './cloud-logging';

// A 5xx fails a staging run whatever its severity: the server logs a handled one (an ApiError 503) as a WARNING
// request.refused next to its http.request record, and the load balancer answers its own 502/503 without the
// server logging anything. The load balancer's answers while a step takes the server down on purpose are excused.

const serverErrorStatus = 500;

// Covers the skew between the operator's clock, which records an outage, and Cloud Logging's timestamps.
const plannedOutageMarginMs = 60_000;

/** A window in which a staging step took the server down on purpose (a restart, a reboot, the cutover). */
export type PlannedOutage = { readonly startedAt: Date; readonly endedAt: Date };

const plannedOutageLineSchema = z
  .tuple([z.iso.datetime(), z.iso.datetime()])
  .transform(([startedAt, endedAt]) => ({
    startedAt: new Date(startedAt),
    endedAt: new Date(endedAt),
  }));

/** The planned-outages file the staging steps append to: one `START END` pair of ISO timestamps per line. */
export function parsePlannedOutages(text: string): PlannedOutage[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .map(line => plannedOutageLineSchema.parse(line.split(/\s+/)));
}

function widened(outage: PlannedOutage): { from: string; to: string } {
  return {
    from: new Date(outage.startedAt.getTime() - plannedOutageMarginMs).toISOString(),
    to: new Date(outage.endedAt.getTime() + plannedOutageMarginMs).toISOString(),
  };
}

/** Excluded in the query as well, so a long outage's 502s cannot fill the listing and hide a real 5xx. */
function outsidePlannedOutagesFilter(plannedOutages: readonly PlannedOutage[]): string {
  return plannedOutages
    .map(widened)
    .map(({ from, to }) => ` AND NOT (timestamp>="${from}" AND timestamp<="${to}")`)
    .join('');
}

/** Cloud Logging's filter for load-balancer answers and server requests with a 5xx status since the run started. */
export function serverErrorResponseFilter(
  since: string,
  plannedOutages: readonly PlannedOutage[],
): string {
  const status = String(serverErrorStatus);
  return [
    `timestamp>="${since}"`,
    `((resource.type="http_load_balancer" AND httpRequest.status>=${status}${outsidePlannedOutagesFilter(plannedOutages)})`,
    `OR (jsonPayload.runtime.instance:* AND jsonPayload.event="http.request" AND jsonPayload.status>=${status}))`,
  ].join(' AND ');
}

const loadBalancerStatusSchema = z.object({ httpRequest: z.object({ status: z.number() }) });
const requestStatusSchema = z.object({ event: z.literal('http.request'), status: z.number() });

/** The HTTP status a load-balancer entry or a server request record reports, if it reports one. */
function responseStatusOfEntry(entry: LogEntry): number | undefined {
  if (entry.resource.type === 'http_load_balancer')
    return loadBalancerStatusSchema.safeParse(entry).data?.httpRequest.status;
  return requestStatusSchema.safeParse(entry.jsonPayload).data?.status;
}

function isInPlannedOutage(entry: LogEntry, plannedOutages: readonly PlannedOutage[]): boolean {
  if (entry.resource.type !== 'http_load_balancer' || !entry.timestamp) return false;
  const loggedAtMs = Date.parse(entry.timestamp);
  return plannedOutages
    .map(widened)
    .some(({ from, to }) => loggedAtMs >= Date.parse(from) && loggedAtMs <= Date.parse(to));
}

export function serverErrorResponses(
  entries: readonly LogEntry[],
  plannedOutages: readonly PlannedOutage[],
): LogEntry[] {
  return entries.filter(
    entry =>
      (responseStatusOfEntry(entry) ?? 0) >= serverErrorStatus &&
      !isInPlannedOutage(entry, plannedOutages),
  );
}
