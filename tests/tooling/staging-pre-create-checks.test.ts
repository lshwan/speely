import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The staging run's checks of what its phone steps need from this Mac, before anything is created or billed:
// a JDK Gradle accepts and a test phone holding no Speely app built for another server. Up, down, the
// checks after them and both tools are stand-ins; the tools answer as the test says.

const repositoryDirectory = resolve(__dirname, '../..');
const stagingScripts = resolve(repositoryDirectory, 'infra/scripts/staging');
const stagingScript = readFileSync(
  resolve(repositoryDirectory, 'infra/scripts/staging.sh'),
  'utf8',
);

/** staging.sh's own step lists, so these tests follow the order and the steps that build the Android app. */
function stagingStepLists(): string {
  const lines = stagingScript
    .split('\n')
    .filter(line => /^(check_steps|phone_build_steps)=\(/.test(line));
  expect(lines).toHaveLength(2);
  return lines.join('\n');
}

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type ToolAnswers = { jdk: 'accepted' | 'refused'; phone: 'admitted' | 'refused' };

type ShellOutcome = { status: number | null; output: string; runLog: string };

/** npx as a stand-in for both pre-create tools, recording each call. */
function npxStandIn(answers: ToolAnswers): string {
  return [
    'npx() {',
    '  echo "NPX $*" >&2',
    '  case "$*" in',
    answers.jdk === 'accepted'
      ? '    *android-build-jdk-check*) echo /jdk/studio ;;'
      : '    *android-build-jdk-check*) echo "No JDK the Android build accepts" >&2; return 1 ;;',
    answers.phone === 'admitted'
      ? '    *staging-test-phone-check*) [ "$SPEELY_ACCEPTANCE_BASE_URL" = https://staging.speely.app ] || { echo "WRONG ORIGIN [$SPEELY_ACCEPTANCE_BASE_URL]" >&2; return 1; } ;;'
      : '    *staging-test-phone-check*) echo "The installed Speely app is built for http://127.0.0.1:4183" >&2; return 1 ;;',
    '  esac',
    '}',
  ].join('\n');
}

function stagingShell(
  body: string,
  options: { phoneCases?: 'required' | 'skipped' } = {},
): ShellOutcome {
  const root = mkdtempSync(join(tmpdir(), 'speely-staging-pre-create-'));
  temporaryRoots.push(root);
  const runLog = join(root, 'run.log');
  const script = [
    'set -euo pipefail',
    'exec 2>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/upgrade.sh"`,
    `source "${stagingScripts}/run.sh"`,
    `staging_directory="${root}"`,
    `run_log="${runLog}"`,
    `run_directory="${root}/run"`,
    `phone_cases=${options.phoneCases ?? 'required'}`,
    'SPEELY_PHYSICAL_SERIAL=R5TEST',
    stagingStepLists(),
    body,
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  let runLogText = '';
  try {
    runLogText = readFileSync(runLog, 'utf8');
  } catch {
    // The run refused before it started its log.
  }
  return { status: outcome.status, output: outcome.stdout + outcome.stderr, runLog: runLogText };
}

function stagingRun(answers: ToolAnswers, phoneCases?: 'required' | 'skipped'): ShellOutcome {
  return stagingShell(
    [
      'check_up_inputs() { :; }',
      'check_same_commit_gate() { :; }',
      'require_candidate_checkout() { :; }',
      'prepare_blind_session() { :; }',
      'report_blind_session_triage() { :; }',
      'up_and_check() { echo "UP CALLED"; }',
      'step_down() { echo "DOWN CALLED"; }',
      npxStandIn(answers),
      'run_acceptance candidate',
    ].join('\n'),
    { phoneCases },
  );
}

describe('staging.sh run: the phone checks before anything is created', () => {
  it('refuses a phone holding an app built for another server, creating nothing', () => {
    const { status, output } = stagingRun({ jdk: 'accepted', phone: 'refused' });
    expect(output).toContain('The installed Speely app is built for http://127.0.0.1:4183');
    expect(output).toMatch(
      /staging: pre-create: the test phone check refused R5TEST \(see above\)\. Nothing was created\.\n/,
    );
    expect(output).not.toContain('UP CALLED');
    expect(output).not.toContain('DOWN CALLED');
    expect(status).toBe(1);
  });

  it('refuses when no JDK fits the Android build, creating nothing', () => {
    const { status, output } = stagingRun({ jdk: 'refused', phone: 'admitted' });
    expect(output).toContain('No JDK the Android build accepts');
    expect(output).toMatch(
      /staging: pre-create: the Android build JDK check refused \(see above\)\. Nothing was created\.\n/,
    );
    expect(output).not.toContain('staging-test-phone-check');
    expect(output).not.toContain('UP CALLED');
    expect(status).toBe(1);
  });

  it('names every pre-create check that passed in the run log, then comes up', () => {
    const { status, output, runLog } = stagingRun({ jdk: 'accepted', phone: 'admitted' });
    expect(output).toContain('pre-create: the Android build JDK passed (/jdk/studio)');
    expect(output).toContain(
      'pre-create: the test phone R5TEST passed (no Speely app built for another server)',
    );
    expect(output).toContain('NPX tsx scripts/build/staging-test-phone-check.ts');
    expect(runLog).toContain(
      "pre-create checks passed: the candidate inputs, the same-commit gate, the candidate checkout, the blind session's prerequisites, the Android build JDK, the test phone's app",
    );
    expect(runLog).toContain('UP CALLED');
    expect(output).not.toContain('unbound variable');
    expect(status).toBe(0);
  });

  it('skips both checks under --without-phone, asking neither tool', () => {
    const { output, runLog } = stagingRun({ jdk: 'refused', phone: 'refused' }, 'skipped');
    expect(output).not.toContain('NPX');
    expect(output).toContain(
      'pre-create: the test phone and Android build checks skipped by --without-phone',
    );
    expect(runLog).toContain('(the phone checks skipped by --without-phone)');
    expect(runLog).toContain('UP CALLED');
  });
});

/** The real `staging.sh check`, every tool a check step would call a stand-in that refuses loudly. */
function realStagingCheck(checkArguments: ReadonlyArray<string>): ShellOutcome {
  const root = mkdtempSync(join(tmpdir(), 'speely-staging-check-'));
  temporaryRoots.push(root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'npx'),
    '#!/bin/bash\necho "NPX $*"\ncase "$*" in *android-build-jdk-check*) echo "No JDK the Android build accepts" >&2; exit 1 ;; esac\n',
    { mode: 0o755 },
  );
  writeFileSync(join(bin, 'gcloud'), '#!/bin/bash\necho "GCLOUD CALLED"; exit 1\n', {
    mode: 0o755,
  });
  const outcome = spawnSync(
    '/bin/bash',
    [join(repositoryDirectory, 'infra/scripts/staging.sh'), 'check', ...checkArguments],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        SPEELY_PHYSICAL_SERIAL: 'R5TEST',
      },
    },
  );
  return { status: outcome.status, output: outcome.stdout + outcome.stderr, runLog: '' };
}

