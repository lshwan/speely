import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Runs the design-model parts of infra/scripts/staging/up.sh under /bin/bash with gcloud and the VM
// stubbed as shell functions, so nothing reaches a cloud project.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');
const syntheticModelBytes = 'GGUF synthetic model bytes';

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type ShellOutcome = { readonly status: number | null; readonly output: string };

function runUpFunctions(
  modelPath: string,
  command: string,
  stubs: readonly string[] = [
    'gcloud() { echo "CALL gcloud $*"; }',
    'staging_ssh_script() { echo "CALL vm $*"; cat >/dev/null; }',
  ],
): ShellOutcome {
  const script = [
    'set -euo pipefail',
    'exec 2>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/up.sh"`,
    `design_model_path() { echo "${modelPath}"; }`,
    'read_staging_keys() { echo "CALL keys"; }',
    'staging_output() { echo "out-$1"; }',
    ...stubs,
    command,
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr };
}

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'speely-staging-model-'));
  temporaryRoots.push(directory);
  return directory;
}

function syntheticModel(name = 'synthetic.gguf'): string {
  const path = join(temporaryDirectory(), name);
  writeFileSync(path, syntheticModelBytes);
  return path;
}

const candidate = `registry.example/speely/server@sha256:${'a'.repeat(64)}`;

describe('staging design model', () => {
  it('copies the local model over IAP and installs it only against its own SHA-256', () => {
    const modelPath = syntheticModel();
    const checksum = createHash('sha256').update(syntheticModelBytes).digest('hex');
    const { status, output } = runUpFunctions(modelPath, 'install_design_model');
    expect(output).toContain(
      `CALL gcloud compute scp --zone out-instance_zone --tunnel-through-iap --quiet ${modelPath} out-instance_name:/tmp/synthetic.gguf`,
    );
    expect(output).toContain(`CALL vm synthetic.gguf ${checksum}`);
    expect(status).toBe(0);
  });

  it('stops before anything is created when the checkout has no model', () => {
    const { status, output } = runUpFunctions(
      '/nonexistent/.models/missing.gguf',
      `check_up_inputs ${candidate}`,
    );
    expect(output).toContain('staging: no design model at /nonexistent/.models/missing.gguf');
    expect(output).toContain('Nothing was created.');
    expect(output).not.toContain('CALL keys');
    expect(status).toBe(1);
  });

  describe('on the VM', () => {
    // The remote script runs here: the scp stub copies (or corrupts) the file into /tmp as the VM would
    // hold it, host.env points at a temporary disk, and install drops the owner, which needs root.
    function runRemoteInstall(copiedBytes: string) {
      const name = `speely-model-${randomUUID()}.gguf`;
      const modelPath = syntheticModel(name);
      const disk = temporaryDirectory();
      mkdirSync(join(disk, 'models'));
      const hostEnv = join(disk, 'host.env');
      writeFileSync(hostEnv, `DATA_MOUNT=${disk}\nAPP_UID=1000\n`);
      const copiedPath = join('/tmp', name);
      temporaryRoots.push(copiedPath);
      const outcome = runUpFunctions(modelPath, 'install_design_model', [
        `gcloud() { printf %s '${copiedBytes}' > "${copiedPath}"; }`,
        'install() { command install -m "$2" "${@: -2:1}" "${@: -1}"; }',
        'export -f install',
        `staging_ssh_script() { sed "s#/etc/speely/host.env#${hostEnv}#" | bash -s -- "$@"; }`,
      ]);
      return { ...outcome, installedPath: join(disk, 'models', name), copiedPath };
    }

    it('installs a copy whose SHA-256 matches and removes it from /tmp', () => {
      const { status, output, installedPath, copiedPath } = runRemoteInstall(syntheticModelBytes);
      expect(output).toContain('installed (sha256');
      expect(status).toBe(0);
      expect(readFileSync(installedPath, 'utf8')).toBe(syntheticModelBytes);
      expect(existsSync(copiedPath)).toBe(false);
    });

    it('refuses a corrupted copy: nothing installed, the copy deleted, up fails', () => {
      const { status, output, installedPath, copiedPath } = runRemoteInstall('GGUF corrupted');
      expect(output).toContain('the copied design model has SHA-256');
      expect(output).not.toContain('installed (sha256');
      expect(status).toBe(1);
      expect(existsSync(installedPath)).toBe(false);
      expect(existsSync(copiedPath)).toBe(false);
    });
  });
});
