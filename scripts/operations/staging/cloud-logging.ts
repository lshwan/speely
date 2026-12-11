import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  classifyGcloudFailure,
  retryTransientAnswers,
  transientReadBoundMs,
} from './google-api-retry';

const execFileAsync = promisify(execFile);

const readTimeoutMs = 120000;

const listingByteLimit = 64 * 1024 * 1024;

const logEntrySchema = z.looseObject({
  logName: z.string().optional(),
  severity: z.string().optional(),
  trace: z.string().optional(),
  timestamp: z.string().optional(),
  resource: z.looseObject({
    type: z.string(),
    labels: z.record(z.string(), z.string()).optional(),
  }),
  jsonPayload: z.record(z.string(), z.unknown()).optional(),
});

export type LogEntry = z.infer<typeof logEntrySchema>;

export type LogBucket = { readonly name: string; readonly location: string };

export const defaultLogBucket: LogBucket = Object.freeze({ name: '_Default', location: 'global' });

/**
 * A Cloud Logging query in one project. With `bucket` it reads only that bucket's _AllLogs view;
 * without, the project scope, which fans out to every bucket a sink routed the project's logs to.
 */
export type LogQuery = {
  readonly project: string;
  readonly filter: string;
  readonly limit: number;
  readonly bucket?: LogBucket;
};

export function logReadArguments(query: LogQuery): string[] {
  const bucketArguments = query.bucket
    ? [`--bucket=${query.bucket.name}`, `--location=${query.bucket.location}`, '--view=_AllLogs']
    : [];
  return [
    'logging',
    'read',
    query.filter,
    `--project=${query.project}`,
    `--limit=${String(query.limit)}`,
    '--format=json',
    ...bucketArguments,
  ];
}

/** Where a query reads, for reports: a bucket's view, or the project scope. */
export function describeLogSource(query: LogQuery): string {
  if (!query.bucket) return 'project scope';
  return `${query.bucket.name} bucket (${query.bucket.location}, _AllLogs view)`;
}

/**
 * Reads a query's entries, retrying Cloud Logging's rate limits and 5xx answers until `retryUntilMs`,
 * by default a bounded time from now.
 */
export async function readLogEntries(
  query: LogQuery,
  retryUntilMs: number = Date.now() + transientReadBoundMs,
): Promise<LogEntry[]> {
  const readOnce = () =>
    classifyGcloudFailure('Cloud Logging', () =>
      execFileAsync('gcloud', logReadArguments(query), {
        timeout: readTimeoutMs,
        maxBuffer: listingByteLimit,
      }),
    );
  const { stdout } = await retryTransientAnswers(readOnce, {
    label: 'Cloud Logging read',
    deadlineMs: retryUntilMs,
  });
  return z.array(logEntrySchema).parse(JSON.parse(stdout));
}
