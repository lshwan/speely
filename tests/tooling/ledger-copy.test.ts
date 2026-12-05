import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { Database } from '../../db/database';
import type { Transaction, TransactionInput } from '../../domain/contracts';
import { createRecoveryQuarantineTable, restoreEncryptedBackup } from '../../server/backup/backup';
import { createMailBudgetTable } from '../../server/mail/mail-budget';
import { createModelDownloadUsageTables } from '../../server/model/model-downloads';
import { Store } from '../../server/store';
import { LedgerCopyError } from '../../scripts/operations/ledger-copy/ledger-catalog';
import { copyLedger } from '../../scripts/operations/ledger-copy/copy-ledger';
import { createManagedLedgerBackup } from '../../scripts/operations/ledger-copy/postgres-backup';
import { openReadOnlySqliteDatabase } from '../../db/sqlite-database';
import {
  createPostgresTestLedger,
  openEmptyTestDatabase,
  openPostgresTestDatabase,
  postgresLedgerEnvironment,
  testDialects,
} from '../db/test-databases';
import { createLedger, ledgerSnapshot, newAccountId } from '../server/test-store';
import { importTransactions, listTransactions } from '../../server/ledger/service';
import type { AccountId, LedgerId } from '../../server/ids';
import { createInvite, joinLedger } from '../../server/groups/service';
import { saveDashboard } from '../../server/diary/service';
import { setPatternConsent } from '../../server/account/service';

const purchase = (extra: Partial<TransactionInput> = {}): TransactionInput => ({
  clientId: randomUUID(),
  merchant: '합성 카페 "따옴표" 🍰',
  issuer: '시험카드',
  amount: 4500,
  currency: 'KRW',
  date: '2026-09-09',
  time: '12:00',
  kind: 'purchase',
  installments: 1,
  category: '카페',
  classification: 'confirmed',
  source: 'manual',
  sourceKey: null,
  refundOf: null,
  ...extra,
});

/** A SQLite ledger with every kind of row: members, transactions, a dashboard, consent and lazy tables. */
async function populatedSqliteLedger(
  path = ':memory:',
): Promise<{ store: Store; owner: AccountId; group: LedgerId }> {
  const store = await Store.openSqlite(path);
  onTestFinished(() => store.close());
  const [owner, member] = [newAccountId(), newAccountId()];
  for (const [id, name] of [
    [owner, "주인 O'Neil"],
    [member, '구성원'],
  ])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, name, 'unused');

  const group = await createLedger(store, owner, '공유 가계부');
  await joinLedger(store, member, (await createInvite(store, owner, group)).token);
  await setPatternConsent(store, owner, true);
  await importTransactions(store, {
    accountId: owner,
    ledgerId: group,
    transactions: [purchase(), purchase({ amount: 12000, time: '19:30' })],
  });
  await importTransactions(store, {
    accountId: member,
    ledgerId: group,
    transactions: [purchase({ payerId: owner, consumerId: member })],
  });
  await saveDashboard(
    store,
    { accountId: owner, ledgerId: group, dashboardId: randomUUID(), revision: 0 },
    {
      version: 1,
      title: '이번 달',
      theme: 'paper',
      font: 'sans',
      widgets: [
        {
          id: randomUUID(),
          kind: 'total',
          title: '합계',
          query: {
            period: 'this-month',
            ownerId: owner,
            payerId: null,
            consumerId: member,
            category: null,
            merchant: null,
          },
          width: 'full',
          color: '#ffffff',
          rotation: 0,
          content: '',
          budget: null,
        },
      ],
    },
  );

  await createModelDownloadUsageTables(store.db);
  await store.db.prepare('INSERT INTO model_download_usage VALUES(?,?,?)').run('2026-09', 5e9, 3);
  await createMailBudgetTable(store.db);
  await store.db.prepare('INSERT INTO mail_budget VALUES(1,?,?)').run(20545, 7);
  return { store, owner, group };
}

async function emptyTarget(dialect: Database['dialect']): Promise<Database> {
  const target = await openEmptyTestDatabase(dialect);
  onTestFinished(() => target.close());
  return target;
}

/** Every table's rows, without the migration runner's own table, which only Postgres has. */
async function ledgerRows(database: Database): Promise<Record<string, string[]>> {
  const { schema_version: _version, ...rows } = await ledgerSnapshot(database);
  return rows;
}

