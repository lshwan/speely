import { DatabaseSync, backup } from 'node:sqlite';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, chmod, readFile, writeFile, stat, link, rm, open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Database } from '../../db/database';
import { hasTable } from '../../db/table-presence';

const magic = Buffer.from('SPEELYB1');

/** Plaintext snapshots live in directories with this prefix beside their destination. */
export const recoveryScratchPrefix = '.speely-recovery-';

const maxBytes = 256 * 1024 * 1024;

/** The ledger copy's quarantine table; the restore creates the same table inline in its own transaction. */
export async function createRecoveryQuarantineTable(database: Database): Promise<void> {
  await database.exec(
    'CREATE TABLE IF NOT EXISTS recovery_quarantine (id INTEGER PRIMARY KEY CHECK(id=1), restored_at TEXT NOT NULL)',
  );
}

export async function isRecoveryQuarantined(database: Database): Promise<boolean> {
  return hasTable(database, 'recovery_quarantine');
}

/** The table's presence is the quarantine, so lifting it drops the table. */
export async function liftRecoveryQuarantine(database: Database): Promise<void> {
  await database.exec('DROP TABLE recovery_quarantine');
}

export function backupKey(value: string | undefined) {
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value))
    throw new Error('SPEELY_BACKUP_KEY must contain exactly 64 hexadecimal characters.');

  return Buffer.from(value, 'hex');
}

async function boundedRead(path: string, limit = maxBytes) {
  if ((await stat(path)).size > limit) throw new Error('Backup exceeds the 256 MiB safety limit.');
  return readFile(path);
}

async function syncFile(path: string) {
  const handle = await open(path, 'r');

  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function publish(temporary: string, destination: string) {
  await chmod(temporary, 0o600);
  await syncFile(temporary);

  // Same-filesystem hard link fails if the destination exists; never overwrite a live DB.
  await link(temporary, destination);

  const directory = await open(dirname(destination), 'r');

  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

async function scratchFor(destination: string) {
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(dirname(destination), recoveryScratchPrefix));

  await chmod(directory, 0o700);
  return directory;
}

/** Publishes a new file whose name appears only with its full contents, both fsynced. */
export async function publishNewFileDurably(destination: string, contents: string): Promise<void> {
  const target = resolve(destination);
  const scratch = await scratchFor(target);

  try {
    const temporary = join(scratch, 'pending');
    await writeFile(temporary, contents, { mode: 0o600, flag: 'wx' });
    await publish(temporary, target);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function createEncryptedBackup(source: string, destination: string, key: Buffer) {
  if (key.length !== 32) throw new Error('A 32-byte backup key is required.');

  const target = resolve(destination);
  const scratch = await scratchFor(target);

  let database: DatabaseSync | undefined;

  try {
    database = new DatabaseSync(resolve(source), { readOnly: true });
    const snapshot = join(scratch, 'snapshot.sqlite');

    await backup(database, snapshot);
    database.close();
    database = undefined;

    await chmod(snapshot, 0o600);
    const plaintext = await boundedRead(snapshot);

    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(magic);

      const ciphertext = Buffer.concat([
        magic,
        iv,
        cipher.update(plaintext),
        cipher.final(),
        cipher.getAuthTag(),
      ]);

      const output = join(scratch, 'encrypted');
      await writeFile(output, ciphertext, { mode: 0o600, flag: 'wx' });

      await publish(output, target);
      return { format: 'SPEELYB1', bytes: ciphertext.length };
    } finally {
      plaintext.fill(0);
    }
  } finally {
    database?.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

function restoredTableExists(database: DatabaseSync, name: string): boolean {
  return (
    database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !==
    undefined
  );
}

export async function restoreEncryptedBackup(source: string, destination: string, key: Buffer) {
  if (key.length !== 32) throw new Error('A 32-byte backup key is required.');
  const encrypted = await boundedRead(resolve(source), maxBytes + 36);
  if (encrypted.length < 36 || !encrypted.subarray(0, 8).equals(magic))
    throw new Error('Unsupported or damaged backup.');

  const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(8, 20));
  decipher.setAAD(magic);
  decipher.setAuthTag(encrypted.subarray(-16));

  let plaintext: Buffer;

  try {
    plaintext = Buffer.concat([decipher.update(encrypted.subarray(20, -16)), decipher.final()]);
  } catch {
    throw new Error('Backup authentication failed: wrong key or damaged backup.');
  }

  const target = resolve(destination);
  let scratch: string | undefined;
  let database: DatabaseSync | undefined;

  try {
    scratch = await scratchFor(target);
    const output = join(scratch, 'restored.sqlite');

    await writeFile(output, plaintext, { mode: 0o600, flag: 'wx' });
    database = new DatabaseSync(output);
    const integrity = database.prepare('PRAGMA integrity_check').all();

    if (integrity.length !== 1 || Object.values(integrity[0])[0] !== 'ok')
      throw new Error('Restored database failed integrity verification.');

    if (database.prepare('PRAGMA foreign_key_check').all().length)
      throw new Error('Restored database contains broken references.');

    for (const name of [
      'users',
      'groups',
      'members',
      'transactions',
      'transaction_aliases',
      'dashboards',
      'consents',
      'pattern_contributions',
      'sessions',
      'invites',
    ]) {
      if (!restoredTableExists(database, name))
        throw new Error('Backup is not a compatible Speely database.');
    }

    // Recovery must not resurrect old authentication, email proof or reset tokens.
    database.exec('BEGIN IMMEDIATE');
    if (restoredTableExists(database, 'email_verification_grants'))
      database.exec('DELETE FROM email_verification_grants');
    if (restoredTableExists(database, 'password_reset_grants'))
      database.exec('DELETE FROM password_reset_grants');
    database.exec(`
      DELETE FROM sessions; DELETE FROM invites;
      CREATE TABLE IF NOT EXISTS recovery_quarantine (id INTEGER PRIMARY KEY CHECK(id=1), restored_at TEXT NOT NULL);
      INSERT OR REPLACE INTO recovery_quarantine VALUES(1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      COMMIT; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;`);

    database.close();
    database = undefined;

    await publish(output, target);
    return { format: 'SPEELYB1', authenticationReset: true, reconciliationRequired: true };
  } finally {
    plaintext.fill(0);
    database?.close();
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}
