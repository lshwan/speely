import { execFileSync, spawn, spawnSync } from 'node:child_process';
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

type RunSetup = {
  readonly checks?: string;
  readonly trace?: string;
  readonly phoneCases?: 'required' | 'skipped';
};

const tracePasses = 'trace_acceptance_cases() { echo "trace: ran ($1)"; }';

function startRun(
  upSeconds: number,
  {
    checks = 'run_check_steps() { echo "checks: ran"; }',
    trace = tracePasses,
    phoneCases = 'required',
  }: RunSetup = {},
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
    `source "${stagingScripts}/upgrade.sh"`,
    `staging_directory="${root}"`,
    `run_log="${runLog}"`,
    `run_directory="${root}/run"`,
    'ios_stall_retries_file="$run_directory/ios-stall-retries"',
    'previous_android_skipped_file="$run_directory/previous-android-skipped"',
    'previous_ios_skipped_file="$run_directory/previous-ios-skipped"',
    'previous_release_commit_file="$run_directory/previous-release-commit"',
    'phone_one_shape_file="$run_directory/phone-one-shape"',
    `phone_cases=${phoneCases}`,
    'check_up_inputs() { :; }',
    'check_same_commit_gate() { :; }',
    'require_candidate_checkout() { :; }',
    'prepare_blind_session() { :; }',
    'check_phone_build_inputs() { :; }',
    'report_blind_session_triage() { :; }',
    `step_up() { echo "up: start"; /usr/bin/perl "${fakeTerraformPath}" ${String(upSeconds)}; echo "up: done"; }`,
    checks,
    trace,
    // As the real down does after a clean destroy.
    `step_down() { echo "down: start"; /usr/bin/perl "${fakeTerraformPath}" 2; rm -rf "$run_directory"; echo "down: done"; }`,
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
    'repeats how many iOS cases retried a stall in the pass line',
    async () => {
      const summary = '1 of 18 iOS cases retried a stall (at most 2 allowed): [I05] synthetic';
      const run = startRun(1, {
        checks: `run_check_steps() { mkdir -p "$run_directory"; echo "${summary}" > "$ios_stall_retries_file"; }`,
      });

      expect(await run.exited).toBe(0);
      expect(run.log()).toContain(
        `the acceptance run passed (${summary}), and staging was torn down`,
      );
    },
    runTimeoutMs,
  );

  it(
    'passes, ending on a line that says the phone cases ran in one shape when the phone could not fold',
    async () => {
      const run = startRun(1, {
        checks: 'run_check_steps() { mkdir -p "$run_directory"; : >"$phone_one_shape_file"; }',
      });

      expect(await run.exited).toBe(0);
      expect(run.log()).toContain(
        'staging was torn down\nstaging: the phone cases ran in one shape (the test phone cannot fold): folded/unfolded layouts not covered\n',
      );
    },
    runTimeoutMs,
  );

  it(
    "passes but says it was not a full upgrade rehearsal when the previous release's Android app was skipped",
    async () => {
      const run = startRun(1, {
        checks:
          'run_check_steps() { mkdir -p "$run_directory"; echo 0ldc0mm1t > "$previous_android_skipped_file"; echo 0ldc0mm1t > "$previous_release_commit_file"; }',
      });

      expect(await run.exited).toBe(0);
      const log = run.log();
      expect(log).toContain('down: done');
      expect(log).toContain(
        "but NOT as a full upgrade rehearsal: the previous release's Android app was skipped (0ldc0mm1t predates the rehearsal's case list)",
      );
      expect(log).not.toContain('), and staging was torn down');
    },
    runTimeoutMs,
  );

  it(
    "passes but says it was not a full upgrade rehearsal when the previous release's iOS app was skipped",
    async () => {
      const run = startRun(1, {
        checks:
          'run_check_steps() { mkdir -p "$run_directory"; echo 0ldc0mm1t > "$previous_ios_skipped_file"; echo 0ldc0mm1t > "$previous_release_commit_file"; }',
      });

      expect(await run.exited).toBe(0);
      const log = run.log();
      expect(log).toContain('down: done');
      expect(log).toContain(
        "but NOT as a full upgrade rehearsal: the previous release's iOS app was skipped (0ldc0mm1t predates the rehearsal's case list), so the old app meeting the candidate went untested",
      );
      expect(log).not.toContain('), and staging was torn down');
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

  it(
    'traces the acceptance cases after a failed check step, before down',
    async () => {
      const run = startRun(1, {
        checks: 'run_check_steps() { echo "checks: acceptance failed"; return 1; }',
      });

      expect(await run.exited).toBe(1);
      const log = run.log();
      expect(log).toContain('trace: ran (optional)');
      expect(log.indexOf('checks: acceptance failed')).toBeLessThan(log.indexOf('trace: ran'));
      expect(log.indexOf('trace: ran')).toBeLessThan(log.indexOf('down: start'));
      expect(log).toContain('the acceptance run failed');
    },
    runTimeoutMs,
  );

  it(
    'fails a run whose checks passed when a case flow has a gap, and still tears down',
    async () => {
      const run = startRun(1, {
        trace: 'trace_acceptance_cases() { echo "trace: DEFECT"; return 1; }',
      });

      expect(await run.exited).toBe(1);
      const log = run.log();
      expect(log).toContain('down: done');
      expect(log).toContain('the acceptance run failed');
    },
    runTimeoutMs,
  );
});

