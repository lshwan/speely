import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { access, chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createManagedBackup } from '../../server/backup/backup-retention';
import { Store } from '../../server/store';
import {
  backupAgeCheck,
  clockSkewToleranceMs,
  integrityCheck,
  interruptDecision,
  isDrillPassed,
  repeatedInterruptMs,
  maximumBackupAgeMs,
  newestListedBackup,
  schemaVersionCheck,
  serverHealthCheck,
} from '../../scripts/operations/restore-drill/drill-judgement';
import { inDrillWorkspace } from '../../scripts/operations/restore-drill/drill-workspace';
import { verifyRestoredBackup } from '../../scripts/operations/restore-drill/verify-restore';

const now = 1_800_000_000_000;

const temporaryRoots: string[] = [];

afterEach(async () => {
  for (const root of temporaryRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

function managedName(createdAt: number): string {
  return `speely-${createdAt}-${randomUUID()}.backup`;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

describe('restore drill judgement', () => {
  it('picks the newest managed archive by its numeric time, ignoring receipts and other objects', () => {
    const older = managedName(999_999_999_999);
    const newer = managedName(1_000_000_000_000);

    expect(
      newestListedBackup([
        newer + '.json',
        older,
        'privacy-log/1-entry.json',
        newer,
        'speely-notes.backup',
      ]),
    ).toEqual({ name: newer, namedCreatedAt: 1_000_000_000_000 });
    expect(newestListedBackup(['unmanaged.backup'])).toBeUndefined();
    expect(newestListedBackup([])).toBeUndefined();
  });

  it('fails a backup older than one interval plus grace, and one dated in the future', () => {
    expect(backupAgeCheck(now - maximumBackupAgeMs, now).passed).toBe(true);
    expect(backupAgeCheck(now - maximumBackupAgeMs - 1, now)).toEqual({
      check: 'backup-age',
      passed: false,
      detail: 'newest backup is 25.0 h old; the limit is 25 h',
    });
    expect(backupAgeCheck(now + clockSkewToleranceMs, now).passed).toBe(true);
    expect(backupAgeCheck(now + clockSkewToleranceMs + 1, now)).toMatchObject({
      passed: false,
      detail: 'newest backup is dated 0.1 h in the future',
    });
  });

  it('passes integrity only on a single ok and schema only on an exact version match', () => {
    expect(integrityCheck(['ok']).passed).toBe(true);
    expect(integrityCheck([]).passed).toBe(false);
    expect(integrityCheck(['*** in database main ***', 'Page 3 is never used'])).toMatchObject({
      passed: false,
      detail: '2 integrity problem(s) reported',
    });
    expect(schemaVersionCheck(5, 5).passed).toBe(true);
    expect(schemaVersionCheck(4, 5).passed).toBe(false);
    expect(schemaVersionCheck(6, 5).passed).toBe(false);
  });

  it('aborts on the first interrupt, ignores forwarded copies and exits on a later one', () => {
    expect(interruptDecision(undefined, now)).toBe('abort');
    expect(interruptDecision(now, now + repeatedInterruptMs)).toBe('ignore');
    expect(interruptDecision(now, now + repeatedInterruptMs + 1)).toBe('exit');
  });

  it('passes the drill only when every check passed', () => {
    const healthy = serverHealthCheck(undefined);
    expect(isDrillPassed([healthy, integrityCheck(['ok'])])).toBe(true);
    expect(isDrillPassed([healthy, serverHealthCheck('exited with code 1')])).toBe(false);
    expect(isDrillPassed([])).toBe(false);
  });
});

describe('restore drill workspace', () => {
  it('erases its directory after the work returns', async () => {
    let workedIn = '';
    const { outcome, erased } = await inDrillWorkspace(async directory => {
      workedIn = directory;
      await writeFile(join(directory, 'restored.sqlite'), 'synthetic');
      return 'done';
    });

    expect(outcome).toBe('done');
    expect(erased).toBe(true);
    expect(await exists(workedIn)).toBe(false);
  });

  it('erases its directory when the work throws', async () => {
    let workedIn = '';
    await expect(
      inDrillWorkspace(async directory => {
        workedIn = directory;
        await writeFile(join(directory, 'restored.sqlite'), 'synthetic');
        throw new Error('synthetic failure');
      }),
    ).rejects.toThrow('synthetic failure');
    expect(await exists(workedIn)).toBe(false);
  });
});

describe('restoring a managed backup', () => {
  async function syntheticBackup() {
    const root = await mkdtemp(join(tmpdir(), 'speely-restore-drill-test-'));
    temporaryRoots.push(root);
    const ledgerPath = join(root, 'live.sqlite');
    const store = await Store.openSqlite(ledgerPath);

    for (const id of [randomUUID(), randomUUID()])
      await store.db
        .prepare('INSERT INTO users VALUES(?,?,?,?)')
        .run(id, `${id}@example.test`, 'SYNTHETIC_PRIVATE_NAME', 'passwordhash');
    await store.close();

    const key = randomBytes(32);
    const backups = join(root, 'backups');
    const { name } = await createManagedBackup(ledgerPath, backups, key, now - 60_000);
    const workspace = join(root, 'workspace');
    return {
      key,
      workspace,
      archivePath: join(backups, name),
      receiptPath: join(backups, `${name}.json`),
    };
  }

  it('restores, boots a server on the copy and reports only table row counts', async () => {
    const backup = await syntheticBackup();
    const report = await verifyRestoredBackup({
      ...backup,
      directory: backup.workspace,
      now,
      signal: new AbortController().signal,
    });

    expect(report.checks.map(check => [check.check, check.passed])).toEqual([
      ['backup-age', true],
      ['integrity', true],
      ['schema-version', true],
      ['server-health', true],
    ]);
    expect(report.passed).toBe(true);
    expect(report.backup.createdAt).toBe(new Date(now - 60_000).toISOString());
    expect(report.tableRowCounts).toContainEqual({ table: 'users', rows: 2 });
    expect(report.tableRowCounts).toContainEqual({ table: 'sessions', rows: 0 });
    expect(JSON.stringify(report)).not.toContain('SYNTHETIC_PRIVATE_NAME');
    expect(JSON.stringify(report)).not.toContain('example.test');
  }, 60_000);

  it('fails an old backup on age while still verifying the copy', async () => {
    const backup = await syntheticBackup();
    const report = await verifyRestoredBackup({
      ...backup,
      directory: backup.workspace,
      now: now + maximumBackupAgeMs,
      signal: new AbortController().signal,
    });

    expect(report.passed).toBe(false);
    expect(report.checks.filter(check => !check.passed).map(check => check.check)).toEqual([
      'backup-age',
    ]);
  }, 60_000);

  it('refuses a wrong key, a tampered receipt and a modified archive before restoring', async () => {
    const backup = await syntheticBackup();
    const input = { ...backup, directory: backup.workspace, now, signal: AbortSignal.abort() };

    await expect(verifyRestoredBackup({ ...input, key: randomBytes(32) })).rejects.toThrow(
      'failed authentication',
    );

    const receipt = await readFile(backup.receiptPath, 'utf8');
    await writeFile(backup.receiptPath, receipt.replace('"signature":"', '"signature":"0'));
    await expect(verifyRestoredBackup(input)).rejects.toThrow('failed authentication');

    await writeFile(backup.receiptPath, receipt);
    await writeFile(backup.archivePath, 'modified');
    await expect(verifyRestoredBackup(input)).rejects.toThrow('does not match the digest');
    expect(await exists(join(backup.workspace, 'server', 'speely.sqlite'))).toBe(false);
  });
});

describe('the restore drill entry point', () => {
  const fakeGcloud = `#!/bin/bash
case "$1 $2" in
  "storage ls") for file in "$FAKE_BUCKET"/speely-*.backup; do echo "gs://test-bucket/$(basename "$file")"; done ;;
  "storage cp") cp "$FAKE_BUCKET/$(basename "$4")" "$FAKE_BUCKET/$(basename "$5")" "$6"/ ;;
  "secrets versions") printf '%s' "$FAKE_KEY" ;;
  *) exit 9 ;;
esac
`;

  async function drillWorkspaces(temporaryDirectory: string): Promise<string[]> {
    return (await readdir(temporaryDirectory)).filter(name =>
      name.startsWith('speely-restore-drill-'),
    );
  }

  const restoredCopyTimeoutMs = 30_000;

  const drillStopTimeoutMs = 5_000;

  type DrillExit = { readonly code: number | null; readonly signal: string | null };

  function isRunning(drill: ChildProcess): boolean {
    return drill.exitCode === null && drill.signalCode === null;
  }

  /** Resolves only, so a spawn error can never become an unhandled rejection. */
  function drillExit(drill: ChildProcess): Promise<DrillExit> {
    return new Promise(resolve => {
      drill.once('exit', (code, signal) => resolve({ code, signal }));
      drill.once('error', () => resolve({ code: null, signal: null }));
    });
  }

  /** Races `promise` against a timer that is cancelled once either settles. */
  async function withinMs<Settled>(
    promise: Promise<Settled>,
    timeoutMs: number,
  ): Promise<Settled | undefined> {
    const timer = new AbortController();

    try {
      return await Promise.race([promise, delay(timeoutMs, undefined, { signal: timer.signal })]);
    } finally {
      timer.abort();
    }
  }

  async function restoredCopyAppears(
    temporaryDirectory: string,
    drill: ChildProcess,
  ): Promise<boolean> {
    const deadline = Date.now() + restoredCopyTimeoutMs;

    while (isRunning(drill) && Date.now() < deadline) {
      for (const workspace of await drillWorkspaces(temporaryDirectory))
        if (await exists(join(temporaryDirectory, workspace, 'server', 'speely.sqlite')))
          return true;
      await delay(20);
    }

    return false;
  }

  /** Two interrupts more than the repeat window apart reach process.exit, which kills the drill's server. */
  async function stopDrill(drill: ChildProcess, exited: Promise<DrillExit>): Promise<void> {
    for (const signal of ['SIGTERM', 'SIGTERM', 'SIGKILL'] as const) {
      if (!isRunning(drill)) return;
      drill.kill(signal);
      await withinMs(exited, repeatedInterruptMs + drillStopTimeoutMs);
    }
  }

  it('erases the decrypted copy when the terminal hangs up', async () => {
    const root = await mkdtemp(join(tmpdir(), 'speely-restore-drill-hangup-'));
    temporaryRoots.push(root);
    const ledgerPath = join(root, 'live.sqlite');
    await (await Store.openSqlite(ledgerPath)).close();
    const key = randomBytes(32);
    const bucket = join(root, 'bucket');
    await createManagedBackup(ledgerPath, bucket, key, Date.now() - 60_000);
    const binDirectory = join(root, 'bin');
    const temporaryDirectory = join(root, 'tmp');
    await mkdir(binDirectory);
    await mkdir(temporaryDirectory);
    await writeFile(join(binDirectory, 'gcloud'), fakeGcloud);
    await chmod(join(binDirectory, 'gcloud'), 0o700);

    const drill = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        'scripts/operations/restore-drill/restore-drill.ts',
        '--project',
        'test-project',
        '--bucket',
        'test-bucket',
      ],
      {
        env: {
          PATH: `${binDirectory}:${process.env.PATH ?? ''}`,
          HOME: process.env.HOME,
          TMPDIR: temporaryDirectory,
          FAKE_BUCKET: bucket,
          FAKE_KEY: key.toString('hex'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const exited = drillExit(drill);
    let stderr = '';
    drill.stderr.setEncoding('utf8');
    drill.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    try {
      const appeared = await restoredCopyAppears(temporaryDirectory, drill);
      expect(appeared, `the drill never restored a copy: ${stderr}`).toBe(true);
      drill.kill('SIGHUP');
      const exit = await withinMs(exited, drillStopTimeoutMs * 4);

      expect(exit, `the drill did not exit after SIGHUP: ${stderr}`).toEqual({
        code: 1,
        signal: null,
      });
      expect(JSON.parse(stderr)).toEqual({
        passed: false,
        error: 'Interrupted by SIGHUP; erasing the restored copy.',
        workspaceErased: true,
      });
      expect(await drillWorkspaces(temporaryDirectory)).toEqual([]);
      expect(stderr).not.toContain(key.toString('hex'));
    } finally {
      await stopDrill(drill, exited);
    }
  }, 60_000);
});