describe.each(testDialects)('copying a SQLite ledger into %s', dialect => {
  it('copies every row and reports matching counts and hashes, leaving the source as it was', async () => {
    const { store, owner, group } = await populatedSqliteLedger();
    const target = await emptyTarget(dialect);
    const before = await ledgerRows(store.db);

    const result = await copyLedger(store.db, target);

    expect(result.quarantined).toBe(false);
    expect(Object.fromEntries(result.tables.map(table => [table.table, table.rows]))).toEqual(
      Object.fromEntries(Object.entries(before).map(([name, rows]) => [name, rows.length])),
    );
    expect(result.tables.find(table => table.table === 'transactions')?.rows).toBe(3);
    expect(await ledgerRows(target)).toEqual(before);
    expect(await ledgerRows(store.db)).toEqual(before);

    const copied = await Store.open(target);
    // Rows sharing a createdAt come back in each engine's own order.
    const byId = (transactions: readonly Transaction[]) =>
      [...transactions].sort((left, right) => left.id.localeCompare(right.id));
    expect(byId(await listTransactions(copied, owner, group))).toEqual(
      byId(await listTransactions(store, owner, group)),
    );
  });

  it('keeps a restored ledger quarantined', async () => {
    const { store } = await populatedSqliteLedger();
    await createRecoveryQuarantineTable(store.db);
    await store.db
      .prepare('INSERT INTO recovery_quarantine VALUES(1,?)')
      .run('2026-10-23T00:00:00.000Z');

    const result = await copyLedger(store.db, await emptyTarget(dialect));

    expect(result.quarantined).toBe(true);
  });

  it('refuses a target that already holds rows and leaves it untouched', async () => {
    const { store } = await populatedSqliteLedger();
    const target = await emptyTarget(dialect);
    await copyLedger(store.db, target);
    const copied = await ledgerRows(target);

    await expect(copyLedger(store.db, target)).rejects.toThrow('already holds rows');
    expect(await ledgerRows(target)).toEqual(copied);
  });

  it('rolls the whole copy back when a written row differs from the one read', async () => {
    const { store } = await populatedSqliteLedger();
    const target = await emptyTarget(dialect);
    await Store.open(target);
    await alterInsertedUserNames(target);

    await expect(copyLedger(store.db, target)).rejects.toThrow('users differs after the copy');
    for (const rows of Object.values(await ledgerRows(target))) expect(rows).toEqual([]);
  });

  it('refuses a source at another schema version', async () => {
    const { store } = await populatedSqliteLedger();
    await store.db.exec('PRAGMA user_version=3');

    await expect(copyLedger(store.db, await emptyTarget(dialect))).rejects.toThrow(
      'schema version 3',
    );
  });

  it('refuses a source table this build does not know rather than drop its rows', async () => {
    const { store } = await populatedSqliteLedger();
    await store.db.exec('CREATE TABLE stray_notes(id TEXT PRIMARY KEY)');

    await expect(copyLedger(store.db, await emptyTarget(dialect))).rejects.toThrow(
      'does not know (stray_notes)',
    );
  });
});

it.runIf(testDialects.includes('postgres'))(
  'names the table but not the value when Postgres refuses a written row',
  async () => {
    const { store } = await populatedSqliteLedger();
    await store.db.prepare('UPDATE transactions SET revision=?').run('비밀금액');
    const target = await emptyTarget('postgres');

    const refusal = copyLedger(store.db, target);

    await expect(refusal).rejects.toThrow(LedgerCopyError);
    await expect(refusal).rejects.toThrow('Writing transactions failed');
    await expect(refusal).rejects.not.toThrow(/비밀금액/);
    for (const rows of Object.values(await ledgerRows(target))) expect(rows).toEqual([]);
  },
);

it('refuses text holding a NUL character, naming only tables, columns and counts', async () => {
  const { store } = await populatedSqliteLedger();
  await store.db.prepare('UPDATE users SET name=?').run('비밀\u0000이름');
  await store.db.prepare('UPDATE groups SET name=?').run('가계\u0000부');
  const target = await emptyTarget(testDialects.at(-1) ?? 'sqlite');

  const refusal = copyLedger(store.db, target);

  await expect(refusal).rejects.toThrow(LedgerCopyError);
  await expect(refusal).rejects.toThrow(/groups\.name: 1 row\(s\)\nusers\.name: 2 row\(s\)$/);
  await expect(refusal).rejects.not.toThrow(/비밀|가계/);
  expect(await ledgerRows(target)).toEqual({});
});

/** A trigger that rewrites each inserted user's name, so the copy reads back other rows than it wrote. */
async function alterInsertedUserNames(database: Database): Promise<void> {
  if (database.dialect === 'sqlite') {
    await database.exec(
      "CREATE TRIGGER rename_user AFTER INSERT ON users BEGIN UPDATE users SET name='바뀜' WHERE id=NEW.id; END",
    );
    return;
  }
  await database.exec(
    "CREATE FUNCTION rename_user() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.name := '바뀜'; RETURN NEW; END $$; CREATE TRIGGER rename_user BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION rename_user()",
  );
}