describe('the check steps', () => {
  function runCheckSteps(setup: string): { status: number | null; output: string } {
    const root = mkdtempSync(join(tmpdir(), 'speely-staging-checks-'));
    temporaryRoots.push(root);
    const script = [
      'set -euo pipefail',
      'exec 2>&1',
      `source "${stagingScripts}/common.sh"`,
      `source "${stagingScripts}/run.sh"`,
      `source "${stagingScripts}/upgrade.sh"`,
      `run_directory="${root}"`,
      'previous_android_skipped_file="$run_directory/previous-android-skipped"',
      'previous_ios_skipped_file="$run_directory/previous-ios-skipped"',
      'previous_release_commit_file="$run_directory/previous-release-commit"',
      'phone_one_shape_file="$run_directory/phone-one-shape"',
      'check_steps=(previous upgraded)',
      'phone_cases=required',
      'step_previous() { echo "previous: ran"; }',
      'step_upgraded() { echo "upgraded: ran"; }',
      'echo 0ldc0mm1t >"$previous_release_commit_file"',
      setup,
      'run_check_steps',
    ].join('\n');
    const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
    return { status: outcome.status, output: outcome.stdout };
  }

  it("passes but says it was not a full upgrade rehearsal when the previous release's Android app was skipped", () => {
    const { status, output } = runCheckSteps('echo 0ldc0mm1t >"$previous_android_skipped_file"');
    expect(output).toContain(
      "every staging check passed, but the previous release's Android app was skipped (0ldc0mm1t predates the rehearsal's case list): NOT a full upgrade rehearsal",
    );
    expect(status).toBe(0);
  });

  it('names each previous app the rehearsal skipped', () => {
    const iosOnly = runCheckSteps('echo 0ldc0mm1t >"$previous_ios_skipped_file"');
    expect(iosOnly.output).toContain(
      "every staging check passed, but the previous release's iOS app was skipped (0ldc0mm1t predates the rehearsal's case list): NOT a full upgrade rehearsal",
    );
    expect(iosOnly.status).toBe(0);

    const both = runCheckSteps(
      'echo 0ldc0mm1t >"$previous_android_skipped_file"; echo 0ldc0mm1t >"$previous_ios_skipped_file"',
    );
    expect(both.output).toContain(
      "every staging check passed, but the previous release's Android and iOS apps were skipped (0ldc0mm1t predates the rehearsal's case list): NOT a full upgrade rehearsal",
    );
    expect(both.status).toBe(0);
  });

  it('says the phone cases covered one shape after the checks passed on a phone that could not fold', () => {
    const { status, output } = runCheckSteps(': >"$phone_one_shape_file"');
    expect(output).toContain(
      'every staging check passed\nthe phone cases ran in one shape (the test phone cannot fold): folded/unfolded layouts not covered\n',
    );
    expect(status).toBe(0);
  });

  it('reads as a full pass when no previous app was skipped, or the record names another previous release', () => {
    for (const setup of [
      ':',
      'echo 5ta1e >"$previous_android_skipped_file"',
      'echo 5ta1e >"$previous_ios_skipped_file"',
    ]) {
      const { status, output } = runCheckSteps(setup);
      expect(output).toContain('every staging check passed\n');
      expect(output).not.toContain('NOT a full upgrade rehearsal');
      expect(output).not.toContain('one shape');
      expect(status).toBe(0);
    }
  });
});

