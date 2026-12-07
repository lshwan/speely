import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';

// CI gates on the Vitest exit code alone: a failing run that exits 0 lets every failing test merge.

const fixtureDirectory = 'tests/tooling/fixtures/vitest-exit-code';
const childRunTimeoutMs = 120_000;
const testTimeoutMs = childRunTimeoutMs + 10_000;
const clusterStopWaitMs = 5_000;
const clusterStopPollMs = 100;

type ChildRun = { exitCode: number | null; output: string };

function runFixture(options: {
  configFile: string;
  testDatabase: 'sqlite' | 'postgres';
  temporaryDirectory?: string;
}): Promise<ChildRun> {
  const environment = {
    ...process.env,
    SPEELY_TEST_DATABASE: options.testDatabase === 'postgres' ? 'postgres' : '',
    ...(options.temporaryDirectory ? { TMPDIR: options.temporaryDirectory } : {}),
  };
  return new Promise(resolve => {
    const child = execFile(
      process.execPath,
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        '--config',
        `${fixtureDirectory}/${options.configFile}`,
      ],
      { env: environment, timeout: childRunTimeoutMs },
      (_error, stdout, stderr) => resolve({ exitCode: child.exitCode, output: stdout + stderr }),
    );
  });
}

function acceptsConnections(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function isStoppedWithinWait(port: number): Promise<boolean> {
  const deadline = Date.now() + clusterStopWaitMs;
  while (Date.now() < deadline) {
    if (!(await acceptsConnections(port))) return true;
    await delay(clusterStopPollMs);
  }
  return false;
}

it.each(['sqlite', 'postgres'] as const)(
  'exits non-zero when a test fails under the repository config (%s)',
  async testDatabase => {
    const run = await runFixture({ configFile: 'failing-run.config.ts', testDatabase });
    expect(run.exitCode, run.output).toBe(1);
  },
  testTimeoutMs,
);

it(
  'stops the Postgres cluster when Vitest exits without running the teardown',
  async () => {
    // The skipped teardown leaves the cluster's data directory behind, so it goes in a directory of its own.
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'speely-exit-code-'));
    try {
      const run = await runFixture({
        configFile: 'setup-fails.config.ts',
        testDatabase: 'postgres',
        temporaryDirectory,
      });
      const port = Number(/cluster-port=(\d+)/.exec(run.output)?.[1]);
      expect(port, run.output).toBeGreaterThan(0);
      expect(await isStoppedWithinWait(port), `cluster on port ${port} still running`).toBe(true);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  },
  testTimeoutMs,
);