const copyCommand = 'scripts/operations/copy-ledger-to-postgres.ts';

const retentionCommand = 'scripts/operations/backup-retention.ts';

type CommandRun = { exitCode: number; stdout: string; stderr: string };

async function runOperation(
  command: string,
  args: readonly string[],
  environment: Record<string, string>,
): Promise<CommandRun> {
  const { SPEELY_DB: _sqlite, SPEELY_DATABASE_URL: _url, ...inherited } = process.env;
  try {
    const { stdout, stderr } = await promisify(execFile)('npx', ['tsx', command, ...args], {
      env: { ...inherited, ...environment },
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    if (!(error instanceof Error) || !('stdout' in error) || !('stderr' in error)) throw error;
    const exitCode = 'code' in error && typeof error.code === 'number' ? error.code : -1;
    return { exitCode, stdout: String(error.stdout), stderr: String(error.stderr) };
  }
}

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'speely-ledger-copy-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

describe('the copy command', () => {
  it('refuses a path that is not a ledger file instead of copying an empty ledger', async () => {
    const missing = join(await temporaryDirectory(), 'missing.sqlite');

    const run = await runOperation(copyCommand, [missing], {
      SPEELY_DATABASE_URL: 'postgres://speely@127.0.0.1:1/speely',
      SPEELY_DATABASE_SCHEMA: 'ledger',
    });

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('is not a SQLite ledger file');
    expect(run.stdout).toBe('');
  });

  it('refuses to run without a Postgres target', async () => {
    const path = join(await temporaryDirectory(), 'ledger.sqlite');
    await (await Store.openSqlite(path)).close();

    const run = await runOperation(copyCommand, [path], {});

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('Name the Postgres ledger');
  });

  it.runIf(testDialects.includes('postgres'))(
    'copies a ledger file into Postgres and prints counts and hashes, never row contents',
    { timeout: 30_000 },
    async () => {
      const path = join(await temporaryDirectory(), 'ledger.sqlite');
      const { store } = await populatedSqliteLedger(path);
      const before = await ledgerRows(store.db);
      const ledger = await createPostgresTestLedger();
      const environment = postgresLedgerEnvironment(ledger);

      const run = await runOperation(copyCommand, [path], environment);

      expect(run.exitCode).toBe(0);
      const report: unknown = JSON.parse(run.stdout);
      expect(report).toMatchObject({ operation: 'copy', from: 'sqlite', to: 'postgres' });
      expect(run.stdout).not.toMatch(/O'Neil|공유 가계부|따옴표|example\.test/);
      expect(run.stdout).not.toContain(environment.SPEELY_DATABASE_PASSWORD);
      const target = await openPostgresTestDatabase(ledger);
      onTestFinished(() => target.close());
      expect(await ledgerRows(target)).toEqual(before);
    },
  );

  it.runIf(testDialects.includes('postgres'))(
    'reads a rollback-journal ledger file without changing a byte or adding a file beside it',
    { timeout: 30_000 },
    async () => {
      const directory = await temporaryDirectory();
      const path = join(directory, 'ledger.sqlite');
      const { store } = await populatedSqliteLedger(path);
      await store.db.exec('PRAGMA journal_mode=DELETE');
      const original = await readFile(path);
      const ledger = await createPostgresTestLedger();
      const environment = postgresLedgerEnvironment(ledger);

      const run = await runOperation(copyCommand, [path], environment);

      expect(run.exitCode).toBe(0);
      expect(await readdir(directory)).toEqual(['ledger.sqlite']);
      expect((await readFile(path)).equals(original)).toBe(true);
    },
  );
});

/** A Postgres ledger holding every kind of row, made by the copy tested above. */
async function populatedPostgresLedger(): Promise<{
  database: Database;
  environment: Record<string, string>;
}> {
  const { store } = await populatedSqliteLedger();
  const ledger = await createPostgresTestLedger();
  const database = await openPostgresTestDatabase(ledger);
  onTestFinished(() => database.close());
  await copyLedger(store.db, database);
  return { database, environment: postgresLedgerEnvironment(ledger) };
}

/** What a restore keeps of a ledger: it drops sign-ins and invites and adds the quarantine. */
async function restorableRows(database: Database): Promise<Record<string, string[]>> {
  const {
    sessions: _sessions,
    invites: _invites,
    recovery_quarantine: _quarantine,
    ...rows
  } = await ledgerRows(database);
  return rows;
}

describe.runIf(testDialects.includes('postgres'))('backing up a Postgres ledger', () => {
  it('seals every table into one archive that restores to the same rows', async () => {
    const { database } = await populatedPostgresLedger();
    const directory = join(await temporaryDirectory(), 'backups');
    const key = randomBytes(32);

    const backup = await createManagedLedgerBackup(database, directory, key);

    expect(backup.format).toBe('SPEELYB1');
    expect((await readdir(directory)).sort()).toEqual([backup.name, `${backup.name}.json`]);
    const restoredPath = join(directory, '..', 'restored.sqlite');
    await restoreEncryptedBackup(join(directory, backup.name), restoredPath, key);
    const restored = openReadOnlySqliteDatabase(restoredPath);
    onTestFinished(() => restored.close());
    expect(await restorableRows(restored)).toEqual(await restorableRows(database));
  });

  it('removes the plaintext copy a killed backup left behind', async () => {
    const { database } = await populatedPostgresLedger();
    const directory = join(await temporaryDirectory(), 'backups');
    const leftover = join(directory, '.speely-ledger-copy-AbC123');
    await mkdir(leftover, { recursive: true, mode: 0o700 });
    await writeFile(join(leftover, 'ledger.sqlite'), 'plaintext ledger');

    const backup = await createManagedLedgerBackup(database, directory, randomBytes(32));

    expect(backup.removedStaleScratch).toEqual(['.speely-ledger-copy-AbC123']);
    expect((await readdir(directory)).sort()).toEqual([backup.name, `${backup.name}.json`]);
  });

  it('publishes nothing when the copy fails', async () => {
    const { database } = await populatedPostgresLedger();
    await database.exec('CREATE TABLE stray_notes(id TEXT PRIMARY KEY)');
    const directory = join(await temporaryDirectory(), 'backups');

    await expect(createManagedLedgerBackup(database, directory, randomBytes(32))).rejects.toThrow(
      'does not know (stray_notes)',
    );
    expect(await readdir(directory)).toEqual([]);
  });

  it(
    'runs nightly from the environment without printing the key, the password or a row',
    { timeout: 30_000 },
    async () => {
      const { environment } = await populatedPostgresLedger();
      const directory = join(await temporaryDirectory(), 'backups');
      const backupKey = randomBytes(32).toString('hex');

      const run = await runOperation(retentionCommand, ['rotate-postgres', directory], {
        ...environment,
        SPEELY_BACKUP_KEY: backupKey,
      });

      expect(run.exitCode).toBe(0);
      expect(JSON.parse(run.stdout)).toMatchObject({
        created: { format: 'SPEELYB1', copied: { quarantined: false } },
        retention: { removed: [], skipped: [] },
      });
      for (const secret of [backupKey, environment.SPEELY_DATABASE_PASSWORD])
        expect(run.stdout + run.stderr).not.toContain(secret);
      expect(run.stdout).not.toMatch(/O'Neil|공유 가계부|따옴표|example\.test/);
      expect(await readdir(directory)).toHaveLength(2);
    },
  );

  it(
    "prints the backup module's own refusal in full rather than reducing it to its class",
    { timeout: 30_000 },
    async () => {
      const { environment } = await populatedPostgresLedger();
      const directory = join(await temporaryDirectory(), 'backups');
      await mkdir(directory, { mode: 0o755 });

      const run = await runOperation(retentionCommand, ['rotate-postgres', directory], {
        ...environment,
        SPEELY_BACKUP_KEY: randomBytes(32).toString('hex'),
      });

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain('must be a private directory (0700)');
      expect(await readdir(directory)).toEqual([]);
    },
  );

  it(
    'reports a refused sign-in by its SQLSTATE and uploads nothing',
    { timeout: 30_000 },
    async () => {
      const { environment } = await populatedPostgresLedger();
      const directory = join(await temporaryDirectory(), 'backups');
      const wrongPassword = `wrong-${randomUUID()}`;

      const run = await runOperation(retentionCommand, ['rotate-postgres', directory], {
        ...environment,
        SPEELY_DATABASE_PASSWORD: wrongPassword,
        SPEELY_BACKUP_KEY: randomBytes(32).toString('hex'),
      });

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toMatch(/The Postgres backup failed \(\w+ 28P01\)/);
      expect(run.stderr).not.toContain(wrongPassword);
      expect(run.stdout).toBe('');
      expect(await readdir(directory).catch(() => [])).toEqual([]);
    },
  );
});
