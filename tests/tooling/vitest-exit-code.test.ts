import { execFile } from 'node:child_process';
import { expect, it } from 'vitest';

// CI gates on the Vitest exit code alone: a failing run that exits 0 lets every failing test merge.

const failingRunConfig = 'tests/tooling/fixtures/vitest-exit-code/failing-run.config.ts';
const childRunTimeoutMs = 120_000;
const testTimeoutMs = childRunTimeoutMs + 10_000;

type ChildRun = { exitCode: number | null; output: string };

function runFailingFixture(testDatabase: 'sqlite' | 'postgres'): Promise<ChildRun> {
  const environment = {
    ...process.env,
    SPEELY_TEST_DATABASE: testDatabase === 'postgres' ? 'postgres' : '',
  };
  return new Promise(resolve => {
    const child = execFile(
      process.execPath,
      ['node_modules/vitest/vitest.mjs', 'run', '--config', failingRunConfig],
      { env: environment, timeout: childRunTimeoutMs },
      (_error, stdout, stderr) => resolve({ exitCode: child.exitCode, output: stdout + stderr }),
    );
  });
}

it.each(['sqlite', 'postgres'] as const)(
  'exits non-zero when a test fails under the repository config (%s)',
  async testDatabase => {
    const run = await runFailingFixture(testDatabase);
    expect(run.exitCode, run.output).toBe(1);
  },
  testTimeoutMs,
);
