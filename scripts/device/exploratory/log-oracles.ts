import { z } from 'zod';
import { responseStatusOf, type RunLogRecord } from '../run-log-records';

export type OracleSource = 'server' | 'production' | 'logcat' | 'ledger' | 'phone';

/** Something a harness-side check saw, timed so it lines up with the action log. */
export type OracleHit = {
  source: OracleSource;
  kind: string;
  timeMs: number;
  detail: string;
};

const errorSeverities: ReadonlySet<string> = new Set(['ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY']);

function stringField(record: RunLogRecord, name: string): string | undefined {
  const field = record.record[name];
  return typeof field === 'string' ? field : undefined;
}

function serverRecordKind(record: RunLogRecord): string | undefined {
  const event = stringField(record, 'event');
  if (event === 'log.rejected') return 'log-rejected';
  if (event === 'server.error' || errorSeverities.has(stringField(record, 'severity') ?? ''))
    return 'server-error';
  if ((responseStatusOf(record) ?? 0) >= 500) return 'server-5xx';
  return undefined;
}

/** What a reader triages first, from a record's own fixed fields: its event, route, status and error class. */
function recordSummary(record: RunLogRecord): string {
  const fields = ['event', 'severity', 'method', 'route', 'status', 'errorClass', 'code', 'traceId']
    .map(name => [name, record.record[name]] as const)
    .filter(([, field]) => typeof field === 'string' || typeof field === 'number')
    .map(([name, field]) => `${name}=${String(field)}`);
  const traceId = record.traceId === undefined ? [] : [`trace=${record.traceId}`];
  return [...fields, ...traceId].join(' ');
}

/** The run's own server: 5xx responses, error-level records and log.rejected. */
export function serverOracleHits(records: ReadonlyArray<RunLogRecord>): OracleHit[] {
  return records.flatMap(record => {
    const kind = serverRecordKind(record);
    return kind === undefined
      ? []
      : [{ source: 'server', kind, timeMs: record.timeMs, detail: recordSummary(record) }];
  });
}

/** Production during the session: a request from the test phone (which stops the session), 5xx, error-level records and log.rejected. */
export function productionOracleHits(
  records: ReadonlyArray<RunLogRecord>,
  phoneModel: string,
): OracleHit[] {
  return records.flatMap((record): OracleHit[] => {
    if (record.source === 'load-balancer' && record.userAgent?.includes(phoneModel) === true)
      return [
        {
          source: 'production',
          kind: 'phone-request',
          timeMs: record.timeMs,
          detail: recordSummary(record),
        },
      ];
    const kind = serverRecordKind(record);
    return kind === undefined
      ? []
      : [{ source: 'production', kind, timeMs: record.timeMs, detail: recordSummary(record) }];
  });
}

const phoneModelPattern = /^[\w-]{2,40}$/;

/** The Cloud Logging query for the watch: phone requests by model, 5xx, errors and log.rejected, never the categorization stream. */
export function productionWatchFilter({
  sinceIso,
  phoneModel,
}: {
  sinceIso: string;
  phoneModel: string;
}): string {
  if (!phoneModelPattern.test(phoneModel)) throw new Error(`Unexpected phone model ${phoneModel}`);
  if (Number.isNaN(Date.parse(sinceIso))) throw new Error(`Unexpected watch start ${sinceIso}`);
  return [
    `timestamp>="${sinceIso}"`,
    'NOT jsonPayload.logStream:*',
    `(httpRequest.userAgent:"${phoneModel}" OR httpRequest.status>=500 OR severity>=ERROR OR jsonPayload.event="log.rejected")`,
  ].join(' AND ');
}

/**
 * The Cloud Logging query for the session's server on staging: 5xx answered by the load balancer or the server,
 * error-level records and log.rejected, never the categorization stream. The phone's own requests are expected there.
 */
export function stagingWatchFilter(sinceIso: string): string {
  if (Number.isNaN(Date.parse(sinceIso))) throw new Error(`Unexpected watch start ${sinceIso}`);
  return [
    `timestamp>="${sinceIso}"`,
    'NOT jsonPayload.logStream:*',
    '(severity>=ERROR OR jsonPayload.event="log.rejected" OR (resource.type="http_load_balancer" AND httpRequest.status>=500) OR (jsonPayload.event="http.request" AND jsonPayload.status>=500))',
  ].join(' AND ');
}

const logcatLinePattern = /^\s*(\d+)\.(\d{3})\s+\d+\s+\d+\s+[VDIWEFA]\s+([\w.-]+)\s*:\s?(.*)$/;

const speelyEventTags: Readonly<Record<string, string>> = Object.freeze({
  am_crash: 'app-crash',
  am_anr: 'app-anr',
});

/** Crashes and ANRs of one package, from `logcat -v epoch -b events` lines; other packages' lines are dropped. */
export function logcatOracleHits(text: string, packageName: string): OracleHit[] {
  return text.split('\n').flatMap((line): OracleHit[] => {
    const match = logcatLinePattern.exec(line);
    if (!match) return [];
    const [, seconds, milliseconds, tag, message] = match;
    const kind = speelyEventTags[tag];
    if (kind === undefined) return [];
    const fields = message.replace(/^\[|\]$/g, '').split(',');
    if (!fields.includes(packageName)) return [];
    return [
      {
        source: 'logcat',
        kind,
        timeMs: Number(seconds) * 1000 + Number(milliseconds),
        detail: message,
      },
    ];
  });
}

/** The app's Linux uid, from `cmd package list packages -U <package>`. */
export function packageUid(listOutput: string, packageName: string): number | undefined {
  for (const line of listOutput.split(/\r?\n/)) {
    const match = /^package:(\S+)\s+uid:(\d+)/.exec(line.trim());
    if (match?.[1] === packageName) return Number(match[2]);
  }
  return undefined;
}

/**
 * Against staging the session is the release gate, so its hits fail it; production's own 5xx and errors come
 * from real users' traffic, not the candidate, and stay results. A phone request reaching production does not.
 */
export function isReleaseBlockingHit(hit: OracleHit): boolean {
  return hit.source !== 'production' || hit.kind === 'phone-request';
}

const errorEntryFieldsSchema = z.looseObject({
  timestamp: z.string().optional(),
  severity: z.string().optional(),
  logName: z.string().optional(),
  resource: z.looseObject({ type: z.string().optional() }).optional(),
});

/**
 * An error-level entry the record parser has no shape for (a text stack on stderr, JSON without an event), as a
 * hit named by its fixed fields only: its payload may hold anything, so none of it is kept.
 */
export function unparsedErrorHit(entry: unknown): OracleHit | undefined {
  const fields = errorEntryFieldsSchema.safeParse(entry);
  if (!fields.success || !errorSeverities.has(fields.data.severity ?? '')) return undefined;
  const { timestamp, severity, logName, resource } = fields.data;
  const timeMs = Date.parse(timestamp ?? '');
  return {
    source: 'server',
    kind: 'server-error',
    timeMs: Number.isNaN(timeMs) ? Date.now() : timeMs,
    detail: [
      `severity=${String(severity)}`,
      `resource=${resource?.type ?? 'unknown'}`,
      `log=${logName?.split('/').at(-1) ?? 'unknown'}`,
      `timestamp=${timestamp ?? 'unknown'}`,
      'payload=unparsed',
    ].join(' '),
  };
}
