import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { expect } from '@playwright/test';
import { open } from 'node:fs/promises';
import { androidAppOrigin, deviceServerLogLevel, deviceWebOrigin } from './device-settings';

const serverStartTimeoutMs = 60000;
const serverStopTimeoutMs = 10000;

export type TestServer = { stop: () => Promise<void> };

/** A short-lived server has no Jev key, server model or mail provider; its records are appended to `logPath`. */
export type TestServerOptions = { port: number; databasePath: string; logPath: string };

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

/** A second API server on its own ledger, for the specs that point the phone or the web device somewhere else for a while. */
export async function startTestServer({
  port,
  databasePath,
  logPath,
}: TestServerOptions): Promise<TestServer> {
  const log = await open(logPath, 'a');
  // tsx directly, not npx: SIGTERM must reach the server process itself.
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    stdio: ['ignore', log.fd, 'ignore'],
    env: {
      ...process.env,
      NODE_ENV: 'development',
      TYPESAFE_API_KEY: '',
      SPEELY_MAIL_PROVIDER: '',
      SPEELY_MAIL_API_KEY: '',
      SPEELY_MAIL_FROM: '',
      SPEELY_PUBLIC_WEB_ORIGIN: '',
      PORT: String(port),
      SPEELY_DB: databasePath,
      SPEELY_ORIGINS: [androidAppOrigin, deviceWebOrigin].join(','),
      SPEELY_LOG_LEVEL: deviceServerLogLevel,
    },
  });
  // The child holds its own copy of the descriptor.
  await log.close();

  try {
    await expect
      .poll(
        async () => {
          if (server.exitCode !== null)
            throw new Error(`the test server on port ${port} exited with ${server.exitCode}`);
          try {
            return (await fetch(`http://127.0.0.1:${port}/api/health`)).ok;
          } catch {
            // Refused until the server listens; the poll's timeout reports a server that never comes up.
            return false;
          }
        },
        { timeout: serverStartTimeoutMs },
      )
      .toBe(true);
  } catch (error) {
    await stopProcess(server);
    throw error;
  }

  return { stop: () => stopProcess(server) };
}
