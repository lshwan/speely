import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { backupKey } from '../../../server/backup/backup';

const execFileAsync = promisify(execFile);

const listingByteLimit = 16 * 1024 * 1024;

const backupKeySecret = 'backup-key';

export type ProductionTarget = { readonly project: string; readonly bucket: string };

export type DownloadedBackup = { readonly archivePath: string; readonly receiptPath: string };

export type DownloadRequest = {
  readonly target: ProductionTarget;
  readonly name: string;
  readonly directory: string;
  readonly signal: AbortSignal;
};

export class ProductionBackupError extends Error {}

function gcloudFailure(action: string, error: unknown): ProductionBackupError {
  const stderr =
    typeof error === 'object' && error !== null && 'stderr' in error ? String(error.stderr) : '';
  return new ProductionBackupError(`${action} failed: ${stderr.trim() || 'gcloud did not run'}`);
}

/** Object names of the archives at the bucket root; read-only. */
export async function listBackupObjectNames(
  target: ProductionTarget,
  signal: AbortSignal,
): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync(
      'gcloud',
      ['storage', 'ls', `gs://${target.bucket}/speely-*.backup`, `--project=${target.project}`],
      { signal, maxBuffer: listingByteLimit },
    );
    return stdout
      .split('\n')
      .map(line => line.trim().replace(`gs://${target.bucket}/`, ''))
      .filter(name => name !== '');
  } catch (error) {
    signal.throwIfAborted();
    throw gcloudFailure(`Listing gs://${target.bucket}`, error);
  }
}

/** Copies one archive and its receipt into `directory`; read-only toward the bucket. */
export async function downloadBackup({
  target,
  name,
  directory,
  signal,
}: DownloadRequest): Promise<DownloadedBackup> {
  const archivePath = join(directory, name);
  const receiptPath = `${archivePath}.json`;

  try {
    await execFileAsync(
      'gcloud',
      [
        'storage',
        'cp',
        '--no-clobber',
        `gs://${target.bucket}/${name}`,
        `gs://${target.bucket}/${name}.json`,
        directory,
        `--project=${target.project}`,
      ],
      { signal },
    );
  } catch (error) {
    signal.throwIfAborted();
    throw gcloudFailure(`Downloading ${name}`, error);
  }

  return { archivePath, receiptPath };
}

/**
 * The backup key from SPEELY_BACKUP_KEY when the operator set it, otherwise from Secret Manager.
 * The key never reaches stdout, stderr, an argument list or a file.
 */
export async function readBackupKey(
  target: ProductionTarget,
  environmentKey: string | undefined,
  signal: AbortSignal,
): Promise<Buffer> {
  if (environmentKey !== undefined) return backupKey(environmentKey);

  let secret: string;

  try {
    ({ stdout: secret } = await execFileAsync(
      'gcloud',
      [
        'secrets',
        'versions',
        'access',
        'latest',
        `--secret=${backupKeySecret}`,
        `--project=${target.project}`,
      ],
      { signal },
    ));
  } catch (error) {
    signal.throwIfAborted();
    throw gcloudFailure(`Reading the ${backupKeySecret} secret`, error);
  }

  return backupKey(secret.trim());
}
