import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// Runs the acceptance step of infra/scripts/staging/steps.sh under /bin/bash with npm, the Keychain and
// the staging origin stubbed as shell functions, so nothing reaches a cloud project or Resend.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');
const syntheticKey = 're_synthetic_staging_key';
const shapeToolCall = 'tsx scripts/device/android/set-phone-shape.ts';

/**
 * The phone's shape tool as a shell function: it says whether the phone folds and fails only the named call.
 * Its calls go to stderr, so the step's capture of the fold-support answer holds the answer alone.
 */
function shapeToolStub({
  foldSupport = 'foldable',
  failingCall,
}: { foldSupport?: string; failingCall?: string } = {}): string {
  return [
    'npx() {',
    '  echo "CALL npx $*" >&2',
    `  if [ "$*" = "${shapeToolCall} fold-support" ]; then echo "${foldSupport}"; fi`,
    failingCall === undefined ? '  :' : `  [ "$*" != "${shapeToolCall} ${failingCall}" ]`,
    '}',
  ].join('\n');
}

type ShellOutcome = { readonly status: number | null; readonly output: string };

function runAcceptanceStep(setup: string, step = 'step_acceptance'): ShellOutcome {
  const script = [
    'set -euo pipefail',
    'exec 2>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/up.sh"`,
    `source "${stagingScripts}/steps.sh"`,
    'repository_directory="$PWD"',
    'staging_origin() { echo https://staging.speely.app; }',
    'security() { return 44; }',
    // The candidate-checkout check has its own tests in staging-same-commit-gate.test.ts.
    'require_recorded_candidate_checkout() { :; }',
    // printenv sees only the environment npm was given, never a shell variable.
    'npm() { echo "CALL npm $*"; echo "URL $(printenv SPEELY_ACCEPTANCE_BASE_URL)"; echo "KEY $(printenv SPEELY_ACCEPTANCE_RESEND_API_KEY || echo none)"; echo "LABEL $(printenv SPEELY_ACCEPTANCE_RUN_LABEL || echo none)"; }',
    // The phone's shape tool, as staging_origin is: it answers for a foldable phone, attached and confirmed.
    shapeToolStub(),
    setup,
    step,
    'echo "AFTER $(printenv SPEELY_ACCEPTANCE_RESEND_API_KEY || echo none)"',
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr };
}

describe('staging acceptance step', () => {
  it('hands the key the up step holds to the suite through its environment only', () => {
    const { status, output } = runAcceptanceStep(`staging_resend_key=${syntheticKey}`);
    expect(output).toContain('CALL npm run test:acceptance\n');
    expect(output).toContain('URL https://staging.speely.app');
    expect(output).toContain(`KEY ${syntheticKey}`);
    expect(output).toContain('AFTER none');
    expect(status).toBe(0);
  });

  it('still has the key after staging.sh run read it from the environment and the up step stored it', () => {
    const { status, output } = runAcceptanceStep(
      [
        `staging_resend_key_from_environment=${syntheticKey}`,
        'staging_typesafe_key_from_environment=synthetic-typesafe-key',
        'gcloud() { cat >/dev/null; [ "$3" != list ] || echo 1; }',
        'openssl() { echo 0; }',
        'read_staging_keys',
        'fill_staging_secrets >/dev/null',
      ].join('\n'),
    );
    expect(output).toContain(`KEY ${syntheticKey}`);
    expect(status).toBe(0);
  });

  it('reads the key from the variable staging.sh moved it into when the step runs on its own', () => {
    const { status, output } = runAcceptanceStep(
      `staging_resend_key_from_environment=${syntheticKey}`,
    );
    expect(output).toContain(`KEY ${syntheticKey}`);
    expect(status).toBe(0);
  });

  it('stops before the suite starts when no key can be found, and says which', () => {
    const { status, output } = runAcceptanceStep('');
    expect(output).toContain(
      'staging: no SPEELY_STAGING_RESEND_API_KEY: export it or store it in the macOS Keychain as speely-staging-resend-api-key',
    );
    expect(output).toContain(
      "The acceptance suite reads staging's mail back with it; no case ran.",
    );
    expect(output).not.toContain('CALL npm');
    expect(status).toBe(1);
  });
});

