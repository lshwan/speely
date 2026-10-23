import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';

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

/** A Cloud Logging query in one project; `bucket` reads a log bucket's own view instead of _Default. */
export type LogQuery = {
  readonly project: string;
  readonly filter: string;
  readonly limit: number;
  readonly bucket?: { readonly name: string; readonly location: string };
};

export async function readLogEntries(query: LogQuery): Promise<LogEntry[]> {
  const bucketArguments = query.bucket
    ? [`--bucket=${query.bucket.name}`, `--location=${query.bucket.location}`, '--view=_AllLogs']
    : [];
  const { stdout } = await execFileAsync(
    'gcloud',
    [
      'logging',
      'read',
      query.filter,
      `--project=${query.project}`,
      `--limit=${String(query.limit)}`,
      '--format=json',
      ...bucketArguments,
    ],
    { timeout: readTimeoutMs, maxBuffer: listingByteLimit },
  );
  return z.array(logEntrySchema).parse(JSON.parse(stdout));
}
