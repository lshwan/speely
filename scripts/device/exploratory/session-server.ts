import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';
import { androidAppOrigin, defaultAppApiPort } from '../../../tests/device/helpers/device-settings';
import { syntheticJevKey } from '../synthetic-jev';

/** The session server's host port; the device suite and e2e use 8791-8795 and the iOS suite 8796. */
export const sessionServerPort = 8797;

const serverStartTimeoutMs = 60000;

const serverStopTimeoutMs = 10000;

const readyMessageSchema = z.object({ type: z.literal('ready'), address: z.string() });

export type SessionServer = { databasePath: string; logPath: string; stop: () => Promise<void> };

/** Refuses a port something already answers on: adb reverse would hand the phone to that server. */
export async function assertPortFree(port: number): Promise<void> {
  if (port === defaultAppApiPort)
    throw new Error(`Port ${port} is the live beta's; the session server never takes it`);
  const answered = await new Promise<boolean>(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
  if (answered) throw new Error(`Another server listens on port ${port}; stop it before a session`);
}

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

function waitUntilReady(server: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The session server did not start in time')),
      serverStartTimeoutMs,
    );
    const settle = () => {
      clearTimeout(timer);
      server.off('message', handleMessage);
      server.off('exit', handleExit);
    };
    const handleMessage = (message: unknown) => {
      if (!readyMessageSchema.safeParse(message).success) return;
      settle();
      resolve();
    };
    const handleExit = (code: number | null) => {
      settle();
      reject(new Error(`The session server exited with ${code} before it was ready`));
    };
    server.on('message', handleMessage);
    server.once('exit', handleExit);
  });
}

export type SessionServerOptions = {
  repoRoot: string;
  port: number;
  /** Holds the temporary ledger and privacy log; kept after the session for triage. */
  dataDirectory: string;
  logPath: string;
  /** The server ended on its own during the session, with its exit code or signal. */
  onUnexpectedExit: (description: string) => void;
};

/** A fresh ledger on a test port, Jev answered on this machine by the synthetic Jev, every record at debug. */
export async function startSessionServer(options: SessionServerOptions): Promise<SessionServer> {
  const { repoRoot, port, dataDirectory, logPath } = options;
  await assertPortFree(port);
  const databasePath = join(dataDirectory, 'ledger.sqlite');
  const log = createWriteStream(logPath);
  await once(log, 'open');
  // A minimal environment: a provider key, mail key or production setting in the caller's shell never reaches it.
  const server = spawn(
    process.execPath,
    ['--import', 'tsx', '--import', './scripts/device/synthetic-jev-preload.ts', 'server/index.ts'],
    {
      cwd: repoRoot,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'development',
        PORT: String(port),
        SPEELY_DB: databasePath,
        SPEELY_PRIVACY_LOG_DIRECTORY: join(dataDirectory, 'privacy-log'),
        SPEELY_ORIGINS: androidAppOrigin,
        SPEELY_LOG_LEVEL: 'debug',
        SPEELY_LOG_FORMAT: 'json',
        TYPESAFE_API_KEY: syntheticJevKey,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  server.stdout?.pipe(log, { end: false });
  server.stderr?.pipe(log, { end: false });
  // Output can still arrive after 'exit'; only 'close' means both pipes are drained.
  const closed = once(server, 'close').then(() => log.end());
  try {
    await waitUntilReady(server);
  } catch (error) {
    await stopProcess(server);
    await closed;
    throw error;
  }
  const state = { stopping: false };
  server.once('exit', (code, signal) => {
    if (!state.stopping)
      options.onUnexpectedExit(signal === null ? `exit code ${code}` : `signal ${signal}`);
  });
  return {
    databasePath,
    logPath,
    stop: async () => {
      state.stopping = true;
      await stopProcess(server);
      await closed;
    },
  };
}
