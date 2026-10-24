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
    'exec 2>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/down.sh"`,
    `staging_directory="${runDirectory}"`,
    `run_directory="${runDirectory}/run"`,
    'mkdir -p "$run_directory" && touch "$run_directory/ledger-database"',
    'prepare_staging_run() { staging_domain=staging.speely.app; staging_resource_name=speely; staging_region=asia-northeast3; terraform_variables=(-var=domain=staging.speely.app); }',
    'sleep() { echo "CALL sleep"; }',
    stubs,
    command,
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr };
}

// Runs down to its end, then reports whether the run's records survived it.
const downThenRunRecords =
  'set +e; ( set -e; step_down ); down_status=$?; if [ -e "$run_directory/ledger-database" ]; then echo "RUN RECORDS KEPT"; else echo "RUN RECORDS REMOVED"; fi; exit $down_status';

function calls(output: string): string[] {
  return output.split('\n').filter(line => line.startsWith('CALL '));
}

describe('staging down', () => {
  it('keeps the delegation, empties the kept secrets, destroys only the targets, retries once and fails at the end', () => {
    const { status, output } = runDownScript(
      [
        'remove_staging_delegation() { echo "CALL delegation"; }',
        'destroy_kept_secret_values() { echo "CALL secret values"; }',
        'billable_destroy_targets() { printf "google_compute_disk.data\\ngoogle_compute_router.main\\n"; }',
        'staging_terraform() { echo "CALL terraform $*"; [ "$1" = destroy ] && return 1; return 0; }',
        'check_what_is_left() { echo "CALL listing $down_scope"; }',
      ].join('\n'),
      downThenRunRecords,
    );

    expect(calls(output)).toEqual([
      'CALL secret values',
      'CALL terraform destroy -input=false -auto-approve -var=domain=staging.speely.app -target=google_compute_disk.data -target=google_compute_router.main',
      'CALL sleep',
      'CALL terraform destroy -input=false -auto-approve -var=domain=staging.speely.app -target=google_compute_disk.data -target=google_compute_router.main',
      'CALL listing billable',
    ]);
    expect(output).toContain('down failed at: terraform destroy;');
    expect(output).toContain('RUN RECORDS KEPT');
    expect(status).toBe(1);
  });

  it('skips the destroy when only kept resources are in the state, and removes the run records', () => {
    const { status, output } = runDownScript(
      [
        'destroy_kept_secret_values() { echo "CALL secret values"; }',
        'billable_destroy_targets() { :; }',
        'staging_terraform() { echo "CALL terraform $1"; }',
        'check_what_is_left() { echo "CALL listing $down_scope"; }',
      ].join('\n'),
      downThenRunRecords,
    );

    expect(calls(output)).toEqual(['CALL secret values', 'CALL listing billable']);
    expect(output).toContain('RUN RECORDS REMOVED');
    expect(status).toBe(0);
  });

  it('with --all removes the delegation and destroys the whole state, retrying once', () => {
    const { status, output } = runDownScript(
      [
        'remove_staging_delegation() { echo "CALL delegation"; return 1; }',
        'destroy_kept_secret_values() { echo "CALL secret values"; }',
        'adopt_kept_resources() { echo "CALL adopt"; }',
        'staging_terraform() { case "$1" in state) echo resource ;; destroy) echo "CALL destroy $#"; [ -f "$run_directory/attempted" ] && return 0; touch "$run_directory/attempted"; return 1 ;; esac; }',
        'check_what_is_left() { echo "CALL listing $down_scope"; }',
      ].join('\n'),
      'set +e; ( set -e; step_down --all ); down_status=$?; if [ -e "$run_directory/ledger-database" ]; then echo "RUN RECORDS KEPT"; else echo "RUN RECORDS REMOVED"; fi; exit $down_status',
    );

    expect(calls(output)).toEqual([
      'CALL delegation',
      'CALL adopt',
      'CALL destroy 4',
      'CALL sleep',
      'CALL destroy 4',
      'CALL listing all',
    ]);
    expect(output).toContain('down failed at: delegation removal;');
    expect(output).toContain('RUN RECORDS REMOVED');
    expect(status).toBe(1);
  });

  it('refuses an unknown down option before anything runs', () => {
    const { status, output } = runDownScript(
      'staging_terraform() { echo "CALL terraform $1"; }',
      'step_down --everything',
    );

    expect(calls(output)).toEqual([]);
    expect(output).toContain('Usage: infra/scripts/staging.sh down [--all]');
    expect(status).toBe(1);
  });

  it('when preparation fails, still lists; --all also removes the delegation, with the domain from staging.tfvars', () => {
    const stubs = [
      'prepare_staging_run() { echo "CALL prepare"; return 1; }',
      'staging_delegation_record() { echo "staging.speely.app."; }',
      'gcloud() { echo "CALL gcloud $* " >&2; }',
      'staging_terraform() { echo "CALL terraform $1"; }',
      'check_what_is_left() { echo "CALL listing $down_scope $staging_domain"; }',
    ].join('\n');

    const billable = runDownScript(stubs, downThenRunRecords);
    expect(calls(billable.output)).toEqual([
      'CALL prepare',
      'CALL listing billable staging.speely.app',
    ]);
    expect(billable.output).toContain('down failed at: preparation;');
    expect(billable.status).toBe(1);

    const all = runDownScript(stubs, 'step_down --all');
    expect(calls(all.output)).toEqual([
      'CALL prepare',
      'CALL gcloud dns record-sets delete staging.speely.app. --project speely --zone speely --type NS ',
      'CALL listing all staging.speely.app',
    ]);
    expect(all.status).toBe(1);
  });

  it('fails the destroy stage, not skips it, when the targets cannot be read', () => {
    const { status, output } = runDownScript(
      [
        'destroy_kept_secret_values() { echo "CALL secret values"; }',
        'staging_terraform() { echo "CALL terraform $1" >&2; return 1; }',
        'run_tsx() { cat >/dev/null; }',
        'check_what_is_left() { echo "CALL listing"; }',
      ].join('\n'),
      'step_down',
    );

    expect(calls(output)).toEqual(['CALL secret values', 'CALL terraform state', 'CALL listing']);
    expect(output).toContain('down failed at: terraform destroy;');
    expect(status).toBe(1);
  });

  it('with --all imports the kept resources another checkout left before destroying the whole state', () => {
    const { status, output } = runDownScript(
      [
        'remove_staging_delegation() { :; }',
        'staging_terraform() {',
        '  case "$1" in',
        '    state) if [ -f "$run_directory/imported" ] && { [ -z "${3:-}" ] || [ "$3" = google_dns_managed_zone.main ]; }; then echo google_dns_managed_zone.main; fi; return 0 ;;',
        '    import) echo "CALL import $4" >&3; [ "$4" = google_dns_managed_zone.main ] && touch "$run_directory/imported" && return 0; echo "Error: Cannot import non-existent remote object"; return 1 ;;',
        '    destroy) echo "CALL destroy" >&3 ;;',
        '  esac',
        '}',
        'check_what_is_left() { :; }',
      ].join('\n'),
      'exec 3>&1; step_down --all',
    );

    expect(calls(output)[0]).toBe('CALL import google_dns_managed_zone.main');
    expect(calls(output)).toHaveLength(12);
    expect(calls(output).at(-1)).toBe('CALL destroy');
    expect(status).toBe(0);
  });

  it('passes a billable down in a checkout with no state yet, without destroying anything', () => {
    const { status, output } = runDownScript(
      [
        'destroy_kept_secret_values() { :; }',
        'staging_terraform() { case "$1" in state) return 0 ;; destroy) echo "CALL destroy" ;; esac; }',
        'run_tsx() { echo "CALL tsx"; }',
        'check_what_is_left() { echo "CALL listing"; }',
      ].join('\n'),
      'step_down',
    );

    expect(calls(output)).toEqual(['CALL listing']);
    expect(status).toBe(0);
  });

  it('fails the secret value removal when the enabled APIs cannot be listed', () => {
    const { status, output } = runDownScript(
      'gcloud() { echo "transient" >&2; return 1; }',
      'prepare_staging_run; destroy_kept_secret_values',
    );

    expect(output).toContain('transient');
    expect(status).toBe(1);
  });

  it('leaves the kept secrets alone while Secret Manager is not enabled yet', () => {
    const { status, output } = runDownScript(
      'gcloud() { case "$1 $2" in "services list") ;; *) echo "CALL gcloud $*" >&2 ;; esac; }',
      'prepare_staging_run; destroy_kept_secret_values',
    );

    expect(calls(output)).toEqual([]);
    expect(status).toBe(0);
  });

  it('destroys every live version of each kept secret, and fails rather than skip when a listing fails', () => {
    const { status, output } = runDownScript(
      [
        'gcloud() {',
        '  case "$1 $2 $3 $4" in',
        '    "services list --enabled --project") echo secretmanager.googleapis.com ;;',
        '    "secrets versions list resend-api-key") echo "Listed 0 items." >&2; printf "4\\n3\\n" ;;',
        '    "secrets versions list typesafe-api-key") echo "NOT_FOUND: Secret not found" >&2; return 1 ;;',
        '    "secrets versions list backup-key") echo "PERMISSION_DENIED" >&2; return 1 ;;',
        '    "secrets versions list"*) ;;',
        '    "secrets versions destroy"*) echo "CALL destroy $4 $6" >&2 ;;',
        '  esac',
        '}',
      ].join('\n'),
      'prepare_staging_run; destroy_kept_secret_values',
    );

    expect(calls(output)).toEqual([
      'CALL destroy 4 resend-api-key',
      'CALL destroy 3 resend-api-key',
    ]);
    expect(output).toContain('PERMISSION_DENIED');
    expect(status).not.toBe(0);
  });
});

