import { createHmac, createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, lstat, readFile, unlink, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createEncryptedBackup, publishNewFileDurably, recoveryScratchPrefix } from './backup';

export const backupRetentionMs = 7 * 24 * 60 * 60_000;

export const managedBackupNamePattern = /^speely-\d{1,16}-[a-f0-9-]{36}\.backup$/;

export const backupReceiptByteLimit = 4096;

/** Where a backup of the Postgres ledger writes its plaintext SQLite copy, beside the archives. */
export const ledgerCopyScratchPrefix = '.speely-ledger-copy-';

const scratchPrefixes = Object.freeze([recoveryScratchPrefix, ledgerCopyScratchPrefix]);

export type BackupReceipt = { readonly createdAt: number; readonly sha256: string };

function signature(body: string, key: Buffer) {
  return createHmac('sha256', key)
    .update('speely-backup-retention-v1\n' + body)
    .digest('hex');
}

/** Verifies a receipt's HMAC and that it names this archive; throws on anything else. */
export function authenticateBackupReceipt(text: string, name: string, key: Buffer): BackupReceipt {
  const envelope = JSON.parse(text);

  if (
    typeof envelope.body !== 'string' ||
    typeof envelope.signature !== 'string' ||
    !/^[a-f0-9]{64}$/.test(envelope.signature)
  )
    throw Error('Envelope');

  if (
    !timingSafeEqual(
      Buffer.from(envelope.signature, 'hex'),
      Buffer.from(signature(envelope.body, key), 'hex'),
    )
  )
    throw Error('Authentication');

  const data = JSON.parse(envelope.body);

  if (
    data.version !== 1 ||
    data.name !== name ||
    !Number.isSafeInteger(data.createdAt) ||
    data.createdAt < 0 ||
    !name.startsWith(`speely-${data.createdAt}-`) ||
    typeof data.sha256 !== 'string'
  )
    throw Error('Metadata');

  return { createdAt: data.createdAt, sha256: data.sha256 };
}

async function privateDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);

  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0)
    throw Error('Managed backup directory must be a private directory (0700).');
}

export async function createManagedBackup(
  source: string,
  directory: string,
  key: Buffer,
  now = Date.now(),
) {
  if (!Number.isSafeInteger(now) || now < 0) throw Error('Invalid backup time');

  directory = resolve(directory);
  await privateDirectory(directory);

  const name = `speely-${now}-${randomUUID()}.backup`,
    file = join(directory, name);

  const result = await createEncryptedBackup(source, file, key);
  const sha256 = createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
  const body = JSON.stringify({ version: 1, name, createdAt: now, sha256 });
  // A receipt lost to a power loss leaves its archive unjudgeable, failing every later rotation.
  await publishNewFileDurably(
    file + '.json',
    JSON.stringify({ body, signature: signature(body, key) }) + '\n',
  );
  return { ...result, name, createdAt: now };
}

export async function pruneManagedBackups(
  directory: string,
  key: Buffer,
  { now = Date.now(), apply = false }: { now?: number; apply?: boolean } = {},
) {
  if (key.length !== 32 || !Number.isSafeInteger(now) || now < 0)
    throw Error('Invalid retention input');

  directory = resolve(directory);
  await privateDirectory(directory);

  const expired: string[] = [],
    removed: string[] = [],
    skipped: string[] = [];

  const entries = (await readdir(directory)).sort(),
    present = new Set(entries);

  // A crash after publishing an archive but before writing its receipt leaves
  // no authenticated creation time. Surface it; never guess expiry from its name.
  for (const name of entries)
    if (managedBackupNamePattern.test(name) && !present.has(name + '.json')) skipped.push(name);

  for (const receipt of entries) {
    if (!receipt.endsWith('.backup.json')) continue;

    const path = join(directory, receipt),
      name = receipt.slice(0, -5);

    try {
      if (!managedBackupNamePattern.test(name)) throw Error('Name');

      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > backupReceiptByteLimit)
        throw Error('Receipt');

      const data = authenticateBackupReceipt(await readFile(path, 'utf8'), name, key);

      if (data.createdAt > now || now - data.createdAt < backupRetentionMs) continue;

      const archive = join(directory, name),
        archiveInfo = await lstat(archive);

      if (
        !archiveInfo.isFile() ||
        archiveInfo.isSymbolicLink() ||
        archiveInfo.size > 256 * 1024 * 1024 + 36
      )
        throw Error('Archive');
      if (
        createHash('sha256')
          .update(await readFile(archive))
          .digest('hex') !== data.sha256
      )
        throw Error('Digest');
      expired.push(name);

      if (apply) {
        await unlink(archive);
        await unlink(path);
        removed.push(name);
      }
    } catch {
      skipped.push(name);
    }
  }

  return { retentionDays: 7, dryRun: !apply, expired, removed, skipped };
}

/**
 * Removes plaintext scratch that a killed backup left beside the archives; pruning skips dot
 * entries, so without this a copy of the ledger would outlive every retention rule. Call it before
 * a run creates its own scratch; the backup unit never runs twice at once.
 */
export async function removeStaleBackupScratch(directory: string): Promise<string[]> {
  const entries = await readdir(resolve(directory), { withFileTypes: true }).catch(
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const stale = entries
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .filter(name => scratchPrefixes.some(prefix => name.startsWith(prefix)));
  for (const name of stale)
    await rm(join(resolve(directory), name), { recursive: true, force: true });
  return stale;
}
