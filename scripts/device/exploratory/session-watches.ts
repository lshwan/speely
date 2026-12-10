import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { assertCaptureIdle, speelyPackage } from '../android/physical-device';
import {
  classifyGcloudFailure,
  retryTransientAnswers,
  transientReadBoundMs,
} from '../../operations/staging/google-api-retry';
import { parseCloudLogEntries, parseServerLogLines } from '../run-log-records';
import type { SessionAdb } from './android-phone-setup';
import {
  ledgerViolations,
  vanishedTransactions,
  emptyLedgerSnapshot,
  type LedgerSnapshot,
} from './ledger-invariants';
import { readLedgerSnapshot } from './ledger-snapshot';
import {
  logcatOracleHits,
  productionOracleHits,
  productionWatchFilter,
  serverOracleHits,
  type OracleHit,
  type OracleSource,
} from './log-oracles';
import type { RecordingChunk } from './session-report';

const execFileAsync = promisify(execFile);

/** A background watch the session starts during setup and stops in teardown. */
export type SessionWatch = { stop: () => Promise<void> };

const processStopGraceMs = 5000;

/** How a watched child ended: its exit code or signal, or why it never started. */
type ChildEnd = { exitCode: number | null; signal: NodeJS.Signals | null; spawnError?: string };

/** A child process with its end listened for from the spawn on: a spawn failure or an early exit is never missed. */
type WatchedChild = { child: ChildProcess; closed: Promise<ChildEnd> };

function spawnWatched(
  command: string,
  args: ReadonlyArray<string>,
  options: { stderrPath?: string } = {},
): WatchedChild {
  const stderrFile =
    options.stderrPath === undefined ? undefined : createWriteStream(options.stderrPath);
  const stderrClosed = stderrFile === undefined ? Promise.resolve() : once(stderrFile, 'close');
  const child = spawn(command, args, {
    stdio: ['ignore', 'pipe', stderrFile === undefined ? 'ignore' : 'pipe'],
  });
  if (stderrFile !== undefined) child.stderr?.pipe(stderrFile);
  const ended = new Promise<ChildEnd>(resolve => {
    child.once('error', error => {
      // A spawn failure destroys the pipe without ending it.
      if (stderrFile !== undefined && !stderrFile.writableEnded) stderrFile.end();
      resolve({ exitCode: null, signal: null, spawnError: error.message });
    });
    child.once('close', (exitCode, signal) => resolve({ exitCode, signal }));
  });
  const closed = Promise.all([ended, stderrClosed]).then(([end]) => end);
  return { child, closed };
}

function describeEnd(end: ChildEnd): string {
  if (end.spawnError !== undefined) return `did not start: ${end.spawnError}`;
  return end.signal === null ? `exit code ${end.exitCode}` : `signal ${end.signal}`;
}

/** A watch that stopped seeing: not a clean window, so it fails the session. */
export function watchFailedHit(source: OracleSource, detail: string): OracleHit {
  return { source, kind: 'watch-failed', timeMs: Date.now(), detail };
}

export function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown';
}

async function stopChild({ child, closed }: WatchedChild): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGINT');
  const timer = setTimeout(() => child.kill('SIGKILL'), processStopGraceMs);
  try {
    await closed;
  } finally {
    clearTimeout(timer);
  }
}

/** Where oracle hits go as they are found, so a crash of the harness still leaves them on disk. */
export type HitSink = (hits: ReadonlyArray<OracleHit>) => Promise<void>;

export function hitFileSink(path: string, collected: OracleHit[]): HitSink {
  return async hits => {
    if (hits.length === 0) return;
    collected.push(...hits);
    await appendFile(path, hits.map(hit => `${JSON.stringify(hit)}\n`).join(''));
  };
}

// screenrecord stops itself at 180 s; a fresh chunk starts just before that.
const recordingChunkSeconds = 170;

const shortestChunkMs = 2000;