describe('staging phone step', () => {
  const runDirectory = mkdtempSync(join(tmpdir(), 'speely-phone-step-'));
  const oneShapeRecord = join(runDirectory, 'phone-one-shape');
  const namedPhone = [
    `staging_resend_key=${syntheticKey}; export SPEELY_PHYSICAL_SERIAL=R5SYNTHETIC`,
    `phone_one_shape_file="${oneShapeRecord}"`,
  ].join('\n');

  afterAll(() => rmSync(runDirectory, { recursive: true, force: true }));

  function calls(output: string): string[] {
    return output.split('\n').filter(line => line.startsWith('CALL '));
  }

  it('builds and installs the app once, then runs every phone case folded and again unfolded, each confirmed before and after its pass', () => {
    const { status, output } = runAcceptanceStep(namedPhone, 'step_phone');
    const shapeTool = 'CALL npx tsx scripts/device/android/set-phone-shape.ts';
    expect(calls(output)).toEqual([
      'CALL npm run acceptance:android-build',
      'CALL npm run acceptance:android-install',
      `${shapeTool} fold-support`,
      `${shapeTool} ensure folded`,
      'CALL npm run test:acceptance:phone',
      `${shapeTool} check folded`,
      `${shapeTool} ensure unfolded`,
      'CALL npm run test:acceptance:phone',
      `${shapeTool} check unfolded`,
      `${shapeTool} release`,
    ]);
    expect(output).toContain('CALL npm run acceptance:android-install\nURL \nKEY none');
    expect(output).toContain(
      'CALL npm run test:acceptance:phone\nURL https://staging.speely.app\nKEY re_synthetic_staging_key\nLABEL folded',
    );
    expect(output).toContain(
      'CALL npm run test:acceptance:phone\nURL https://staging.speely.app\nKEY re_synthetic_staging_key\nLABEL unfolded',
    );
    expect(output).toContain('phone: every phone case passed folded and unfolded');
    expect(output).toContain('AFTER none');
    expect(status).toBe(0);
  });

  it('still runs the unfolded pass when the folded one fails, then fails the run naming the folded pass', () => {
    const { status, output } = runAcceptanceStep(
      [
        namedPhone,
        'npm() { echo "CALL npm $* $(printenv SPEELY_ACCEPTANCE_RUN_LABEL || true)"; [ "$(printenv SPEELY_ACCEPTANCE_RUN_LABEL || true)" != folded ]; }',
      ].join('\n'),
      'step_phone',
    );
    expect(calls(output)).toContain('CALL npm run test:acceptance:phone unfolded');
    expect(calls(output).at(-1)).toBe(
      'CALL npx tsx scripts/device/android/set-phone-shape.ts release',
    );
    expect(output).toContain('staging: phone: the folded pass failed');
    expect(output).not.toContain('every phone case passed');
    expect(status).toBe(1);
  });

  it('fails a pass whose phone changed shape before it ended', () => {
    const { status, output } = runAcceptanceStep(
      [namedPhone, shapeToolStub({ failingCall: 'check unfolded' })].join('\n'),
      'step_phone',
    );
    expect(output).toContain('staging: phone: the unfolded pass failed');
    expect(status).toBe(1);
  });

  it('stops before the cases of a shape the phone was not confirmed in, and hands the fold back', () => {
    const { status, output } = runAcceptanceStep(
      [namedPhone, shapeToolStub({ failingCall: 'ensure unfolded' })].join('\n'),
      'step_phone',
    );
    const shapeTool = 'CALL npx tsx scripts/device/android/set-phone-shape.ts';
    expect(calls(output).slice(-2)).toEqual([
      `${shapeTool} ensure unfolded`,
      `${shapeTool} release`,
    ]);
    expect(
      calls(output).filter(line => line === 'CALL npm run test:acceptance:phone'),
    ).toHaveLength(1);
    expect(output).toContain(
      'staging: phone: the phone was not confirmed unfolded, so the unfolded pass did not run',
    );
    expect(status).toBe(1);
  });

  it('hands the fold back when the step is interrupted mid-pass', () => {
    const { status, output } = runAcceptanceStep(
      [
        namedPhone,
        // TERM to the pass and the shape subshell around it, as a phase interrupt reaches its whole group.
        'npm() { echo "CALL npm $*"; [ "$1 $2" != "run test:acceptance:phone" ] || sh -c \'kill -TERM $PPID $(ps -o ppid= -p $PPID)\'; }',
        'run_phone_pass() { npm run test:acceptance:phone; }',
      ].join('\n'),
      'step_phone',
    );
    expect(calls(output).slice(-2)).toEqual([
      'CALL npm run test:acceptance:phone',
      'CALL npx tsx scripts/device/android/set-phone-shape.ts release',
    ]);
    expect(output).not.toContain('ensure unfolded');
    expect(status).toBe(143);
  });

  it('stops after a Ctrl-C the running pass survived, instead of starting the next shape', () => {
    const { status, output } = runAcceptanceStep(
      [
        namedPhone,
        // INT to the pass and the shape subshell around it, while the phone cases ignore it and run to the end.
        'npm() { echo "CALL npm $*"; [ "$1 $2" != "run test:acceptance:phone" ] || sh -c \'trap "" INT; kill -INT $PPID $(ps -o ppid= -p $PPID); sleep 0.3\'; }',
        'run_phone_pass() { npm run test:acceptance:phone; }',
      ].join('\n'),
      'step_phone',
    );
    expect(calls(output).slice(-2)).toEqual([
      'CALL npm run test:acceptance:phone',
      'CALL npx tsx scripts/device/android/set-phone-shape.ts release',
    ]);
    expect(output).not.toContain('ensure unfolded');
    expect(status).not.toBe(0);
  });

  it('fails a run whose passes passed when the fold could not be handed back', () => {
    const { status, output } = runAcceptanceStep(
      [namedPhone, shapeToolStub({ failingCall: 'release' })].join('\n'),
      'step_phone',
    );
    expect(output).toContain('phone: every phone case passed folded and unfolded');
    expect(output).toContain('staging: phone: could not hand the fold back to the hinge');
    expect(status).toBe(1);
  });

  it('runs every phone case once on a phone that cannot fold, saying the folded and unfolded layouts went uncovered', () => {
    const { status, output } = runAcceptanceStep(
      [namedPhone, shapeToolStub({ foldSupport: 'one-shape' })].join('\n'),
      'step_phone',
    );
    expect(calls(output)).toEqual([
      'CALL npm run acceptance:android-build',
      'CALL npm run acceptance:android-install',
      `CALL npx ${shapeToolCall} fold-support`,
      'CALL npm run test:acceptance:phone',
    ]);
    expect(output).toContain(
      'CALL npm run test:acceptance:phone\nURL https://staging.speely.app\nKEY re_synthetic_staging_key\nLABEL one-shape',
    );
    expect(output).toContain(
      'the test phone reports no folded and unfolded states, so folded/unfolded layouts are NOT covered by this run',
    );
    expect(output).toContain(
      "phone: every phone case passed in the phone's only shape; folded/unfolded layouts not covered",
    );
    expect(existsSync(oneShapeRecord)).toBe(true);
    expect(status).toBe(0);
  });

  it('fails the run when the one pass on a phone that cannot fold fails, and still records the one shape', () => {
    const { status, output } = runAcceptanceStep(
      [
        namedPhone,
        shapeToolStub({ foldSupport: 'one-shape' }),
        'npm() { echo "CALL npm $*"; [ "$1 $2" != "run test:acceptance:phone" ]; }',
      ].join('\n'),
      'step_phone',
    );
    expect(output).toContain(
      'staging: phone: the one-shape pass failed; its results are in reports/acceptance-phone-results-one-shape.json',
    );
    expect(output).not.toContain('every phone case passed');
    expect(existsSync(oneShapeRecord)).toBe(true);
    expect(status).toBe(1);
  });

  it('clears the one-shape record of an earlier run when the phone folds', () => {
    const { status } = runAcceptanceStep(
      [namedPhone, `: >"${oneShapeRecord}"`].join('\n'),
      'step_phone',
    );
    expect(existsSync(oneShapeRecord)).toBe(false);
    expect(status).toBe(0);
  });

  it('runs no phone case when whether the phone folds cannot be read', () => {
    for (const shapeTool of [
      shapeToolStub({ failingCall: 'fold-support' }),
      shapeToolStub({ foldSupport: 'maybe' }),
    ]) {
      const { status, output } = runAcceptanceStep(
        [namedPhone, shapeTool].join('\n'),
        'step_phone',
      );
      expect(calls(output).at(-1)).toBe(`CALL npx ${shapeToolCall} fold-support`);
      expect(output).toContain('no phone case ran');
      expect(status).toBe(1);
    }
  });

  it('fails the run before building anything when no test phone is named', () => {
    const { status, output } = runAcceptanceStep(
      `staging_resend_key=${syntheticKey}; unset SPEELY_PHYSICAL_SERIAL`,
      'step_phone',
    );
    expect(output).toContain('staging: SPEELY_PHYSICAL_SERIAL names no test phone.');
    expect(output).toContain('No phone case ran.');
    expect(output).not.toContain('CALL ');
    expect(status).toBe(1);
  });

  it('runs nothing and says the run is not an acceptance pass when --without-phone skipped it', () => {
    const { status, output } = runAcceptanceStep(
      'phone_cases=skipped; unset SPEELY_PHYSICAL_SERIAL',
      'step_phone',
    );
    expect(output).toContain('NOT an acceptance pass');
    expect(output).not.toContain('CALL ');
    expect(status).toBe(0);
  });
});

