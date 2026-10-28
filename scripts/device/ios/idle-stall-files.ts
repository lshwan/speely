import { readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import {
  launchIdleRecordsSchema,
  readIdleStallStarts,
  totalIdleStalls,
  type IdleStallTotals,
  type LaunchIdleRecord,
} from './idle-stall-starts';

/** Each attempt's launches read from its xcodebuild log, next to it, for the run summary's tallies. */
const idleStallsFileName = 'idle-stalls.json';

export async function writeIdleStallStarts(caseDirectory: string, logText: string): Promise<void> {
  await writeFile(
    join(caseDirectory, idleStallsFileName),
    JSON.stringify(readIdleStallStarts(logText), null, 2) + '\n',
  );
}

type AttemptIdleStalls =
  | { type: 'read'; attempt: string; launches: LaunchIdleRecord[] }
  | { type: 'unreadable'; attempt: string; reason: string };

async function readIdleStallFile(directory: string): Promise<AttemptIdleStalls[]> {
  const attempt = basename(directory);
  try {
    const text = await readFile(join(directory, idleStallsFileName), 'utf8');
    return [{ type: 'read', attempt, launches: launchIdleRecordsSchema.parse(JSON.parse(text)) }];
  } catch (error) {
    // An attempt whose xcodebuild never wrote a log has no records.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    return [
      {
        type: 'unreadable',
        attempt,
        reason: error instanceof Error ? error.message : String(error),
      },
    ];
  }
}

export type IdleStallSummary = IdleStallTotals & {
  unreadableAttempts: { attempt: string; reason: string }[];
};

/**
 * Totals every attempt's idle-stall records, stalled attempts included. A record that cannot be read is
 * listed, never thrown: this runs while the run summary is written, which must survive it.
 */
export async function summarizeIdleStalls(
  runDirectory: string,
  results: readonly { name: string; stalledAttempts: readonly { evidenceDirectory: string }[] }[],
): Promise<IdleStallSummary> {
  const directories = results.flatMap(result => [
    ...result.stalledAttempts.map(stalled => stalled.evidenceDirectory),
    resolve(runDirectory, result.name),
  ]);
  const attempts = (await Promise.all(directories.map(readIdleStallFile))).flat();
  return {
    ...totalIdleStalls(attempts.flatMap(attempt => (attempt.type === 'read' ? [attempt] : []))),
    unreadableAttempts: attempts.flatMap(attempt =>
      attempt.type === 'unreadable' ? [{ attempt: attempt.attempt, reason: attempt.reason }] : [],
    ),
  };
}