describe('staging.sh check: the phone checks before any step', () => {
  it('refuses a foreign app before the first step, saying no step ran', () => {
    const { status, output } = stagingShell(
      [
        npxStandIn({ jdk: 'accepted', phone: 'refused' }),
        'check_phone_build_inputs "No step ran." previous',
        'echo "STEPS RAN"',
      ].join('\n'),
    );
    expect(output).toMatch(/check refused R5TEST \(see above\)\. No step ran\.\n/);
    expect(output).not.toContain('STEPS RAN');
    expect(status).toBe(1);
  });

  it.each(['previous', 'switch', 'acceptance', 'phone'])(
    'runs both checks from %s, whose range still builds the Android app',
    fromStep => {
      const { status, output } = stagingShell(
        [
          npxStandIn({ jdk: 'refused', phone: 'admitted' }),
          `check_phone_build_inputs "No step ran." ${fromStep}`,
        ].join('\n'),
      );
      expect(output).toContain('pre-create: the Android build JDK check refused');
      expect(status).toBe(1);
    },
  );

  it.each(['ios', 'operations', 'logs', 'blind'])(
    'skips both checks from %s, past every step that builds the Android app, saying why',
    fromStep => {
      const { status, output } = stagingShell(
        [
          npxStandIn({ jdk: 'refused', phone: 'refused' }),
          `check_phone_build_inputs "No step ran." ${fromStep}`,
        ].join('\n'),
      );
      expect(output).not.toContain('NPX');
      expect(output).toContain(
        `pre-create: the test phone and Android build checks skipped: no step from ${fromStep} on builds the Android app (previous phone)`,
      );
      expect(status).toBe(0);
    },
  );

  it('runs the real staging.sh check through the refusal before preparing any step', () => {
    const { status, output } = realStagingCheck([]);
    expect(output).toContain('pre-create: the Android build JDK check refused');
    expect(output).toContain('No step ran.');
    expect(output).not.toContain('GCLOUD CALLED');
    expect(output).not.toContain('== staging step');
    expect(status).toBe(1);
  });

  it('lets the real staging.sh check --from ios past the checks it does not need', () => {
    const { output } = realStagingCheck(['--from', 'ios']);
    expect(output).not.toContain('android-build-jdk-check');
    expect(output).toContain('no step from ios on builds the Android app');
    expect(output).toContain('staging: gcloud is not logged in');
  });

  it('refuses an unknown --from step before any check or step', () => {
    const { status, output } = realStagingCheck(['--from', 'iso']);
    expect(output).toContain('unknown step iso');
    expect(output).not.toContain('NPX');
    expect(output).not.toContain('GCLOUD CALLED');
    expect(status).toBe(1);
  });
});

describe("staging: the previous release's Android build", () => {
  it('runs on the JDK the check chose, whatever JAVA_HOME the shell had', () => {
    const root = mkdtempSync(join(tmpdir(), 'speely-previous-jdk-'));
    temporaryRoots.push(root);
    mkdirSync(join(root, 'tree/scripts/build'), { recursive: true });
    writeFileSync(join(root, 'tree/scripts/build/acceptance-android.ts'), '');
    const { status, output } = stagingShell(
      [
        'export JAVA_HOME=/jdk/shell-17',
        `previous_release_tree() { echo "${root}/tree"; }`,
        'staging_domain=staging.speely.app',
        npxStandIn({ jdk: 'accepted', phone: 'admitted' }),
        'npm() { echo "GRADLE JAVA_HOME=$JAVA_HOME"; }',
        'build_previous_release_android_in_tree',
      ].join('\n'),
    );
    expect(output).toContain('GRADLE JAVA_HOME=/jdk/studio');
    expect(status).toBe(0);
  });

  it('refuses to build when no JDK fits', () => {
    const { status, output } = stagingShell(
      [
        'previous_release_tree() { echo /nonexistent; }',
        npxStandIn({ jdk: 'refused', phone: 'admitted' }),
        'npm() { echo "GRADLE CALLED"; }',
        'build_previous_release_android_in_tree',
      ].join('\n'),
    );
    expect(output).toContain("the previous release's Android build has no JDK Gradle accepts");
    expect(output).not.toContain('GRADLE CALLED');
    expect(status).toBe(1);
  });
});
