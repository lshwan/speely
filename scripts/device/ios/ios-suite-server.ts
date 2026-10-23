import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { syntheticJevKey } from '../synthetic-jev';

export const iosAppOrigin = 'capacitor://localhost';

const serverStartTimeoutMs = 60000;

const serverStopTimeoutMs = 10000;

const httpTraceLimit = 10000;

const readyMessageSchema = z.object({ type: z.literal('ready'), address: z.string() });

const httpTraceSchema = z.object({
  type: z.literal('http-trace'),
  stage: z.enum(['request', 'response']),
  id: z.string(),
  method: z.string(),
  route: z.string(),
  status: z.number().optional(),
});

export type HttpTraceEvent = z.infer<typeof httpTraceSchema>;

export type SuiteServer = {
  origin: string;
  databasePath: string;
  logPath: string;
  httpTrace: () => readonly HttpTraceEvent[];
  stop: () => Promise<void>;
};

async function stopProcess(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  server.kill('SIGTERM');
  const timer = setTimeout(() => server.kill('SIGKILL'), serverStopTimeoutMs);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

function readyAddress(server: ChildProcess): Promise<string> {
  return new Promise((resolveAddress, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The suite server did not start in time')),
      serverStartTimeoutMs,
    );
    const settle = () => {
      clearTimeout(timer);
      server.off('message', handleMessage);
      server.off('exit', handleExit);
    };
    const handleMessage = (message: unknown) => {
      const ready = readyMessageSchema.safeParse(message);
      if (!ready.success) return;
      settle();
      resolveAddress(ready.data.address);
    };
    const handleExit = (code: number | null) => {
      settle();
      reject(new Error(`The suite server exited with ${code} before it was ready`));
    };
    server.on('message', handleMessage);
    server.once('exit', handleExit);
  });
}

/**
 * One test's own server: a fresh ledger, Jev answered on this machine by the synthetic Jev, no mail
 * provider, and every record at debug written to the test's log file.
 */
export async function startSuiteServer(directory: string): Promise<SuiteServer> {
  await mkdir(directory, { recursive: true });
  const databasePath = resolve(directory, 'speely.sqlite');
  const logPath = resolve(directory, 'server.log');
  const log = createWriteStream(logPath);
  await once(log, 'open');

  // A minimal environment: a provider key, mail key or production setting in the caller's shell never reaches it.
  const server = spawn(
    process.execPath,
    ['--import', 'tsx', '--import', './scripts/device/synthetic-jev-preload.ts', 'server/index.ts'],
    {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'development',
        PORT: '0',
        SPEELY_DB: databasePath,
        SPEELY_PRIVACY_LOG_DIRECTORY: resolve(directory, 'privacy-log'),
        SPEELY_ORIGINS: iosAppOrigin,
        SPEELY_LOG_LEVEL: 'debug',
        SPEELY_TRACE_HTTP: '1',
        TYPESAFE_API_KEY: syntheticJevKey,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  server.stdout?.pipe(log, { end: false });
  server.stderr?.pipe(log, { end: false });
  // Output can still arrive after 'exit'; only 'close' means both pipes are drained.
  server.once('close', () => log.end());
  log.on('error', error => console.error(`The suite server log failed: ${error.message}`));

  const httpTrace: HttpTraceEvent[] = [];
  server.on('message', message => {
    const event = httpTraceSchema.safeParse(message);
    if (event.success && httpTrace.length < httpTraceLimit) httpTrace.push(event.data);
  });

  try {
    const origin = await readyAddress(server);
    return {
      origin,
      databasePath,
      logPath,
      httpTrace: () => httpTrace,
      stop: () => stopProcess(server),
    };
  } catch (error) {
    await stopProcess(server);
    throw error;
  }
}