/** Screen recordings in chunks under the screenrecord limit, streamed to the host so nothing is left on the phone. */
export function startScreenRecording({
  adb,
  directory,
  displayArguments,
}: {
  adb: SessionAdb;
  directory: string;
  displayArguments: ReadonlyArray<string>;
}): SessionWatch & { chunks: () => ReadonlyArray<RecordingChunk> } {
  const chunks: RecordingChunk[] = [];
  const state: { stopped: boolean; current?: WatchedChild } = { stopped: false };

  async function recordChunk(index: number): Promise<RecordingChunk> {
    const name = `recording-${String(index).padStart(3, '0')}.h264`;
    const output = createWriteStream(join(directory, name));
    const written = once(output, 'close');
    const startMs = Date.now();
    const recorder = spawnWatched(adb.adbPath, [
      '-s',
      adb.serial,
      'exec-out',
      'screenrecord',
      '--output-format=h264',
      '--time-limit',
      String(recordingChunkSeconds),
      ...displayArguments,
      '-',
    ]);
    state.current = recorder;
    recorder.child.stdout?.pipe(output);
    await recorder.closed;
    // A recorder that never started has no pipe to end the file.
    if (!output.writableEnded) output.end();
    await written;
    const chunk = { path: `recordings/${name}`, startMs, endMs: Date.now() };
    chunks.push(chunk);
    return chunk;
  }

  const loop = (async () => {
    for (let index = 1; !state.stopped; index += 1) {
      const chunk = await recordChunk(index);
      // A recorder that ends at once (no screenrecord, a locked display) would spin; the gap shows in the chunk times.
      if (chunk.endMs - chunk.startMs < shortestChunkMs) return;
    }
  })();

  return {
    chunks: () => chunks.slice(),
    stop: async () => {
      state.stopped = true;
      if (state.current) await stopChild(state.current);
      // The phone's screenrecord outlives a killed adb client until its time limit; end it there too.
      // pkill exits 1 when none is left, the usual case once the recorder ended on its own.
      await adb.run('shell', 'pkill', '-INT', 'screenrecord').catch(() => undefined);
      await loop;
    },
  };
}

/** Where the logcat watch writes Speely's lines and what logcat itself reported. */
export type LogcatFiles = {
  events: string;
  crash: string;
  eventsStderr: string;
  crashStderr: string;
};

/** Speely's crashes and ANRs from logcat, read on the phone filtered to Speely: other apps' lines never reach the host. */
export function startLogcatWatch(options: {
  adb: SessionAdb;
  speelyUid: number;
  sinceMs: number;
  files: LogcatFiles;
  sink: HitSink;
}): SessionWatch {
  const { adb, speelyUid, sinceMs, files, sink } = options;
  const since = (sinceMs / 1000).toFixed(3);
  const events = spawnWatched(
    adb.adbPath,
    [
      '-s',
      adb.serial,
      'logcat',
      '-v',
      'epoch',
      '-b',
      'events',
      '-T',
      since,
      '-e',
      speelyPackage.replaceAll('.', '\\.'),
    ],
    { stderrPath: files.eventsStderr },
  );
  const crashes = spawnWatched(
    adb.adbPath,
    ['-s', adb.serial, 'logcat', '-v', 'epoch', '-b', 'crash', '-T', since, `--uid=${speelyUid}`],
    { stderrPath: files.crashStderr },
  );
  const eventsFile = createWriteStream(files.events);
  const crashFile = createWriteStream(files.crash);
  // Ctrl-C reaches the adb children too, so these files may close long before teardown asks.
  const filesClosed = Promise.all([once(eventsFile, 'close'), once(crashFile, 'close')]);
  crashes.child.stdout?.pipe(crashFile);
  const state: { pending: string; writes: Promise<void>; stopping: boolean } = {
    pending: '',
    writes: Promise.resolve(),
    stopping: false,
  };
  // A logcat refused by the phone or ended early would otherwise read as a session with no crashes.
  const earlyEnds = Promise.all(
    [
      { name: 'events', child: events },
      { name: 'crash', child: crashes },
    ].map(async ({ name, child }) => {
      const end = await child.closed;
      if (state.stopping) return;
      // The hit is collected before its file write; a failed write must not end the harness before teardown.
      await sink([watchFailedHit('logcat', `the ${name} logcat ended: ${describeEnd(end)}`)]).catch(
        () => undefined,
      );
    }),
  );
  events.child.stdout?.setEncoding('utf8');
  events.child.stdout?.on('data', (chunk: string) => {
    eventsFile.write(chunk);
    const lines = (state.pending + chunk).split('\n');
    state.pending = lines.pop() ?? '';
    // Each write stands alone: one that fails is a gap, and later crashes are still recorded.
    state.writes = state.writes
      .then(() => sink(logcatOracleHits(lines.join('\n'), speelyPackage)))
      .catch(async (error: unknown) =>
        sink([watchFailedHit('logcat', errorDetail(error))]).catch(() => undefined),
      );
  });
  return {
    stop: async () => {
      state.stopping = true;
      await Promise.all([stopChild(events), stopChild(crashes)]);
      await earlyEnds;
      await state.writes;
      try {
        await sink(logcatOracleHits(state.pending, speelyPackage));
      } finally {
        eventsFile.end();
        if (!crashFile.writableEnded) crashFile.end();
        await filesClosed;
      }
    },
  };
}

