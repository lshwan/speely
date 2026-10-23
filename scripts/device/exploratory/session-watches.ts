import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { assertCaptureIdle, speelyPackage } from '../android/physical-device';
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
} from './log-oracles';
import type { RecordingChunk } from './session-report';

const execFileAsync = promisify(execFile);

/** A background watch the session starts during setup and stops in teardown. */
export type SessionWatch = { stop: () => Promise<void> };

const processStopGraceMs = 5000;

/** A child process with its end listened for from the spawn on: a spawn failure or an early exit is never missed. */
type WatchedChild = { child: ChildProcess; closed: Promise<void> };

function spawnWatched(command: string, args: ReadonlyArray<string>): WatchedChild {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  const closed = new Promise<void>(resolve => {
    // A spawn failure (adb gone) ends the watch; the missing output shows in the evidence.
    child.once('error', () => resolve());
    child.once('close', () => resolve());
  });
  return { child, closed };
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
      await adb.run('shell', 'pkill', '-INT', 'screenrecord').catch(() => undefined);
      await loop;
    },
  };
}

/** Speely's crashes and ANRs from logcat, read on the phone filtered to Speely: other apps' lines never reach the host. */
export function startLogcatWatch(options: {
  adb: SessionAdb;
  speelyUid: number;
  sinceMs: number;
  directory: string;
  sink: HitSink;
}): SessionWatch {
  const { adb, speelyUid, sinceMs, directory, sink } = options;
  const since = (sinceMs / 1000).toFixed(3);
  const events = spawnWatched(adb.adbPath, [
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
  ]);
  const crashes = spawnWatched(adb.adbPath, [
    '-s',
    adb.serial,
    'logcat',
    '-v',
    'epoch',
    '-b',
    'crash',
    '-T',
    since,
    `--uid=${speelyUid}`,
  ]);
  const eventsFile = createWriteStream(join(directory, 'logcat-speely-events.txt'));
  const crashFile = createWriteStream(join(directory, 'logcat-speely-crash.txt'));
  // Ctrl-C reaches the adb children too, so these files may close long before teardown asks.
  const filesClosed = Promise.all([once(eventsFile, 'close'), once(crashFile, 'close')]);
  crashes.child.stdout?.pipe(crashFile);
  const state: { pending: string; writes: Promise<void> } = {
    pending: '',
    writes: Promise.resolve(),
  };
  events.child.stdout?.setEncoding('utf8');
  events.child.stdout?.on('data', (chunk: string) => {
    eventsFile.write(chunk);
    const lines = (state.pending + chunk).split('\n');
    state.pending = lines.pop() ?? '';
    state.writes = state.writes.then(() => sink(logcatOracleHits(lines.join('\n'), speelyPackage)));
  });
  return {
    stop: async () => {
      await Promise.all([stopChild(events), stopChild(crashes)]);
      await state.writes;
      await sink(logcatOracleHits(state.pending, speelyPackage));
      eventsFile.end();
      if (!crashFile.writableEnded) crashFile.end();
      await filesClosed;
    },
  };
}

const productionPollMs = 30000;

const productionEntryLimit = 5000;

const productionBufferBytes = 256 * 1024 * 1024;

const cloudEntryTimestampSchema = z.object({ timestamp: z.string() }).loose();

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
}): SessionWatch & { poll: () => Promise<void> } {
  const { phoneModel, logPath, sink, onPhoneRequest } = options;
  const state: { sinceIso: string; seen: Set<string>; polling: Promise<void> } = {
    sinceIso: new Date(options.sinceMs).toISOString(),
    seen: new Set(),
    polling: Promise.resolve(),
  };

  async function readOnce(): Promise<void> {
    const { stdout } = await execFileAsync(
      'gcloud',
      [
        'logging',
        'read',
        productionWatchFilter({ sinceIso: state.sinceIso, phoneModel }),
        '--format=json',
        '--order=asc',
        `--limit=${productionEntryLimit}`,
      ],
      { maxBuffer: productionBufferBytes },
    );
    const entries = z.array(z.unknown()).parse(JSON.parse(stdout || '[]'));
    // The window start moves forward, but entries at the boundary arrive twice; each is kept once.
    const fresh = entries.filter(entry => {
      const key = JSON.stringify(entry);
      if (state.seen.has(key)) return false;
      state.seen.add(key);
      return true;
    });
    const last = cloudEntryTimestampSchema.safeParse(entries.at(-1));
    if (last.success) state.sinceIso = last.data.timestamp;
    if (fresh.length === 0) return;
    const hits = productionOracleHits(parseCloudLogEntries(fresh), phoneModel);
    await appendFile(logPath, hits.map(hit => `${JSON.stringify(hit)}\n`).join(''));
    await sink(hits);
    const phoneRequest = hits.find(hit => hit.kind === 'phone-request');
    if (phoneRequest) onPhoneRequest(phoneRequest);
  }

  function poll(): Promise<void> {
    state.polling = state.polling.then(readOnce);
    return state.polling;
  }

  const timer = setInterval(() => {
    void poll().catch(async (error: unknown) => {
      // A failed read is a gap in the watch, not a clean window: it is recorded as a hit.
      await sink([
        {
          source: 'production',
          kind: 'watch-failed',
          timeMs: Date.now(),
          detail: error instanceof Error ? error.name : 'unknown',
        },
      ]);
    });
  }, productionPollMs);

  return {
    poll,
    stop: async () => {
      clearInterval(timer);
      await state.polling.catch(() => undefined);
      await poll();
    },
  };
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
}): SessionWatch {
  const state: {
    reportedRecords: number;
    reportedViolations: Set<string>;
    previous: LedgerSnapshot;
    polling: Promise<void>;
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

  function poll(): Promise<void> {
    state.polling = state.polling.then(async () =>
      sink([...(await pollServer()), ...pollLedger()]),
    );
    return state.polling;
  }

  const timer = setInterval(() => {
    void poll().catch(async (error: unknown) => {
      await sink([
        {
          source: 'ledger',
          kind: 'watch-failed',
          timeMs: Date.now(),
          detail: error instanceof Error ? error.message : 'unknown',
        },
      ]);
    });
  }, serverPollMs);

  return {
    stop: async () => {
      clearInterval(timer);
      await state.polling.catch(() => undefined);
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
      await sink([
        {
          source: 'phone',
          kind: 'capture-on',
          timeMs: Date.now(),
          detail: error instanceof Error ? error.message : 'capture state unreadable',
        },
      ]);
      onCaptureOn();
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
