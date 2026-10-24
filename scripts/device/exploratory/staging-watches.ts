import { parseCloudLogEntries } from '../run-log-records';
import {
  emptyLedgerSnapshot,
  transactionViolations,
  vanishedTransactions,
  type LedgerSnapshot,
} from './ledger-invariants';
import { readApiLedgerSnapshot, type LedgerView } from './ledger-api-snapshot';
import { serverOracleHits, stagingWatchFilter, unparsedErrorHit } from './log-oracles';
import {
  cloudLogReader,
  errorDetail,
  serializedPoll,
  startCloudLogWatch,
  watchFailedHit,
  type CloudLogReader,
  type CloudLogWatch,
  type HitSink,
  type PollOutcome,
  type SessionWatch,
} from './session-watches';

/** Staging's Cloud Logging for the session window: the server's 5xx, error-level records and log.rejected. */
export function startStagingLogWatch(options: {
  project: string;
  sinceMs: number;
  logPath: string;
  sink: HitSink;
  readEntries?: CloudLogReader;
  settleMs?: number;
}): CloudLogWatch {
  return startCloudLogWatch({
    ...options,
    source: 'server',
    readEntries: options.readEntries ?? cloudLogReader(options.project),
    filterSince: stagingWatchFilter,
    hitsOf: entries =>
      entries.flatMap(entry => {
        const parsed = serverOracleHits(parseCloudLogEntries([entry]));
        const unparsed = parsed.length === 0 ? unparsedErrorHit(entry) : undefined;
        return unparsed === undefined ? parsed : [unparsed];
      }),
  });
}

/** When the API stopped answering one of the session's accounts: the agent signed it out elsewhere or deleted it. */
export type EndedView = { userId: string; atMs: number };

// The account limit is 300 requests a minute; each read costs one request per account and two per ledger.
const apiLedgerPollMs = 30000;

/**
 * The ledgers the session's accounts reach, read through the API every half minute; each broken invariant is
 * reported once, when first seen. A view the API refuses ends there and is listed, since the agent may delete
 * an account or end its other sessions by changing the password.
 */
export function startApiLedgerWatch({
  views,
  sink,
}: {
  views: ReadonlyArray<LedgerView>;
  sink: HitSink;
}): SessionWatch & {
  poll: () => Promise<PollOutcome>;
  endedViews: () => ReadonlyArray<EndedView>;
} {
  const state: {
    views: ReadonlyArray<LedgerView>;
    ended: EndedView[];
    reportedViolations: Set<string>;
    previous: LedgerSnapshot;
    polling: Promise<unknown>;
  } = {
    views,
    ended: [],
    reportedViolations: new Set(),
    previous: emptyLedgerSnapshot,
    polling: Promise.resolve(),
  };

  async function readOnce(): Promise<void> {
    const timeMs = Date.now();
    const { snapshot, endedViews } = await readApiLedgerSnapshot(state.views);
    state.views = state.views.filter(view => !endedViews.includes(view.userId));
    state.ended.push(...endedViews.map(userId => ({ userId, atMs: timeMs })));
    const violations = [
      ...transactionViolations(snapshot),
      ...vanishedTransactions(state.previous, snapshot),
    ];
    state.previous = snapshot;
    const fresh = violations.filter(violation => !state.reportedViolations.has(violation.key));
    for (const violation of fresh) state.reportedViolations.add(violation.key);
    await sink(
      fresh.map(violation => ({
        source: 'ledger',
        kind: violation.kind,
        timeMs,
        detail: violation.detail,
      })),
    );
  }

  const poll = serializedPoll(state, readOnce, error =>
    sink([watchFailedHit('ledger', errorDetail(error))]),
  );
  const timer = setInterval(() => void poll(), apiLedgerPollMs);

  return {
    poll,
    endedViews: () => state.ended.slice(),
    stop: async () => {
      clearInterval(timer);
      await poll();
    },
  };
}