const cloudPollMs = 30000;

const cloudEntryLimit = 5000;

const cloudBufferBytes = 256 * 1024 * 1024;

// Load-balancer entries can land in Cloud Logging this long after the request: each read reaches back this far,
// and a watch keeps reading this long after the phone is closed.
const cloudIngestionLagMs = 5 * 60 * 1000;

// Named on every read: a staging run exports CLOUDSDK_CORE_PROJECT=speely-staging, which would turn the production watch onto staging.
const productionProject = 'speely';

/** Reads Cloud Logging entries matching a filter, oldest first. */
export type CloudLogReader = (filter: string) => Promise<unknown[]>;

/** Reads one project's Cloud Logging, whatever project gcloud's own configuration names. */
export function cloudLogReader(project: string): CloudLogReader {
  return async filter => {
    const readOnce = () =>
      classifyGcloudFailure('Cloud Logging', () =>
        execFileAsync(
          'gcloud',
          [
            'logging',
            'read',
            filter,
            `--project=${project}`,
            '--format=json',
            '--order=asc',
            `--limit=${cloudEntryLimit}`,
          ],
          { maxBuffer: cloudBufferBytes },
        ),
      );
    const { stdout } = await retryTransientAnswers(readOnce, {
      label: `Cloud Logging read in ${project}`,
      deadlineMs: Date.now() + transientReadBoundMs,
    });
    return z.array(z.unknown()).parse(JSON.parse(stdout || '[]'));
  };
}

export type PollOutcome = 'read' | 'failed';

/**
 * One poll at a time, each independent of the last: a failed read is reported and the next one still runs.
 * The returned promise never rejects; a report that cannot be written leaves its hit collected in memory.
 */
export function serializedPoll(
  state: { polling: Promise<unknown> },
  readOnce: () => Promise<void>,
  reportFailure: (error: unknown) => Promise<void>,
): () => Promise<PollOutcome> {
  return () => {
    const polled = state.polling.then(async (): Promise<PollOutcome> => {
      try {
        await readOnce();
        return 'read';
      } catch (error) {
        await reportFailure(error).catch(() => undefined);
        return 'failed';
      }
    });
    state.polling = polled;
    return polled;
  };
}

const cloudEntryTimestampSchema = z.object({ timestamp: z.string() }).loose();

/** A Cloud Logging watch: polled through the session, then read for late entries once the phone is closed. */
export type CloudLogWatch = SessionWatch & {
  poll: () => Promise<PollOutcome>;
  settle: () => Promise<void>;
};

/**
 * One project's Cloud Logging for the whole session window, from `sinceMs` on, each read reaching back for
 * late-ingested entries; the hits `hitsOf` finds go to `onHits` first, then to the sink and the log file.
 */
