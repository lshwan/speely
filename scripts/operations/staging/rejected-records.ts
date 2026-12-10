import { z } from 'zod';
import { isReleaseOf } from './acceptance-flows';
import type { LogEntry } from './cloud-logging';

const releasedSchema = z.looseObject({ runtime: z.looseObject({ release: z.string() }) });

/** A run's log.rejected records: the candidate's and any other source's, and the previous release's apart. */
export type RejectedRecords = {
  readonly failing: readonly LogEntry[];
  readonly previousRelease: readonly LogEntry[];
};

export function releaseOfEntry(entry: LogEntry): string | undefined {
  return releasedSchema.safeParse(entry.jsonPayload).data?.runtime.release;
}

/**
 * Sets apart the records the previous release's server wrote: they show what that release logs, not what the
 * candidate does. Every other record, one with no release among them, still fails the check.
 */
export function splitRejectedRecords(
  entries: readonly LogEntry[],
  previousReleaseCommit: string | undefined,
): RejectedRecords {
  if (previousReleaseCommit === undefined) return { failing: entries, previousRelease: [] };
  const isPrevious = (entry: LogEntry) => isReleaseOf(releaseOfEntry(entry), previousReleaseCommit);
  return {
    failing: entries.filter(entry => !isPrevious(entry)),
    previousRelease: entries.filter(isPrevious),
  };
}
