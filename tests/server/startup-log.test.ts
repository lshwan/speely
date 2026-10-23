import { expect, it, onTestFinished } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

const serverEntryPoint = resolve('server/index.ts');

const tsxLoader = import.meta.resolve('tsx');

const startupTimeoutMs = 30_000;

/** A fresh working directory for one test, removed when it finishes. */
async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'speely-startup-log-test-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

type ServerMode = 'development' | 'production';

/** Starts the entry point in a fresh working directory, stops it with SIGTERM once listening, and returns every JSON line it wrote. */
async function runStartAndStop(
  directory: string,
  mode: ServerMode,
): Promise<Record<string, unknown>[]> {
  const server = spawn(process.execPath, ['--import', tsxLoader, serverEntryPoint], {
    cwd: directory,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: mode,
      PORT: '0',
      SPEELY_DB: join(directory, 'speely.sqlite'),
      SPEELY_PRIVACY_LOG_DIRECTORY: join(directory, 'privacy-log'),
      SPEELY_LOG_LEVEL: 'debug',
      SPEELY_LOG_FORMAT: 'json',
      SPEELY_CATEGORIZATION_LOG: 'off',
    },
  });
  onTestFinished(() => void server.kill('SIGKILL'));
  let stdout = '';
  let stderr = '';

  server.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
    if (stdout.includes('"server.listening"')) server.kill('SIGTERM');
  });
  server.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const code = await new Promise<number | null>(settle => server.on('close', settle));
  expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
  return stdout
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line));
}

it.each<{ mode: ServerMode; modelRoot: 'missing' | 'present' }>([
  { mode: 'development', modelRoot: 'missing' },
  { mode: 'development', modelRoot: 'present' },
  { mode: 'production', modelRoot: 'missing' },
  { mode: 'production', modelRoot: 'present' },
])(
  'starts and stops in $mode with the model root $modelRoot without a rejected log record',
  async ({ mode, modelRoot }) => {
    const directory = await temporaryDirectory();
    if (modelRoot === 'present') await mkdir(join(directory, '.models'));

    const lines = await runStartAndStop(directory, mode);

    const events = lines.map(line => line.event);
    expect(events).toEqual(
      expect.arrayContaining(['server.started', 'server.listening', 'server.stopping']),
    );
    expect(events).not.toContain('log.rejected');
  },
  startupTimeoutMs,
);
