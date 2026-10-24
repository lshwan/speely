import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Runs the acceptance step of infra/scripts/staging/steps.sh under /bin/bash with npm, the Keychain and
// the staging origin stubbed as shell functions, so nothing reaches a cloud project or Resend.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');
const syntheticKey = 're_synthetic_staging_key';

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
    // printenv sees only the environment npm was given, never a shell variable.
    'npm() { echo "CALL npm $*"; echo "URL $(printenv SPEELY_ACCEPTANCE_BASE_URL)"; echo "KEY $(printenv SPEELY_ACCEPTANCE_RESEND_API_KEY || echo none)"; }',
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
  it('builds the app for staging, installs it on the named phone, and runs the phone cases with the key in their environment only', () => {
    const { status, output } = runAcceptanceStep(
      `staging_resend_key=${syntheticKey}; export SPEELY_PHYSICAL_SERIAL=R5SYNTHETIC`,
      'step_phone',
    );
    expect(output.split('\n').filter(line => line.startsWith('CALL '))).toEqual([
      'CALL npm run acceptance:android-build',
      'CALL npm run acceptance:android-install',
      'CALL npm run test:acceptance:phone',
    ]);
    expect(output).toContain('CALL npm run acceptance:android-install\nURL \nKEY none');
    expect(output).toContain(`KEY ${syntheticKey}`);
    expect(output).toContain('AFTER none');
    expect(status).toBe(0);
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
});
