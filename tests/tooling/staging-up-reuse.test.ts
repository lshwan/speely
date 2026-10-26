import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Runs the parts of infra/scripts/staging/up.sh that reuse what down kept, under /bin/bash with
// gcloud and terraform stubbed as shell functions, so nothing reaches a cloud project.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');

type ShellOutcome = { readonly status: number | null; readonly output: string };

function runUpFunctions(stubs: readonly string[], command: string): ShellOutcome {
  const script = [
    'set -euo pipefail',
    'exec 2>&1 3>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/up.sh"`,
    'staging_domain=staging.speely.app staging_resource_name=speely staging_region=asia-northeast3',
    'terraform_variables=(-var=domain=staging.speely.app)',
    ...stubs,
    command,
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr };
}

function calls(output: string): string[] {
  return output.split('\n').filter(line => line.startsWith('CALL '));
}

describe('staging up reuses kept resources', () => {
  it('imports each kept resource missing from the state, and creates the ones that do not exist', () => {
    const { status, output } = runUpFunctions(
      [
        'staging_terraform() {',
        '  case "$1" in',
        '    state) [ "$3" = google_dns_managed_zone.main ] && echo "$3"; return 0 ;;',
        '    import)',
        '      echo "CALL import $4 $5" >&3',
        '      case "$4" in',
        '        google_secret_manager_secret.*) echo "Error: Cannot import non-existent remote object"; return 1 ;;',
        '        google_artifact_registry_repository.*) echo "Error 403: Artifact Registry API has not been used. SERVICE_DISABLED"; return 1 ;;',
        '      esac ;;',
        '  esac',
        '}',
      ],
      'adopt_kept_resources',
    );

    expect(calls(output)).toEqual([
      'CALL import google_certificate_manager_dns_authorization.apex projects/speely-staging/locations/global/dnsAuthorizations/speely-apex',
      'CALL import google_dns_record_set.certificate_authorization projects/speely-staging/managedZones/speely/rrsets/_acme-challenge.staging.speely.app./CNAME',
      'CALL import google_certificate_manager_certificate.apex projects/speely-staging/locations/global/certificates/speely-apex',
      'CALL import google_certificate_manager_certificate_map.edge projects/speely-staging/locations/global/certificateMaps/speely-edge',
      'CALL import google_certificate_manager_certificate_map_entry.apex projects/speely-staging/locations/global/certificateMaps/speely-edge/certificateMapEntries/speely-apex',
      'CALL import google_artifact_registry_repository.server projects/speely-staging/locations/asia-northeast3/repositories/speely',
      'CALL import google_secret_manager_secret.typesafe_api_key projects/speely-staging/secrets/typesafe-api-key',
      'CALL import google_secret_manager_secret.resend_api_key projects/speely-staging/secrets/resend-api-key',
      'CALL import google_secret_manager_secret.backup_key projects/speely-staging/secrets/backup-key',
      'CALL import google_secret_manager_secret.database_password projects/speely-staging/secrets/database-password',
    ]);
    expect(output).toContain('reusing the kept google_certificate_manager_certificate.apex');
    expect(output).not.toContain('reusing the kept google_artifact_registry_repository');
    expect(output).not.toContain('reusing the kept google_secret_manager_secret');
    expect(status).toBe(0);
  });

  it('stops up when an import fails for any reason but a missing resource', () => {
    const { status, output } = runUpFunctions(
      [
        'staging_terraform() { case "$1" in state) return 0 ;; import) echo "Error: 403 Forbidden"; return 1 ;; esac; }',
      ],
      'adopt_kept_resources',
    );

    expect(output).toContain(
      'could not import the kept google_dns_managed_zone.main: Error: 403 Forbidden',
    );
    expect(status).toBe(1);
  });

  describe('the categorization log bucket', () => {
    const categorizationAddress = 'google_logging_project_bucket_config.jev_categorization';

    function reuseBucket(options: {
      readonly lifecycle: string;
      readonly stateEntry: { readonly project: string; readonly tainted: boolean } | undefined;
    }): ShellOutcome {
      const listed = options.stateEntry === undefined ? '' : categorizationAddress;
      const heading = options.stateEntry?.tainted ? `# ${categorizationAddress}: (tainted)` : '';
      return runUpFunctions(
        [
          'staging_value() { echo asia-northeast3; }',
          'gcloud() {',
          '  case "$1 $2 $3" in',
          `    "logging buckets describe") echo "${options.lifecycle}" ;;`,
          '    *) echo "CALL gcloud $*" >&3 ;;',
          '  esac',
          '}',
          'staging_terraform() {',
          '  case "$1 ${2:-}" in',
          `    "state list") echo "${listed}" ;;`,
          `    "state show") printf '%s\\n' '${heading}' "resource \\"x\\" \\"y\\" {" '    location         = "asia-northeast3"' '    project          = "${options.stateEntry?.project ?? ''}"' '}' ;;`,
          '    *) echo "CALL terraform $*" >&3 ;;',
          '  esac',
          '}',
        ],
        'reuse_categorization_log_bucket',
      );
    }

    it('undeletes a destroyed bucket and leaves it to apply, never importing it', () => {
      const { status, output } = reuseBucket({
        lifecycle: 'DELETE_REQUESTED',
        stateEntry: undefined,
      });

      expect(calls(output)).toEqual([
        'CALL gcloud logging buckets undelete jev-categorization --location=asia-northeast3',
      ]);
      expect(status).toBe(0);
    });

    it('drops a state entry an import left in the projects/ form, so apply adopts the bucket', () => {
      const { status, output } = reuseBucket({
        lifecycle: 'ACTIVE',
        stateEntry: { project: 'projects/speely-staging', tainted: false },
      });

      expect(calls(output)).toEqual([`CALL terraform state rm ${categorizationAddress}`]);
      expect(status).toBe(0);
    });

    it('keeps a state entry already in the config’s bare project form', () => {
      const { status, output } = reuseBucket({
        lifecycle: 'ACTIVE',
        stateEntry: { project: 'speely-staging', tainted: false },
      });

      expect(calls(output)).toEqual([]);
      expect(status).toBe(0);
    });

    it('drops a tainted state entry, so apply adopts the bucket instead of replacing it', () => {
      const { status, output } = reuseBucket({
        lifecycle: 'ACTIVE',
        stateEntry: { project: 'speely-staging', tainted: true },
      });

      expect(calls(output)).toEqual([`CALL terraform state rm ${categorizationAddress}`]);
      expect(status).toBe(0);
    });
  });

  it('writes each operator key as the only live version, and keeps a rerun’s generated secrets', () => {
    const { status, output } = runUpFunctions(
      [
        'staging_resend_key=synthetic-resend staging_typesafe_key=synthetic-typesafe',
        'gcloud() {',
        '  case "$1 $2 $3" in',
        '    "secrets versions add") echo "CALL add $4 $(cat)" >&2 ;;',
        '    "secrets versions destroy") echo "CALL destroy $6 $4" >&2 ;;',
        '    "secrets versions list")',
        '      case "$*" in',
        '        *--sort-by*) echo 7 ;;',
        '        *"state!=DESTROYED"*) printf "7\\n6\\n5\\n" ;;',
        '        *) echo enabled ;;',
        '      esac ;;',
        '  esac',
        '}',
      ],
      'fill_staging_secrets',
    );

    expect(calls(output)).toEqual([
      'CALL add resend-api-key synthetic-resend',
      'CALL destroy resend-api-key 6',
      'CALL destroy resend-api-key 5',
      'CALL add typesafe-api-key synthetic-typesafe',
      'CALL destroy typesafe-api-key 6',
      'CALL destroy typesafe-api-key 5',
    ]);
    expect(status).toBe(0);
  });

  it('generates a backup key and database password when the kept slots hold none', () => {
    const { status, output } = runUpFunctions(
      [
        'staging_resend_key=synthetic-resend staging_typesafe_key=synthetic-typesafe',
        'gcloud() {',
        '  case "$1 $2 $3" in',
        '    "secrets versions add") echo "CALL add $4" >&2; cat >/dev/null ;;',
        '    "secrets versions list") case "$*" in *--sort-by*) echo 1 ;; *"state!=DESTROYED"*) echo 1 ;; esac ;;',
        '  esac',
        '}',
      ],
      'fill_staging_secrets',
    );

    expect(calls(output)).toEqual([
      'CALL add resend-api-key',
      'CALL add typesafe-api-key',
      'CALL add backup-key',
      'CALL add database-password',
    ]);
    expect(status).toBe(0);
  });
});
