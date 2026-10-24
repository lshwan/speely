import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Runs the blind step of infra/scripts/staging/blind.sh under /bin/bash with npx, tsx, adb and the Keychain
// stubbed as shell functions, so nothing reaches staging, Resend, the agent or a phone.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');

const syntheticKey = 're_synthetic_staging_key';

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type ShellOutcome = { readonly status: number | null; readonly output: string };

function runBlindStep(setup: string, body = 'step_blind'): ShellOutcome & { root: string } {
  const root = mkdtempSync(join(tmpdir(), 'speely-blind-step-'));
  temporaryRoots.push(root);
  mkdirSync(join(root, 'reports'));
  mkdirSync(join(root, 'android'));
  writeFileSync(join(root, 'android/app.apk'), 'the candidate build');
  const script = [
    'set -euo pipefail',
    'exec 2>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/upgrade.sh"`,
    `source "${stagingScripts}/steps.sh"`,
    `repository_directory="${root}"`,
    `source "${stagingScripts}/blind.sh"`,
    'security() { return 44; }',
    // The helpers that read the repository through tsx: the APK path, the package and the session tools.
    'run_tsx() { case "$*" in *acceptanceApkPath*) echo android/app.apk ;; *speelyPackage*) echo app.speely.diary ;; *) echo "CALL tsx $*" ;; esac; }',
    `installed_app_sha256() { shasum -a 256 "${root}/android/app.apk" | cut -d' ' -f1; }`,
    // printenv sees only the environment npx was given, never a shell variable.
    'npx() { echo "CALL npx $*"; echo "KEY $(printenv SPEELY_ACCEPTANCE_RESEND_API_KEY || echo none)"; }',
    'SPEELY_PHYSICAL_SERIAL=R5KL805YSDK',
    'require_recorded_candidate_checkout() { echo "CHECKOUT $1"; }',
    setup,
    body,
    'echo "AFTER $(printenv SPEELY_ACCEPTANCE_RESEND_API_KEY || echo none)"',
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr, root };
}

describe('staging blind step', () => {
  it('drives the candidate build against staging with the Resend key in its environment only', () => {
    const { status, output } = runBlindStep(`staging_resend_key=${syntheticKey}`);
    expect(output).toContain(
      'CALL npx tsx scripts/device/exploratory/run-session.ts --target staging --model claude-opus-5-5\n',
    );
    expect(output).toContain(`KEY ${syntheticKey}`);
    expect(output).toContain('AFTER none');
    expect(status).toBe(0);
  });

  it("passes the operator's model and budgets through", () => {
    const { status, output } = runBlindStep(
      [
        `staging_resend_key=${syntheticKey}`,
        'SPEELY_BLIND_MODEL=claude-sonnet-5-5',
        'SPEELY_BLIND_BUDGET_MINUTES=10',
        'SPEELY_BLIND_MAX_BUDGET_USD=5',
      ].join('\n'),
    );
    expect(output).toContain(
      '--target staging --model claude-sonnet-5-5 --budget-minutes 10 --max-budget-usd 5\n',
    );
    expect(status).toBe(0);
  });

  it('refuses a phone that no longer holds the build the phone step installed', () => {
    const { status, output } = runBlindStep(
      [`staging_resend_key=${syntheticKey}`, 'installed_app_sha256() { echo 0000; }'].join('\n'),
    );
    expect(output).toContain("the test phone does not hold the candidate's staging build");
    expect(output).not.toContain('CALL npx');
    expect(status).toBe(1);
  });

  it("refuses a checkout that is not the candidate's before the session starts", () => {
    const passing = runBlindStep(`staging_resend_key=${syntheticKey}`);
    expect(passing.output).toContain('CHECKOUT No session ran.\n');
    const refused = runBlindStep(
      [
        `staging_resend_key=${syntheticKey}`,
        'require_recorded_candidate_checkout() { fail "not the candidate\'s checkout. $1"; }',
      ].join('\n'),
    );
    expect(refused.output).toContain("not the candidate's checkout. No session ran.");
    expect(refused.output).not.toContain('CALL npx');
    expect(refused.status).toBe(1);
  });

  it('skips with --without-phone and says the run is not an acceptance pass', () => {
    const { status, output } = runBlindStep('phone_cases=skipped');
    expect(output).toContain(
      'blind: skipped by --without-phone; this run is NOT an acceptance pass',
    );
    expect(output).not.toContain('CALL npx');
    expect(status).toBe(0);
  });

  it("checks the prerequisites before anything is created and forgets an earlier run's session", () => {
    const passing = runBlindStep(
      'echo "{}" > "$blind_session_pointer"',
      'prepare_blind_session; [ ! -e "$blind_session_pointer" ] && echo "POINTER GONE"',
    );
    expect(passing.output).toContain('CALL tsx scripts/device/exploratory/check-prerequisites.ts');
    expect(passing.output).toContain('POINTER GONE');
    expect(passing.status).toBe(0);

    const refused = runBlindStep(
      'run_tsx() { echo "no login"; return 1; }',
      'prepare_blind_session',
    );
    expect(refused.output).toContain(
      'the blind session that ends the run could not start (see above). Nothing was created.',
    );
    expect(refused.status).toBe(1);
  });

  it('reports the triage only for a session this run recorded', () => {
    const none = runBlindStep('', 'report_blind_session_triage');
    expect(none.output).not.toContain('check-triage');
    const blocked = runBlindStep(
      'echo "{}" > "$blind_session_pointer"; run_tsx() { echo "untriaged: x"; return 1; }',
      'report_blind_session_triage',
    );
    expect(blocked.output).toContain(
      'staging: the release is NOT promotable until every blind-session finding is triaged',
    );
    expect(blocked.status).toBe(0);
  });

  it('ends the checks, after logs and before the trace', () => {
    const outcome = spawnSync(
      '/bin/bash',
      ['-c', `grep -E '^check_steps=' "${stagingScripts}/../staging.sh"`],
      { encoding: 'utf8' },
    );
    expect(outcome.stdout.trim()).toMatch(/ logs blind\)$/);
  });
});
