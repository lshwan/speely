import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Runs infra/scripts/staging/down.sh under /bin/bash with gcloud, terraform and the stages stubbed
// as shell functions, so nothing reaches a cloud project.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type ShellOutcome = { readonly status: number | null; readonly output: string };

function runDownScript(stubs: string, command: string): ShellOutcome {
  const runDirectory = mkdtempSync(join(tmpdir(), 'speely-staging-down-'));
  temporaryRoots.push(runDirectory);
  const script = [
    'set -euo pipefail',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/down.sh"`,
    `run_directory="${runDirectory}"`,
    `staging_directory="${runDirectory}"`,
    'prepare_staging_run() { staging_domain=staging.speely.app; terraform_variables=(-var=domain=staging.speely.app); }',
    'sleep() { echo "CALL sleep"; }',
    stubs,
    command,
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr };
}

function calls(output: string): string[] {
  return output.split('\n').filter(line => line.startsWith('CALL '));
}

describe('staging down', () => {
  it('still destroys and lists after the delegation removal fails, retries destroy once, and fails at the end', () => {
    const { status, output } = runDownScript(
      [
        'remove_staging_delegation() { echo "CALL delegation"; return 1; }',
        'staging_terraform() { case "$1" in state) echo resource ;; destroy) echo "CALL destroy"; return 1 ;; esac; }',
        'check_nothing_billable_left() { echo "CALL listing"; }',
      ].join('\n'),
      'step_down',
    );

    expect(calls(output)).toEqual([
      'CALL delegation',
      'CALL destroy',
      'CALL sleep',
      'CALL destroy',
      'CALL listing',
    ]);
    expect(output).toContain('down failed at: delegation removal; terraform destroy;');
    expect(status).toBe(1);
  });

  it('passes when the retried destroy succeeds and nothing is left', () => {
    const { status, output } = runDownScript(
      [
        'remove_staging_delegation() { echo "CALL delegation"; }',
        'staging_terraform() { case "$1" in state) echo resource ;; destroy) echo "CALL destroy"; [ -f "$run_directory/attempted" ] && return 0; touch "$run_directory/attempted"; return 1 ;; esac; }',
        'check_nothing_billable_left() { echo "CALL listing"; }',
      ].join('\n'),
      'step_down',
    );

    expect(calls(output)).toEqual([
      'CALL delegation',
      'CALL destroy',
      'CALL sleep',
      'CALL destroy',
      'CALL listing',
    ]);
    expect(status).toBe(0);
  });

  it('still lists, with the domain from staging.tfvars, when preparation fails', () => {
    const { status, output } = runDownScript(
      [
        'prepare_staging_run() { echo "CALL prepare"; return 1; }',
        'remove_staging_delegation() { echo "CALL delegation"; }',
        'staging_terraform() { echo "CALL terraform $1"; }',
        'check_nothing_billable_left() { echo "CALL listing $staging_domain"; }',
      ].join('\n'),
      'step_down',
    );

    expect(calls(output)).toEqual(['CALL prepare', 'CALL listing staging.speely.app']);
    expect(output).toContain('down failed at: preparation;');
    expect(status).toBe(1);
  });

  it('fails the destroy stage, not skips it, when the state cannot be read', () => {
    const { status, output } = runDownScript(
      [
        'remove_staging_delegation() { echo "CALL delegation"; }',
        'staging_terraform() { echo "CALL terraform $1"; return 1; }',
        'check_nothing_billable_left() { echo "CALL listing"; }',
      ].join('\n'),
      'step_down',
    );

    expect(calls(output)).toEqual(['CALL delegation', 'CALL listing']);
    expect(output).toContain('down failed at: terraform destroy;');
    expect(status).toBe(1);
  });

  it('counts a failed listing of enabled APIs as a leftover and still lists every kind', () => {
    const { status, output } = runDownScript(
      [
        'gcloud() { if [ "$1 $2" = "services list" ]; then echo "transient" >&2; return 1; fi; echo "CALL $1 $2" >&2; }',
        'staging_delegation_record() { :; }',
      ].join('\n'),
      'check_nothing_billable_left',
    );

    expect(output).toContain('could not list the enabled APIs');
    expect(output).toContain('CALL compute instances');
    expect(output).toContain('CALL secrets list');
    expect(output).toContain('CALL dns managed-zones');
    expect(output).not.toContain('nothing billable is left');
    expect(status).toBe(1);
  });
});