describe('checks, then the trace', () => {
  function checkAndTrace(checkStatus: number, traceStatus: number) {
    const script = [
      'set -euo pipefail',
      `source "${stagingScripts}/common.sh"`,
      `source "${stagingScripts}/run.sh"`,
      `run_check_steps() { echo "checks: $*"; set -e; return ${String(checkStatus)}; }`,
      'is_check_step() { [ "$1" = logs ]; }',
      `trace_acceptance_cases() { echo "trace: $1"; return ${String(traceStatus)}; }`,
      'check_and_trace logs',
      'echo "after: $?"',
    ].join('\n');
    const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
    return { status: outcome.status, output: outcome.stdout };
  }

  it("keeps the first failure's status, traces whatever failed, and requires results only after passing checks", () => {
    expect(checkAndTrace(3, 1)).toEqual({
      status: 3,
      output: 'checks: logs\n== staging: tracing the acceptance cases\ntrace: optional\n',
    });
    expect(checkAndTrace(0, 1)).toEqual({
      status: 1,
      output: 'checks: logs\n== staging: tracing the acceptance cases\ntrace: required\n',
    });
    expect(checkAndTrace(0, 0)).toEqual({
      status: 0,
      output: 'checks: logs\n== staging: tracing the acceptance cases\ntrace: required\nafter: 0\n',
    });
  });

  it('refuses before up when the blind session could not start, so nothing billable is created', () => {
    const root = mkdtempSync(join(tmpdir(), 'speely-staging-phases-'));
    temporaryRoots.push(root);
    const script = [
      'set -euo pipefail',
      `source "${stagingScripts}/common.sh"`,
      `source "${stagingScripts}/run.sh"`,
      `repository_directory="${root}"`,
      `source "${stagingScripts}/blind.sh"`,
      `staging_directory="${root}"`,
      `run_log="${join(root, 'run.log')}"`,
      'phone_cases=required',
      'check_up_inputs() { :; }',
      'check_same_commit_gate() { :; }',
      'require_candidate_checkout() { :; }',
      'require_test_phone() { :; }',
      // The prerequisite check: no agent login.
      'run_tsx() { echo "no login" >&2; return 1; }',
      'step_up() { echo "up: ran"; }',
      'step_down() { echo "down: ran"; }',
      'run_acceptance candidate',
    ].join('\n');
    const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
    expect(outcome.status).not.toBe(0);
    expect(outcome.stdout).not.toContain('up: ran');
    expect(outcome.stderr).toContain('Nothing was created.');
  });

  it('stops on an unknown step before the checks or the trace', () => {
    const script = [
      'set -euo pipefail',
      `source "${stagingScripts}/common.sh"`,
      `source "${stagingScripts}/run.sh"`,
      'usage=usage',
      'is_check_step() { [ "$1" = logs ]; }',
      'run_check_steps() { echo "checks: ran"; }',
      'trace_acceptance_cases() { echo "trace: ran"; }',
      'check_and_trace lgos',
    ].join('\n');
    const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
    expect(outcome.status).not.toBe(0);
    expect(outcome.stdout).toBe('');
    expect(outcome.stderr).toContain('unknown step lgos');
  });
});
