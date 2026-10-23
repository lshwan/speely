import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { it, expect, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, readFile, writeFile, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../../server/store';
import {
  backupRetentionMs,
  createManagedBackup,
  pruneManagedBackups,
} from '../../server/backup/backup-retention';

const cleanup: string[] = [];

afterEach(async () => {
  for (const p of cleanup.splice(0)) await rm(p, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'speely-retention-'));
  cleanup.push(root);

  const source = join(root, 'live.sqlite'),
    store = await Store.openSqlite(source);

  await store.close();
  return {
    root,
    source,
    directory: join(root, 'backups'),
    key: randomBytes(32),
    now: 1_800_000_000_000,
  };
}

it('previews then deletes only expired authenticated backups at the seven-day boundary', async () => {
  const f = await fixture();

  const old = await createManagedBackup(f.source, f.directory, f.key, f.now - backupRetentionMs),
    recent = await createManagedBackup(f.source, f.directory, f.key, f.now - backupRetentionMs + 1);

  await writeFile(join(f.directory, 'unmanaged.backup'), 'leave me');

  const preview = await pruneManagedBackups(f.directory, f.key, { now: f.now });
  expect(preview.expired).toEqual([old.name]);
  expect(preview.removed).toEqual([]);

  const done = await pruneManagedBackups(f.directory, f.key, { now: f.now, apply: true });
  expect(done.removed).toEqual([old.name]);
  expect(await readdir(f.directory)).toEqual(
    expect.arrayContaining([recent.name, recent.name + '.json', 'unmanaged.backup']),
  );
});

it('refuses a wrong key, tampered receipts and modified archives', async () => {
  const f = await fixture(),
    old = await createManagedBackup(f.source, f.directory, f.key, f.now - backupRetentionMs);

  expect(
    (await pruneManagedBackups(f.directory, randomBytes(32), { now: f.now, apply: true })).skipped,
  ).toEqual([old.name]);

  await writeFile(join(f.directory, old.name), 'modified');
  expect(
    (await pruneManagedBackups(f.directory, f.key, { now: f.now, apply: true })).removed,
  ).toEqual([]);

  const receipt = join(f.directory, old.name + '.json');
  const envelope = JSON.parse(await readFile(receipt, 'utf8'));
  envelope.body = envelope.body.replace('"version":1', '"version":2');
  await writeFile(receipt, JSON.stringify(envelope));
  expect(
    (await pruneManagedBackups(f.directory, f.key, { now: f.now, apply: true })).skipped,
  ).toEqual([old.name]);
});

it('does not follow a symbolic link in place of a managed archive', async () => {
  const f = await fixture(),
    old = await createManagedBackup(f.source, f.directory, f.key, f.now - backupRetentionMs),
    archive = join(f.directory, old.name);

  await rm(archive);
  await symlink(f.source, archive);

  expect(
    (await pruneManagedBackups(f.directory, f.key, { now: f.now, apply: true })).removed,
  ).toEqual([]);
  expect((await readFile(f.source)).subarray(0, 6).toString()).toBe('SQLite');
});

it('reports an archive with a lost receipt without deleting it and makes CLI inspection require attention', async () => {
  const f = await fixture(),
    old = await createManagedBackup(f.source, f.directory, f.key, f.now - backupRetentionMs);

  const archive = join(f.directory, old.name),
    before = await readFile(archive);

  await rm(archive + '.json');

  for (const apply of [false, true]) {
    const result = await pruneManagedBackups(f.directory, f.key, { now: f.now, apply });

    expect(result.skipped).toEqual([old.name]);
    expect(result.expired).toEqual([]);
    expect(result.removed).toEqual([]);

    expect((await readFile(archive)).equals(before)).toBe(true);
  }

  const result = await promisify(execFile)(
    process.execPath,
    ['--import', 'tsx', 'scripts/operations/backup-retention.ts', 'inspect', f.directory],
    { env: { ...process.env, SPEELY_BACKUP_KEY: f.key.toString('hex') } },
  ).then(
    () => {
      throw Error('Expected attention exit');
    },
    error => error,
  );

  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout).skipped).toEqual([old.name]);

  expect(result.stdout).not.toContain(f.key.toString('hex'));
  expect((await readFile(archive)).equals(before)).toBe(true);
});

it('runs the managed CLI without exposing keys and leaves the source unchanged', async () => {
  const f = await fixture(),
    before = await readFile(f.source),
    run = promisify(execFile),
    env = { ...process.env, SPEELY_BACKUP_KEY: f.key.toString('hex') };

  const rotated = await run(
    process.execPath,
    ['--import', 'tsx', 'scripts/operations/backup-retention.ts', 'rotate', f.source, f.directory],
    { env },
  );

  const result = JSON.parse(rotated.stdout);
  expect(result.created.format).toBe('SPEELYB1');
  expect(result.retention.retentionDays).toBe(7);
  expect(rotated.stdout).not.toContain(env.SPEELY_BACKUP_KEY);

  const inspected = await run(
    process.execPath,
    ['--import', 'tsx', 'scripts/operations/backup-retention.ts', 'inspect', f.directory],
    { env },
  );
  expect(JSON.parse(inspected.stdout).dryRun).toBe(true);
  expect((await readFile(f.source)).equals(before)).toBe(true);
});

it('removes the plaintext scratch a killed run left before rotating, and nothing else', async () => {
  const backups = await fixture();
  const leftovers = ['.speely-recovery-AbC123', '.speely-ledger-copy-xYz789'];
  for (const name of leftovers) {
    await mkdir(join(backups.directory, name), { recursive: true, mode: 0o700 });
    await writeFile(join(backups.directory, name, 'ledger.sqlite'), 'plaintext ledger');
  }
  await mkdir(join(backups.directory, '.operator-notes'), { mode: 0o700 });

  const rotated = await promisify(execFile)(
    process.execPath,
    [
      '--import',
      'tsx',
      'scripts/operations/backup-retention.ts',
      'rotate',
      backups.source,
      backups.directory,
    ],
    { env: { ...process.env, SPEELY_BACKUP_KEY: backups.key.toString('hex') } },
  );

  expect(JSON.parse(rotated.stdout).created.removedStaleScratch.sort()).toEqual(leftovers.sort());
  const remaining = await readdir(backups.directory);
  expect(remaining.filter(name => name.startsWith('.'))).toEqual(['.operator-notes']);
  expect(remaining.filter(name => name.endsWith('.backup'))).toHaveLength(1);
});
