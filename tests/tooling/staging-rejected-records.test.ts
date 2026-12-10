import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../../scripts/operations/staging/cloud-logging';
import { splitRejectedRecords } from '../../scripts/operations/staging/rejected-records';

const previousCommit = `05775efadacb${'0'.repeat(28)}`;

const rejectedBy = (release: string | undefined): LogEntry => ({
  severity: 'INFO',
  logName: 'projects/synthetic-staging/logs/cos_containers',
  resource: { type: 'gce_instance' },
  jsonPayload: {
    event: 'log.rejected',
    rejectedShape: 'string',
    runtime: { instance: 'speely', ...(release === undefined ? {} : { release }) },
  },
});

describe("a staging run's log.rejected records", () => {
  it("sets the previous release's records apart and fails on the candidate's", () => {
    const previous = rejectedBy('05775efadacb');
    const candidate = rejectedBy('b81f161aa2c3');

    expect(splitRejectedRecords([previous, candidate, previous], previousCommit)).toEqual({
      failing: [candidate],
      previousRelease: [previous, previous],
    });
  });

  it('fails on a record that names no release, or one too short to be a commit', () => {
    const unnamed = rejectedBy(undefined);
    const tooShort = rejectedBy('0577');

    expect(splitRejectedRecords([unnamed, tooShort], previousCommit)).toEqual({
      failing: [unnamed, tooShort],
      previousRelease: [],
    });
  });

  it('fails on every record when the run names no previous release', () => {
    const previous = rejectedBy('05775efadacb');

    expect(splitRejectedRecords([previous], undefined)).toEqual({
      failing: [previous],
      previousRelease: [],
    });
  });
});
