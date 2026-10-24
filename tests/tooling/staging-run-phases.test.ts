import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

// Drives run_acceptance from infra/scripts/staging/run.sh under /bin/bash, with up, the checks and
// down stubbed. A stand-in for terraform stops cleanly on its first TERM or INT and abandons its
// work on a second, as terraform does.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');

const runTimeoutMs = 30000;

const logPollIntervalMs = 100;

// Perl, like Go, installs its own handlers even for a signal it inherited as ignored.
const fakeTerraform = [
  '$| = 1;',
  'my ($signals, $stopping) = (0, 0);',
  '$SIG{TERM} = $SIG{INT} = sub {',
  '  $signals++;',
  '  print "terraform: signal $signals\\n";',
  '  if ($signals > 1) { print "terraform: abandoned\\n"; exit 2; }',
  '  $stopping = 1;',
  '};',
  'my $end = time + $ARGV[0];',
  'select(undef, undef, undef, 0.1) while time < $end && !$stopping;',
  'if ($stopping) { sleep 1; print "terraform: clean stop\\n"; exit 1; }',
].join('\n');

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type StagingRun = {
  readonly processId: number;
  readonly log: () => string;
  readonly exited: Promise<number | null>;
};

type RunSetup = { readonly checks?: string; readonly phoneCases?: 'required' | 'skipped' };

function startRun(
  upSeconds: number,
  { checks = 'run_check_steps() { echo "checks: ran"; }', phoneCases = 'required' }: RunSetup = {},
): StagingRun {
  const root = mkdtempSync(join(tmpdir(), 'speely-staging-phases-'));
  temporaryRoots.push(root);
  const fakeTerraformPath = join(root, 'fake-terraform.pl');
  writeFileSync(fakeTerraformPath, fakeTerraform);
  const runLog = join(root, 'run.log');
  const script = [
    'set -euo pipefail',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/run.sh"`,
    `staging_directory="${root}"`,
    `run_log="${runLog}"`,
    `phone_cases=${phoneCases}`,
    'check_up_inputs() { :; }',
    'check_same_commit_gate() { :; }',
    `step_up() { echo "up: start"; /usr/bin/perl "${fakeTerraformPath}" ${String(upSeconds)}; echo "up: done"; }`,
    checks,
    `step_down() { echo "down: start"; /usr/bin/perl "${fakeTerraformPath}" 2; echo "down: done"; }`,
    'run_acceptance candidate',
  ].join('\n');
  const child = spawn('/bin/bash', ['-c', script], { detached: true, stdio: 'ignore' });
  const exited = new Promise<number | null>(resolveExit => {
    child.on('exit', code => resolveExit(code));
  });
  if (child.pid === undefined) throw new Error('bash did not start');
  return {
    processId: child.pid,
    log: () => {
      try {
        return readFileSync(runLog, 'utf8');
      } catch {
        // The run has not created its log yet.
        return '';
      }
    },
    exited,
  };
}

async function waitForLog(run: StagingRun, text: string): Promise<void> {
  const deadline = Date.now() + runTimeoutMs;
  while (!run.log().includes(text)) {
    if (Date.now() > deadline) throw new Error(`the run never logged "${text}":\n${run.log()}`);
    await delay(logPollIntervalMs);
  }
}

/** The run and every process under it, whatever process group each one is in. */
function processTree(processId: number): number[] {
  let children: number[] = [];
  try {
    children = execFileSync('pgrep', ['-P', String(processId)], { encoding: 'utf8' })
      .split('\n')
      .filter(line => line.trim() !== '')
      .map(Number);
  } catch {
    // pgrep exits 1 when the process has no children.
  }
  return [processId, ...children.flatMap(processTree)];
}

describe('staging run phases', () => {
  it(
    'stops up cleanly on a TERM to the run, then tears down to the end',
    async () => {
      const run = startRun(20);
      await waitForLog(run, 'up: start');
      process.kill(run.processId, 'SIGTERM');

      expect(await run.exited).toBe(1);
      const log = run.log();
      expect(log).toContain('terraform: clean stop');
      expect(log).not.toContain('up: done');
      expect(log).toContain('down: done');
      expect(log).toContain('staging was torn down');
    },
    runTimeoutMs,
  );

  it(
    'forwards only the first of two Ctrl-Cs, and down still finishes',
    async () => {
      const run = startRun(20);
      await waitForLog(run, 'up: start');
      process.kill(-run.processId, 'SIGINT');
      await waitForLog(run, 'terraform: signal 1');
      process.kill(-run.processId, 'SIGINT');

      expect(await run.exited).toBe(1);
      const log = run.log();
      expect(log).toContain('already stopping the running step');
      expect(log).not.toContain('terraform: signal 2');
      expect(log).toContain('down: done');
    },
    runTimeoutMs,
  );

  it(
    'ignores a TERM and a Ctrl-C during down',
    async () => {
      const run = startRun(1);
      await waitForLog(run, 'down: start');
      process.kill(run.processId, 'SIGTERM');
      process.kill(-run.processId, 'SIGINT');

      expect(await run.exited).toBe(0);
      expect(run.log()).toContain('down: done');
    },
    runTimeoutMs,
  );

  it(
    'keeps going through a hangup sent to every process of the run',
    async () => {
      const run = startRun(2);
      await waitForLog(run, 'up: start');
      for (const processId of processTree(run.processId)) process.kill(processId, 'SIGHUP');

      expect(await run.exited).toBe(0);
      const log = run.log();
      expect(log).toContain('up: done');
      expect(log).toContain('down: done');
    },
    runTimeoutMs,
  );

  it(
    'tears down and ends as NOT an acceptance pass when the checks skipped the phone cases',
    async () => {
      const run = startRun(1, { phoneCases: 'skipped' });

      expect(await run.exited).toBe(1);
      const log = run.log();
      expect(log).toContain('down: done');
      expect(log).toContain('this run is NOT an acceptance pass');
      expect(log).not.toContain('the acceptance run passed');
    },
    runTimeoutMs,
  );

  it(
    'reports a step that failed with status 3 as a failed run, whether or not the phone cases were skipped',
    async () => {
      for (const phoneCases of ['required', 'skipped'] as const) {
        const run = startRun(1, {
          checks: 'run_check_steps() { echo "checks: edge failed"; return 3; }',
          phoneCases,
        });

        expect(await run.exited).toBe(1);
        const log = run.log();
        expect(log).toContain('the acceptance run failed');
        expect(log).not.toContain('NOT an acceptance pass');
      }
    },
    runTimeoutMs,
  );
});