export function startCloudLogWatch(options: {
  source: OracleSource;
  filterSince: (sinceIso: string) => string;
  hitsOf: (entries: ReadonlyArray<unknown>) => OracleHit[];
  readEntries: CloudLogReader;
  sinceMs: number;
  logPath: string;
  sink: HitSink;
  /** Called before any write, so a failed write never costs the stop it asks for. */
  onHits?: (hits: ReadonlyArray<OracleHit>) => void;
  /** How long `settle` keeps reading for late-ingested entries. */
  settleMs?: number;
}): CloudLogWatch {
  const { source, logPath, sink, readEntries, settleMs = cloudIngestionLagMs } = options;
  const state: { sinceIso: string; seen: Set<string>; polling: Promise<unknown> } = {
    sinceIso: new Date(options.sinceMs).toISOString(),
    seen: new Set(),
    polling: Promise.resolve(),
  };

  async function readOnce(): Promise<void> {
    const entries = await readEntries(options.filterSince(state.sinceIso));
    // Windows overlap, so an entry can arrive in several reads; each is kept once.
    const fresh = entries.filter(entry => {
      const key = JSON.stringify(entry);
      if (state.seen.has(key)) return false;
      state.seen.add(key);
      return true;
    });
    const last = cloudEntryTimestampSchema.safeParse(entries.at(-1));
    const lastMs = last.success ? Date.parse(last.data.timestamp) : Number.NaN;
    // A full page would come back whole from behind the overlap on every read, pinning the window.
    const fullPage = entries.length >= cloudEntryLimit;
    if (Number.isFinite(lastMs))
      state.sinceIso = new Date(
        fullPage ? lastMs : Math.max(options.sinceMs, lastMs - cloudIngestionLagMs),
      ).toISOString();
    const hits = [
      ...options.hitsOf(fresh),
      ...(fullPage
        ? [
            watchFailedHit(
              source,
              `a full page of ${cloudEntryLimit} entries: late-ingested ones before it may be missed`,
            ),
          ]
        : []),
    ];
    if (hits.length === 0) return;
    // Before any write: the entry is already marked seen, so a failed write must not cost the stop.
    options.onHits?.(hits);
    // The sink collects before it writes, so the hits survive a failed log write.
    await sink(hits);
    await appendFile(logPath, hits.map(hit => `${JSON.stringify(hit)}\n`).join(''));
  }

  const serialized = serializedPoll(state, readOnce, error =>
    sink([watchFailedHit(source, errorDetail(error))]),
  );
  const inFlight = { count: 0 };
  const poll = async (): Promise<PollOutcome> => {
    inFlight.count += 1;
    try {
      return await serialized();
    } finally {
      inFlight.count -= 1;
    }
  };
  // A read retrying a rate limit outlasts the interval: queueing a tick behind it would pile up reads.
  const timer = setInterval(() => {
    if (inFlight.count === 0) void poll();
  }, cloudPollMs);

  return {
    poll,
    // Once the phone that reached the server is closed: its last requests may still be on their way.
    settle: async () => {
      const settledAtMs = Date.now() + settleMs;
      for (let remainingMs = settleMs; remainingMs > 0; remainingMs = settledAtMs - Date.now()) {
        await pause(Math.min(cloudPollMs, remainingMs));
        await poll();
      }
    },
    stop: async () => {
      clearInterval(timer);
      await poll();
    },
  };
}

/**
 * Production Cloud Logging for the whole session window: any request from the test phone's model calls
 * `onPhoneRequest`, which stops the session. 5xx, error-level and log.rejected records are kept as hits.
 */
