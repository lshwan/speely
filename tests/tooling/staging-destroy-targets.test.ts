import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  billableDestroyTargets,
  parseTerraformState,
  type TerraformState,
} from '../../scripts/operations/staging/destroy-targets';

type SyntheticResource = {
  readonly address: string;
  readonly dependencies?: readonly string[];
  readonly mode?: 'managed' | 'data';
};

function syntheticState(resources: readonly SyntheticResource[]): TerraformState {
  return {
    resources: resources.map(resource => {
      const [type = '', name = ''] = resource.address.replace(/^data\./, '').split('.');
      return {
        mode: resource.mode ?? 'managed',
        type,
        name,
        instances: [{ dependencies: [...(resource.dependencies ?? [])] }],
      };
    }),
  };
}

// The shape of staging's state: the certificate chain and secrets depend only on the APIs, while
// the load balancer and VMs depend on kept resources.
const stagingLikeState = syntheticState([
  { address: 'google_project_service.enabled' },
  { address: 'google_project.current', mode: 'data' },
  { address: 'google_dns_managed_zone.main', dependencies: ['google_project_service.enabled'] },
  {
    address: 'google_certificate_manager_certificate_map.edge',
    dependencies: ['google_project_service.enabled'],
  },
  {
    address: 'google_secret_manager_secret.backup_key',
    dependencies: ['google_project_service.enabled'],
  },
  {
    address: 'google_compute_global_address.edge',
    dependencies: ['google_project_service.enabled'],
  },
  {
    address: 'google_dns_record_set.apex',
    dependencies: ['google_compute_global_address.edge', 'google_dns_managed_zone.main'],
  },
  {
    address: 'google_compute_target_https_proxy.edge',
    dependencies: ['google_certificate_manager_certificate_map.edge'],
  },
  {
    address: 'google_compute_instance.server',
    dependencies: ['google_secret_manager_secret.backup_key', 'google_compute_global_address.edge'],
  },
]);

describe('staging destroy targets', () => {
  it('destroys everything but the kept resources and what they depend on', () => {
    expect(
      billableDestroyTargets(stagingLikeState, [
        'google_dns_managed_zone.main',
        'google_certificate_manager_certificate_map.edge',
        'google_secret_manager_secret.backup_key',
      ]),
    ).toEqual({
      type: 'targets',
      addresses: [
        'google_compute_global_address.edge',
        'google_dns_record_set.apex',
        'google_compute_target_https_proxy.edge',
        'google_compute_instance.server',
      ],
    });
  });

  it('refuses, naming them, when a kept resource depends on anything that is neither kept nor an API', () => {
    const state = syntheticState([
      { address: 'google_project_service.enabled' },
      { address: 'google_compute_global_address.edge' },
      { address: 'google_kms_crypto_key.secrets' },
      { address: 'google_compute_router.main' },
      {
        address: 'google_dns_record_set.apex',
        dependencies: ['google_compute_global_address.edge', 'google_project_service.enabled'],
      },
      {
        address: 'google_secret_manager_secret.backup_key',
        dependencies: ['google_kms_crypto_key.secrets'],
      },
    ]);

    expect(
      billableDestroyTargets(state, [
        'google_dns_record_set.apex',
        'google_secret_manager_secret.backup_key',
      ]),
    ).toEqual({
      type: 'unkept-dependencies',
      addresses: ['google_compute_global_address.edge', 'google_kms_crypto_key.secrets'],
    });
  });

  it('follows dependencies transitively and ignores kept addresses missing from the state', () => {
    const state = syntheticState([
      { address: 'google_project_service.enabled' },
      {
        address: 'google_certificate_manager_dns_authorization.apex',
        dependencies: ['google_project_service.enabled'],
      },
      {
        address: 'google_certificate_manager_certificate.apex',
        dependencies: ['google_certificate_manager_dns_authorization.apex'],
      },
      { address: 'google_compute_disk.data' },
    ]);

    expect(
      billableDestroyTargets(state, [
        'google_certificate_manager_certificate.apex',
        'google_certificate_manager_dns_authorization.apex',
        'google_artifact_registry_repository.server',
      ]),
    ).toEqual({ type: 'targets', addresses: ['google_compute_disk.data'] });
  });

  it('destroys everything when nothing is kept, and never targets a data source', () => {
    const plan = billableDestroyTargets(stagingLikeState, []);
    expect(plan.type).toBe('targets');
    expect(plan.addresses).not.toContain('data.google_project.current');
    expect(plan.addresses).toHaveLength(8);
  });

  it('rejects a state that is not Terraform state', () => {
    expect(() => parseTerraformState('{"resources": [{"mode": "managed"}]}')).toThrow();
  });

  it('prints the targets for down from the pulled state on stdin', () => {
    const outcome = spawnSync(
      'npx',
      [
        'tsx',
        resolve(__dirname, '../../scripts/operations/staging/print-destroy-targets.ts'),
        'google_dns_managed_zone.main',
      ],
      {
        encoding: 'utf8',
        input: JSON.stringify({
          version: 4,
          resources: syntheticState([
            { address: 'google_dns_managed_zone.main' },
            { address: 'google_compute_disk.data' },
          ]).resources,
        }),
      },
    );

    expect(outcome.status).toBe(0);
    expect(outcome.stdout).toBe('google_compute_disk.data\n');
  });

  it('fails down, naming them, when kept resources depend on resources outside the kept list', () => {
    const outcome = spawnSync(
      'npx',
      [
        'tsx',
        resolve(__dirname, '../../scripts/operations/staging/print-destroy-targets.ts'),
        'google_secret_manager_secret.backup_key',
      ],
      {
        encoding: 'utf8',
        input: JSON.stringify({
          version: 4,
          resources: syntheticState([
            { address: 'google_kms_crypto_key.secrets' },
            {
              address: 'google_secret_manager_secret.backup_key',
              dependencies: ['google_kms_crypto_key.secrets'],
            },
          ]).resources,
        }),
      },
    );

    expect(outcome.status).toBe(1);
    expect(outcome.stdout).toBe('');
    expect(outcome.stderr).toContain(
      'kept resources depend on resources outside the kept list; add them to kept_resources or remove the dependency: google_kms_crypto_key.secrets',
    );
  });
});
