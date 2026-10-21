import { stat } from 'node:fs/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { FastifyBaseLogger } from 'fastify';
import { logEvent } from './server-logger';
import { runAsJob } from './operation-scope';

export const processHealthIntervalMs = 60_000;

const nanosecondsPerMillisecond = 1_000_000;

async function fileBytes(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).size;
  } catch {
    // An in-memory ledger or a checkpointed WAL has no file to measure.
    return undefined;
  }
}

function milliseconds(nanoseconds: number): number {
  return Math.round((nanoseconds / nanosecondsPerMillisecond) * 10) / 10;
}

/** Logs memory, event-loop delay, open resources and ledger file sizes once a minute; returns the stop function. */
export function startProcessHealthReports(options: {
  logger: FastifyBaseLogger;
  databasePath?: string;
  intervalMs?: number;
}): () => void {
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();

  const report = async () => {
    const memory = process.memoryUsage();
    const databaseBytes = options.databasePath ? await fileBytes(options.databasePath) : undefined;
    const walBytes = options.databasePath
      ? await fileBytes(`${options.databasePath}-wal`)
      : undefined;
    logEvent(options.logger, {
      event: 'process.health',
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
      heapTotalBytes: memory.heapTotal,
      externalBytes: memory.external,
      eventLoopDelayP50Ms: milliseconds(delay.percentile(50)),
      eventLoopDelayP99Ms: milliseconds(delay.percentile(99)),
      eventLoopDelayMaxMs: milliseconds(delay.max),
      activeResourceCount: process.getActiveResourcesInfo().length,
      ...(databaseBytes === undefined ? {} : { databaseBytes }),
      ...(walBytes === undefined ? {} : { walBytes }),
    });
    delay.reset();
  };

  const timer = setInterval(
    // report cannot reject: fileBytes turns a missing or unreadable file into undefined.
    () => void runAsJob('process.health', report),
    options.intervalMs ?? processHealthIntervalMs,
  );
  timer.unref();
  return () => {
    clearInterval(timer);
    delay.disable();
  };
}
