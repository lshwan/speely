import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { waitUnlessStopped } from './stoppable-delay';

export type ProcessSample = { residentMegabytes: number; cpuSeconds: number };

export type TemporaryServer = {
  origin: string;
  /** Resident memory and total CPU time of the server process, read with `ps`; undefined once it has exited. */
  sampleProcess: () => Promise<ProcessSample | undefined>;
  stop: () => Promise<void>;
};

const startupTimeoutMs = 30_000;

const healthPollMs = 250;

const healthCheckTimeoutMs = 1_000;

const stopTimeoutMs = 5_000;

const stderrTailCharacters = 4_000;

async function freeLoopbackPort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  if (!address || typeof address === 'string')
    throw new Error('The operating system did not assign a loopback port.');
  return address.port;
}

async function isHealthy(origin: string): Promise<boolean> {
  try {
    const response = await fetch(`${origin}/api/health`, {
      signal: AbortSignal.timeout(healthCheckTimeoutMs),
    });
    return response.ok;
  } catch {
    // Not listening yet.
    return false;
  }
}

const execFileAsync = promisify(execFile);

/** `ps` CPU time: `[[dd-]hh:]mm:ss[.cc]` on Linux and macOS alike. */
export function parseCpuTime(text: string): number | undefined {
  const [days, clock] = text.includes('-') ? text.split('-') : ['0', text];
  const parts = (clock ?? '').split(':').map(Number);
  if (parts.length < 2 || parts.some(part => !Number.isFinite(part))) return undefined;
  return parts.reduce((seconds, part) => seconds * 60 + part, 0) + Number(days) * 86_400;
}

async function readProcessSample(pid: number): Promise<ProcessSample | undefined> {
  try {
    const { stdout } = await execFileAsync('ps', ['-o', 'rss=,time=', '-p', String(pid)]);
    const [residentKilobytes, cpuTime] = stdout.trim().split(/\s+/);
    const cpuSeconds = parseCpuTime(cpuTime ?? '');
    if (residentKilobytes === undefined || cpuSeconds === undefined) return undefined;
    return { residentMegabytes: Math.round(Number(residentKilobytes) / 1024), cpuSeconds };
  } catch {
    // ps exits non-zero once the process is gone.
    return undefined;
  }
}

/**
 * Starts `server/index.ts` as its own process on a free loopback port on `directory/speely.sqlite`
 * (fresh for the load test, a restored copy for the restore drill), Jev and mail unconfigured,
 * trusting the local caller as its proxy. An abort during start-up stops it again.
 * The environment is built from scratch so no key in the caller's shell reaches it.
 */
export async function startTemporaryServer(
  directory: string,
  signal: AbortSignal,
): Promise<TemporaryServer> {
  await mkdir(directory, { recursive: true });
  const port = await freeLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'development',
      PORT: String(port),
      SPEELY_DB: resolve(directory, 'speely.sqlite'),
      SPEELY_PRIVACY_LOG_DIRECTORY: resolve(directory, 'privacy-log'),
      SPEELY_ORIGINS: origin,
      SPEELY_TRUST_PROXY: '127.0.0.1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
    // Its own process group: a Ctrl-C at the terminal must leave it up for the account cleanup.
    detached: true,
  });
  const exited = once(child, 'exit');
  let stderrTail = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-stderrTailCharacters);
  });

  const killOnExit = () => child.kill('SIGKILL');
  process.once('exit', killOnExit);

  const stop = async () => {
    process.off('exit', killOnExit);
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timeout = new AbortController();
    const stopped = await Promise.race([
      exited.then(() => true),
      waitUnlessStopped(stopTimeoutMs, timeout.signal).then(() => false),
    ]);
    timeout.abort();
    if (!stopped) child.kill('SIGKILL');
  };

  const deadline = Date.now() + startupTimeoutMs;

  while (!(await isHealthy(origin))) {
    if (child.exitCode !== null) {
      process.off('exit', killOnExit);
      throw new Error(
        `The temporary server exited with code ${child.exitCode}:\n${stderrTail.trim()}`,
      );
    }

    if (signal.aborted) {
      await stop();
      throw new Error('Interrupted before the temporary server was ready.');
    }

    if (Date.now() > deadline) {
      await stop();
      throw new Error(
        `The temporary server did not answer /api/health within ${startupTimeoutMs} ms.`,
      );
    }

    await delay(healthPollMs);
  }

  const pid = child.pid;

  return {
    origin,
    sampleProcess: async () => (pid === undefined ? undefined : readProcessSample(pid)),
    stop,
  };
}
