import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Runs the staging SSH helpers of infra/scripts/staging/common.sh under /bin/bash with gcloud stubbed as
// a shell function that answers each call from a scripted list, so nothing reaches a cloud project.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// What gcloud compute ssh printed when IAP never opened the tunnel (staging run on dev a62556c).
const neverConnected = [
  `echo "ERROR: [0] Error during local connection to [stdin]: Error while connecting [4047: 'Failed to lookup instance']." >&2`,
  'echo "Connection closed by UNKNOWN port 65535" >&2',
  'echo "ERROR: (gcloud.compute.ssh) [/usr/bin/ssh] exited with return code [255]." >&2',
  'return 255',
].join('; ');

const commandFailed = 'echo "Job for speely-backup.service failed." >&2; return 1';

// ssh's own status for a session the network dropped after the command may have started.
const droppedMidCommand = [
  'echo "ERROR: [0] Error during local connection to [stdin]: Unexpected error while reconnecting. Check logs for more details." >&2',
  'echo "Connection to UNKNOWN port 65535 closed by remote host." >&2',
  'return 255',
].join('; ');

const answered = 'echo "remote answer"';

type HelperOutcome = {
  readonly status: number | null;
  readonly output: string;
  readonly calls: readonly string[];
};

function runHelper(answers: readonly string[], command: string): HelperOutcome {
  const root = mkdtempSync(join(tmpdir(), 'speely-staging-iap-'));
  temporaryRoots.push(root);
  const callLog = join(root, 'calls');
  const cases = answers.map((answer, index) => `    ${index + 1}) ${answer} ;;`);
  const script = [
    'set -euo pipefail',
    `source "${stagingScripts}/common.sh"`,
    'iap_connect_retry_delay_seconds=0',
    'staging_output() { echo "out-$1"; }',
    'gcloud() {',
    `  echo "$* <<< $(cat | tr '\\n' '|')" >>"${callLog}"`,
    `  case "$(grep -c . "${callLog}")" in`,
    ...cases,
    '    *) echo "unexpected gcloud call" >&2; return 99 ;;',
    '  esac',
    '}',
    command,
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  let callText = '';
  try {
    callText = readFileSync(callLog, 'utf8');
  } catch {
    // gcloud was never called.
  }
  return {
    status: outcome.status,
    output: outcome.stdout + outcome.stderr,
    calls: callText.split('\n').filter(line => line !== ''),
  };
}

describe('staging SSH over IAP', () => {
  it('sends the command again when the IAP tunnel never connected, printing each retry', () => {
    const { status, output, calls } = runHelper(
      [neverConnected, neverConnected, answered],
      'answer="$(staging_ssh "sudo systemctl start speely-backup.service")"; echo "captured: $answer"',
    );
    expect(status).toBe(0);
    expect(calls).toEqual(
      Array(3).fill(
        'compute ssh out-instance_name --zone out-instance_zone --tunnel-through-iap --quiet --command sudo systemctl start speely-backup.service <<< ',
      ),
    );
    expect(output).toContain(
      'staging: the IAP tunnel never connected, so gcloud compute ssh never started (attempt 1 of 4); sending it again in 0s',
    );
    expect(output).toContain('(attempt 2 of 4)');
    expect(output).toContain('captured: remote answer\n');
  });

  it('never resends a command that ran and failed', () => {
    const { status, output, calls } = runHelper(
      [commandFailed, answered],
      'staging_ssh "sudo systemctl start speely-backup.service" || echo "status $?"',
    );
    expect(calls).toHaveLength(1);
    expect(output).toContain('status 1');
    expect(output).not.toContain('sending it again');
    expect(status).toBe(0);
  });

  it('never resends a command whose session dropped after the tunnel connected', () => {
    const { output, calls } = runHelper(
      [droppedMidCommand, answered],
      'staging_ssh "sudo systemctl start speely-backup.service" || echo "status $?"',
    );
    expect(calls).toHaveLength(1);
    expect(output).toContain('status 255');
    expect(output).not.toContain('sending it again');
  });

  it('gives up after the bounded number of attempts', () => {
    const { output, calls } = runHelper(
      Array(5).fill(neverConnected),
      'staging_database_ssh "systemctl is-active speely-database.service" || echo "status $?"',
    );
    expect(calls).toHaveLength(4);
    expect(output).toContain('(attempt 3 of 4)');
    expect(output).not.toContain('(attempt 4 of 4)');
    expect(output).toContain('status 255');
  });

  it('resends a stdin script whole, even when the failed attempt read it', () => {
    const { status, calls } = runHelper(
      [neverConnected, answered],
      "printf 'set -euo pipefail\\necho migrated\\n' | staging_ssh_script one two",
    );
    expect(status).toBe(0);
    expect(calls).toEqual(
      Array(2).fill(
        'compute ssh out-instance_name --zone out-instance_zone --tunnel-through-iap --quiet --command sudo bash -s -- one two <<< set -euo pipefail|echo migrated|',
      ),
    );
  });

  it('retries an scp of the design model the same way', () => {
    const { status, calls } = runHelper(
      [neverConnected, answered],
      'staging_gcloud_over_iap /dev/null scp --zone z --tunnel-through-iap --quiet model.gguf vm:/upload/model.gguf',
    );
    expect(status).toBe(0);
    expect(calls).toHaveLength(2);
  });
});