describe('staging iOS step', () => {
  const stallSummary = '1 of 18 iOS cases retried a stall (at most 2 allowed): [I05] synthetic';

  function runIosStep(setup: string): ShellOutcome {
    const directory = mkdtempSync(join(tmpdir(), 'speely-ios-step-'));
    try {
      return runAcceptanceStep(
        [
          `ios_stall_retries_file="${directory}/run/ios-stall-retries"`,
          `npm() { echo "CALL npm $*"; echo "URL $(printenv SPEELY_ACCEPTANCE_BASE_URL)"; echo "KEY $(printenv SPEELY_ACCEPTANCE_RESEND_API_KEY || echo none)"; echo "${stallSummary}" > "$(printenv SPEELY_IOS_STALL_SUMMARY_FILE)"; }`,
          setup,
        ].join('\n'),
        'step_ios',
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  it('runs the iOS cases against the staging URL with the key in their environment only', () => {
    const { status, output } = runIosStep(`staging_resend_key=${syntheticKey}`);
    expect(output.split('\n').filter(line => line.startsWith('CALL '))).toEqual([
      'CALL npm run test:acceptance:ios',
    ]);
    expect(output).toContain('URL https://staging.speely.app');
    expect(output).toContain(`KEY ${syntheticKey}`);
    expect(output).toContain('AFTER none');
    expect(status).toBe(0);
  });

  it('still runs when --without-phone skipped the phone cases, since it needs no phone', () => {
    const { status, output } = runIosStep(
      `staging_resend_key=${syntheticKey}; phone_cases=skipped; unset SPEELY_PHYSICAL_SERIAL`,
    );
    expect(output).toContain('CALL npm run test:acceptance:ios');
    expect(status).toBe(0);
  });

  it('fails the step when an iOS case fails', () => {
    const { status, output } = runIosStep(
      `staging_resend_key=${syntheticKey}; npm() { echo "CALL npm $*"; return 1; }`,
    );
    expect(output).toContain('CALL npm run test:acceptance:ios');
    expect(output).not.toContain('AFTER');
    expect(status).toBe(1);
  });

  it('stops before any iOS case when no key can be found, and says which', () => {
    const { status, output } = runIosStep('');
    expect(output).toContain(
      "The iOS cases' accounts use staging's mail with it; no iOS case ran.",
    );
    expect(output).not.toContain('CALL npm');
    expect(status).toBe(1);
  });

  it('prints how many iOS cases retried a stall, from the count the suite wrote', () => {
    const { status, output } = runIosStep(`staging_resend_key=${syntheticKey}`);
    expect(output).toContain(`ios: ${stallSummary}`);
    expect(status).toBe(0);
  });

  it('fails the step when the suite passed but wrote no stall count', () => {
    const { status } = runIosStep(
      `staging_resend_key=${syntheticKey}; npm() { echo "CALL npm $*"; }`,
    );
    expect(status).toBe(1);
  });

  it('runs in every staging run, right after the phone cases', () => {
    const stagingScript = readFileSync(resolve(stagingScripts, '../staging.sh'), 'utf8');
    const checkSteps = /^check_steps=\(([^)]*)\)$/m.exec(stagingScript)?.[1]?.split(' ');
    expect(checkSteps?.slice(checkSteps.indexOf('phone'), checkSteps.indexOf('phone') + 2)).toEqual(
      ['phone', 'ios'],
    );
  });
});

describe('staging planned outages', () => {
  function recordedOutages(step: string): { status: number | null; lines: string[] } {
    const directory = mkdtempSync(join(tmpdir(), 'speely-planned-outages-'));
    try {
      const outagesFile = join(directory, 'planned-outages');
      const outcome = spawnSync(
        '/bin/bash',
        [
          '-c',
          [
            'set -euo pipefail',
            `source "${stagingScripts}/common.sh"`,
            `planned_outages_file="${outagesFile}"`,
            `(set -e; ${step})`,
          ].join('\n'),
        ],
        { encoding: 'utf8' },
      );
      const lines = existsSync(outagesFile)
        ? readFileSync(outagesFile, 'utf8').split('\n').filter(Boolean)
        : [];
      return { status: outcome.status, lines };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  const window = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

  it('records one window from the start of an outage to its end', () => {
    const { status, lines } = recordedOutages(
      'begin_planned_outage; end_planned_outage; end_planned_outage',
    );
    expect(status).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(window);
  });

  it('still closes the window when the step fails while the server is down', () => {
    const { status, lines } = recordedOutages('begin_planned_outage; fail "the reboot timed out"');
    expect(status).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(window);
  });

  it('excuses the logs step wait for a server still coming back before it categorizes', () => {
    const { status, lines } = recordedOutages(
      [
        `source "${stagingScripts}/steps.sh"`,
        'poll_interval_seconds=0',
        'health_polled="$planned_outages_file.polled"',
        'staging_health_answers() { [ -e "$health_polled" ] || { touch "$health_polled"; return 1; }; }',
        // Stops at categorizing without the EXIT trap, so only windows the step itself closed count.
        'run_tsx() { [ "$1" = scripts/operations/staging/categorize-staging-merchants.ts ] && { trap - EXIT; exit 0; }; }',
        'step_logs',
      ].join('\n'),
    );
    expect(status).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(window);
  });
});