// The listing's gcloud: one line per kind it lists, as gcloud prints them; empty kinds print nothing
// on stdout. Like the real one, every listing also writes a status line to stderr.
function listingGcloud(found: Readonly<Record<string, string>>): string {
  const cases = Object.entries(found)
    .map(([command, lines]) => `    "${command}"*) printf '${lines}\\n' ;;`)
    .join('\n');
  return [
    'gcloud() {',
    '  echo "Listing items under project speely-staging, across all locations." >&2',
    '  case "$*" in',
    '    "services list"*) printf "compute.googleapis.com\\nsecretmanager.googleapis.com\\nartifactregistry.googleapis.com\\ndns.googleapis.com\\ncertificatemanager.googleapis.com\\n" ;;',
    cases,
    '  esac',
    '}',
  ].join('\n');
}

const keptOnly = {
  'secrets list': 'typesafe-api-key\\nresend-api-key\\nbackup-key\\ndatabase-password',
  'artifacts repositories list': 'speely',
  'dns managed-zones list': 'speely',
  'certificate-manager certificates list': 'speely-apex',
  'certificate-manager maps list': 'speely-edge',
  'certificate-manager dns-authorizations list': 'speely-apex',
};

describe('staging leftover listing', () => {
  it('passes a billable down that left only the kept resources and the delegation', () => {
    const { status, output } = runDownScript(
      [listingGcloud(keptOnly), 'staging_delegation_record() { echo "staging.speely.app."; }'].join(
        '\n',
      ),
      'prepare_staging_run; down_scope=billable; check_what_is_left',
    );

    expect(output).toContain('nothing but the kept resources is left in speely-staging');
    expect(status).toBe(0);
  });

  it('fails on billable resources, unkept names, NAT gateways and a kept secret that still holds a value', () => {
    const { status, output } = runDownScript(
      [
        listingGcloud({
          ...keptOnly,
          'compute routers list --project speely-staging --format=value(name,region.basename())':
            'speely-asia-northeast3 asia-northeast3',
          'compute routers nats list': 'speely-asia-northeast3',
          'compute url-maps list': 'speely-https',
          'certificate-manager maps list': 'speely-edge\\nspeely-other',
          'secrets versions list database-password': '2',
        }),
        'staging_delegation_record() { :; }',
      ].join('\n'),
      'prepare_staging_run; down_scope=billable; check_what_is_left',
    );

    expect(output).toContain(
      'left in speely-staging: Cloud NAT gateways\n  speely-asia-northeast3',
    );
    expect(output).toContain('left in speely-staging: URL maps\n  speely-https');
    expect(output).toContain('left in speely-staging: certificate maps\n  speely-other');
    expect(output).not.toContain('  speely-edge');
    expect(output).toContain(
      'left in speely-staging: values of the kept secret database-password\n  2',
    );
    expect(status).toBe(1);
  });

  it('after --all, fails on the kept resources and on the delegation', () => {
    const { status, output } = runDownScript(
      [listingGcloud(keptOnly), 'staging_delegation_record() { echo "staging.speely.app."; }'].join(
        '\n',
      ),
      'prepare_staging_run; down_scope=all; check_what_is_left',
    );

    expect(output).toContain('left in speely-staging: DNS zones\n  speely');
    expect(output).toContain('left in speely-staging: certificates\n  speely-apex');
    expect(output).toContain('the staging.speely.app delegation in the speely.app zone');
    expect(status).toBe(1);
  });

  it('cannot pass a billable down when the kept resources are unknown', () => {
    const { status, output } = runDownScript(
      [listingGcloud({}), 'staging_delegation_record() { :; }'].join('\n'),
      'staging_domain=staging.speely.app; down_scope=billable; check_what_is_left',
    );

    expect(output).toContain('could not tell the kept resources apart');
    expect(status).toBe(1);
  });

  it('counts a failed listing of enabled APIs as a leftover and still lists every kind', () => {
    const { status, output } = runDownScript(
      [
        'gcloud() { if [ "$1 $2" = "services list" ]; then echo "transient" >&2; return 1; fi; echo "CALL $1 $2" >&3; }',
        'staging_delegation_record() { :; }',
      ].join('\n'),
      'exec 3>&1; prepare_staging_run; down_scope=billable; check_what_is_left',
    );

    expect(output).toContain('could not list the enabled APIs');
    expect(output).toContain('CALL compute instances');
    expect(output).toContain('CALL secrets list');
    expect(output).toContain('CALL dns managed-zones');
    expect(output).toContain('CALL certificate-manager certificates');
    expect(output).not.toContain('nothing but the kept resources is left');
    expect(status).toBe(1);
  });

  it('lists a kind again before counting it as left, and passes once a deletion has settled', () => {
    const { status, output } = runDownScript(
      [
        listingGcloud(keptOnly),
        'staging_delegation_record() { :; }',
        'original_gcloud="$(declare -f gcloud)"',
        'eval "${original_gcloud/gcloud ()/listed_gcloud ()}"',
        'gcloud() {',
        '  if [ "$1 $2 $3" = "artifacts repositories list" ] && [ ! -f "$run_directory/settled" ]; then',
        '    touch "$run_directory/settled"; printf "speely\\nspeely-old\\n"; return 0',
        '  fi',
        '  listed_gcloud "$@"',
        '}',
      ].join('\n'),
      'prepare_staging_run; down_scope=billable; check_what_is_left',
    );

    expect(calls(output)).toEqual(['CALL sleep']);
    expect(output).toContain('nothing but the kept resources is left in speely-staging');
    expect(status).toBe(0);
  });

  it('counts a kind as left only after the shared relisting budget is spent', () => {
    const { status, output } = runDownScript(
      [
        listingGcloud({
          ...keptOnly,
          'compute disks list': 'speely-data',
          'compute instances list': 'speely',
        }),
        'staging_delegation_record() { :; }',
      ].join('\n'),
      'prepare_staging_run; down_scope=billable; check_what_is_left',
    );

    expect(calls(output)).toEqual(['CALL sleep', 'CALL sleep', 'CALL sleep', 'CALL sleep']);
    expect(output).toContain('left in speely-staging: instances\n  speely');
    expect(output).toContain('left in speely-staging: disks\n  speely-data');
    expect(status).toBe(1);
  });

  it('treats a kind whose API is disabled as none of it, and says so', () => {
    const { status, output } = runDownScript(
      [
        'gcloud() {',
        '  case "$*" in',
        '    "services list"*) echo compute.googleapis.com ;;',
        '    "compute forwarding-rules list"*) echo "ERROR: (gcloud) Compute Engine API has not been used in project speely-staging before or it is disabled. SERVICE_DISABLED" >&2; return 1 ;;',
        '  esac',
        '}',
        'staging_delegation_record() { :; }',
      ].join('\n'),
      'prepare_staging_run; down_scope=all; check_what_is_left',
    );

    expect(output).toContain('no forwarding rules: the API is disabled');
    expect(output).toContain('no secrets: secretmanager.googleapis.com is disabled');
    expect(output).toContain('no DNS zones: dns.googleapis.com is disabled');
    expect(output).toContain('nothing is left in speely-staging');
    expect(calls(output)).toEqual([]);
    expect(status).toBe(0);
  });

  it('fails on a listing that keeps failing for another reason, with its error', () => {
    const { status, output } = runDownScript(
      [
        listingGcloud(keptOnly),
        'staging_delegation_record() { :; }',
        'original_gcloud="$(declare -f gcloud)"',
        'eval "${original_gcloud/gcloud ()/listed_gcloud ()}"',
        'gcloud() { [ "$1 $2" = "storage buckets" ] && { echo "ERROR: 503 backend unavailable" >&2; return 1; }; listed_gcloud "$@"; }',
      ].join('\n'),
      'prepare_staging_run; down_scope=billable; check_what_is_left',
    );

    expect(output).toContain('could not list buckets: ERROR: 503 backend unavailable');
    expect(calls(output)).toEqual(['CALL sleep', 'CALL sleep', 'CALL sleep', 'CALL sleep']);
    expect(status).toBe(1);
  });

  it('refuses to delete a delegation for anything but a staging subdomain of speely.app', () => {
    const { status, output } = runDownScript(
      [
        'staging_delegation_record() { echo "speely.app."; }',
        'gcloud() { echo "CALL gcloud $*" >&2; }',
      ].join('\n'),
      'staging_domain=speely.app; remove_staging_delegation',
    );

    expect(calls(output)).toEqual([]);
    expect(output).toContain('must be a subdomain of speely.app');
    expect(status).toBe(1);
  });
});