export function startProductionWatch(options: {
  phoneModel: string;
  sinceMs: number;
  logPath: string;
  sink: HitSink;
  onPhoneRequest: (hit: OracleHit) => void;
  readEntries?: CloudLogReader;
  /** How long `settle` keeps reading for late-ingested entries. */
  settleMs?: number;
}): CloudLogWatch {
  const { phoneModel, onPhoneRequest } = options;
  return startCloudLogWatch({
    ...options,
    source: 'production',
    readEntries: options.readEntries ?? cloudLogReader(productionProject),
    filterSince: sinceIso => productionWatchFilter({ sinceIso, phoneModel }),
    hitsOf: entries => productionOracleHits(parseCloudLogEntries(entries), phoneModel),
    onHits: hits => {
      const phoneRequest = hits.find(hit => hit.kind === 'phone-request');
      if (phoneRequest) onPhoneRequest(phoneRequest);
    },
  });
}

function pause(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

const serverPollMs = 10000;

/** The run's own server log and ledger, checked every few seconds; each broken invariant is reported once, when first seen. */
export function startServerAndLedgerWatch({
  logPath,
  databasePath,
  sink,
}: {
  logPath: string;
  databasePath: string;
  sink: HitSink;
}): SessionWatch & { poll: () => Promise<PollOutcome> } {
  const state: {
    reportedRecords: number;
    reportedViolations: Set<string>;
    previous: LedgerSnapshot;
    polling: Promise<unknown>;
  } = {
    reportedRecords: 0,
    reportedViolations: new Set(),
    previous: emptyLedgerSnapshot,
    polling: Promise.resolve(),
  };

  async function pollServer(): Promise<OracleHit[]> {
    const records = parseServerLogLines(await readFile(logPath, 'utf8'));
    // Records end in a newline once whole, so the parsed prefix only grows.
    const fresh = records.slice(state.reportedRecords);
    state.reportedRecords = records.length;
    return serverOracleHits(fresh);
  }

  function pollLedger(): OracleHit[] {
    const timeMs = Date.now();
    const current = readLedgerSnapshot(databasePath);
    const violations = [
      ...ledgerViolations(current),
      ...vanishedTransactions(state.previous, current),
    ];
    state.previous = current;
    return violations
      .filter(violation => !state.reportedViolations.has(violation.key))
      .map(violation => {
        state.reportedViolations.add(violation.key);
        return { source: 'ledger', kind: violation.kind, timeMs, detail: violation.detail };
      });
  }

  // Separate steps, so a ledger that cannot be read never costs the server hits already counted.
  const pollServerLog = serializedPoll(
    state,
    async () => sink(await pollServer()),
    error => sink([watchFailedHit('server', errorDetail(error))]),
  );
  const pollLedgerFile = serializedPoll(
    state,
    async () => sink(pollLedger()),
    error => sink([watchFailedHit('ledger', errorDetail(error))]),
  );
  const poll = async (): Promise<PollOutcome> => {
    const outcomes = await Promise.all([pollServerLog(), pollLedgerFile()]);
    return outcomes.includes('failed') ? 'failed' : 'read';
  };
  const timer = setInterval(() => void poll(), serverPollMs);

  return {
    poll,
    stop: async () => {
      clearInterval(timer);
      await poll();
    },
  };
}

const capturePollMs = 5000;

/** Speely's capture setting during the session: switched on, it could read the owner's real card messages, so the session stops. */
export function startCaptureWatch({
  adb,
  sink,
  onCaptureOn,
}: {
  adb: SessionAdb;
  sink: HitSink;
  onCaptureOn: () => void;
}): SessionWatch {
  const state: { polling: Promise<void>; reported: boolean } = {
    polling: Promise.resolve(),
    reported: false,
  };

  async function check(): Promise<void> {
    try {
      await assertCaptureIdle(adb.run);
    } catch (error) {
      if (state.reported) return;
      state.reported = true;
      // The stop comes first: a failed hit write must never leave capture running.
      onCaptureOn();
      await sink([
        {
          source: 'phone',
          kind: 'capture-on',
          timeMs: Date.now(),
          detail: error instanceof Error ? error.message : 'capture state unreadable',
        },
      ]).catch(() => undefined);
    }
  }

  const timer = setInterval(() => {
    state.polling = state.polling.then(check);
  }, capturePollMs);

  return {
    stop: async () => {
      clearInterval(timer);
      await state.polling;
    },
  };
}
