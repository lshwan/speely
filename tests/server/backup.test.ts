import { EmailVerification } from '../../server/account/email-verification';
import { PasswordResetGrants } from '../../server/account/password-reset-grants';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { createApp } from '../../server/app';
import { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import {
  backupKey,
  createEncryptedBackup,
  createRecoveryQuarantineTable,
  restoreEncryptedBackup,
} from '../../server/backup/backup';
import type { TransactionInput } from '../../domain/contracts';
import { template } from '../../domain/templates';
import {
  confirmTransaction,
  importTransactions,
  listTransactions,
  setTransactionHidden,
} from '../../server/ledger/service';
import { createLedger, newAccountId } from './test-store';
import {
  addGroupCategory,
  createInvite,
  joinLedger,
  listGroupCategories,
} from '../../server/groups/service';
import { listDashboards, saveDashboard } from '../../server/diary/service';
import { readPatternConsent, setPatternConsent } from '../../server/account/service';

let directory: string;

const opened: Store[] = [];

const startedServers: ChildProcess[] = [];

type StartupOutcome = { code: number | null; stdout: string; stderr: string };

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'speely-backup-test-'));
});

afterEach(async () => {
  for (const server of startedServers.splice(0)) server.kill();
  for (const store of opened.splice(0)) await store.close();
  await rm(directory, { recursive: true, force: true });
});

async function store(path: string) {
  const s = await Store.openSqlite(path);
  opened.push(s);
  return s;
}

/** Runs the production entry point until it exits; a server that reports listening is stopped at once. */
async function runProductionStartup(databasePath: string): Promise<StartupOutcome> {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, NODE_ENV: 'production', SPEELY_DB: databasePath, PORT: '0' },
  });
  startedServers.push(server);
  let stdout = '';
  let stderr = '';

  server.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
    if (stdout.includes('server.listening')) server.kill();
  });
  server.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const code = await new Promise<number | null>(resolve => server.on('close', resolve));
  return { code, stdout, stderr };
}

it('backs up a live WAL database and restores ledger, aliases and authorization with old tokens revoked', async () => {
  const source = await store(join(directory, 'live.sqlite'));
  const [a, b, c] = [newAccountId(), newAccountId(), newAccountId()];

  for (const id of [a, b, c])
    await source.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '비공개이름', 'passwordhash');

  const group = await createLedger(source, a, '공유공간');

  await joinLedger(source, b, (await createInvite(source, a, group)).token);
  await setPatternConsent(source, a, true);

  await source.db
    .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
    .run(hash('oldtoken'), a, 'oldcsrf', Date.now() + 100000);
  const invite = (await createInvite(source, a, group)).token;
  const category = await addGroupCategory(
    source,
    { accountId: a, ledgerId: group },
    {
      name: 'BACKUP_PRIVATE_CATEGORY',
      baseCategory: '카페',
    },
  );

  const document = template('paper');
  document.widgets[0].query.groupCategoryId = category.id;

  const dashboard = await saveDashboard(
    source,
    { accountId: a, ledgerId: group, dashboardId: randomUUID(), revision: 0 },
    document,
  );

  const row: TransactionInput = {
    clientId: randomUUID(),
    merchant: 'BACKUP_PRIVATE_MERCHANT',
    issuer: '삼성',
    amount: 5100,
    currency: 'KRW',
    date: '2026-09-08',
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '카페',
    classification: 'confirmed',
    source: 'sms',
    sourceKey: 'a'.repeat(64),
    refundOf: null,
    groupCategoryId: category.id,
  };

  const transaction = (
    await importTransactions(source, { accountId: a, ledgerId: group, transactions: [row] })
  )[0].transaction;
  const alias = {
    ...row,
    clientId: randomUUID(),
    source: 'file' as const,
    sourceKey: 'b'.repeat(64),
  };
  await importTransactions(source, {
    accountId: a,
    ledgerId: group,
    transactions: [alias],
    resolutions: [
      {
        clientId: alias.clientId,
        action: 'same',
        target: { type: 'existing', id: transaction.id },
      },
    ],
  });

  const hidden = (
    await importTransactions(source, {
      accountId: a,
      ledgerId: group,
      transactions: [
        {
          ...row,
          clientId: randomUUID(),
          sourceKey: 'd'.repeat(64),
          amount: 900,
          classification: 'suggested',
        },
      ],
    })
  )[0].transaction;
  await setTransactionHidden(source, {
    accountId: a,
    ledgerId: group,
    transactionId: hidden.id,
    hidden: true,
  });

  const key = randomBytes(32),
    archive = join(directory, 'backup.speely'),
    restored = join(directory, 'recovered.sqlite');

  await createEncryptedBackup(join(directory, 'live.sqlite'), archive, key);
  const encrypted = await readFile(archive);
  expect(encrypted.includes(Buffer.from(row.merchant))).toBe(false);
  expect(encrypted.includes(Buffer.from(category.name))).toBe(false);
  expect((await stat(archive)).mode & 0o777).toBe(0o600);
  // Data written after the snapshot must not leak into the recovered snapshot.
  await importTransactions(source, {
    accountId: a,
    ledgerId: group,
    transactions: [{ ...row, clientId: randomUUID(), sourceKey: 'c'.repeat(64), amount: 7000 }],
  });
  expect(await restoreEncryptedBackup(archive, restored, key)).toMatchObject({
    reconciliationRequired: true,
  });
  const recovered = await store(restored);
  await expect(createApp({ store: recovered, production: true })).rejects.toThrow('quarantined');
  expect(
    await recovered.db.prepare('SELECT restored_at FROM recovery_quarantine WHERE id=1').get(),
  ).toBeDefined();
  const created = await store(join(directory, 'created.sqlite'));
  await createRecoveryQuarantineTable(created.db);
  const quarantineColumns = 'SELECT * FROM pragma_table_info(?) ORDER BY cid';
  expect(await recovered.db.prepare(quarantineColumns).all('recovery_quarantine')).toEqual(
    await created.db.prepare(quarantineColumns).all('recovery_quarantine'),
  );
  expect((await listTransactions(recovered, b, group)).map(saved => saved.id)).toEqual([
    transaction.id,
  ]);
  expect(await listGroupCategories(recovered, b, group)).toEqual([category]);
  expect(await listDashboards(recovered, a, group)).toEqual([dashboard]);
  expect(await listTransactions(recovered, a, group)).toEqual([
    { ...hidden, hidden: true },
    transaction,
  ]);
  await expect(listTransactions(recovered, c, group)).rejects.toThrow();
  await expect(
    confirmTransaction(recovered, {
      accountId: b,
      ledgerId: group,
      transactionId: transaction.id,
      revision: 1,
      category: '식비',
    }),
  ).rejects.toThrow();
  expect(
    (
      await importTransactions(recovered, {
        accountId: a,
        ledgerId: group,
        transactions: [{ ...alias, clientId: randomUUID() }],
      })
    )[0].duplicate,
  ).toBe(true);
  expect(await recovered.db.prepare('SELECT * FROM pattern_contributions').all()).toHaveLength(1);
  expect((await readPatternConsent(recovered, a)).enabled).toBe(true);
  expect(await recovered.db.prepare('SELECT * FROM sessions').all()).toHaveLength(0);
  await expect(joinLedger(recovered, c, invite)).rejects.toThrow();
  expect(await source.db.prepare('SELECT * FROM sessions').all()).toHaveLength(1);
  expect(await listTransactions(source, a, group)).toHaveLength(3);
  expect((await stat(restored)).mode & 0o777).toBe(0o600);
  expect((await readdir(directory)).some(name => name.startsWith('.speely-recovery-'))).toBe(false);
});

it('rejects altered or wrongly keyed archives and never overwrites a destination', async () => {
  const live = join(directory, 'live.sqlite');
  await store(live);

  const key = randomBytes(32),
    archive = join(directory, 'backup.speely');

  await createEncryptedBackup(live, archive, key);
  const before = await readFile(archive);
  await expect(createEncryptedBackup(live, archive, key)).rejects.toThrow();
  expect((await readFile(archive)).equals(before)).toBe(true);

  const destination = join(directory, 'existing');
  await writeFile(destination, 'keep me');

  await expect(restoreEncryptedBackup(archive, destination, key)).rejects.toThrow();
  expect(await readFile(destination, 'utf8')).toBe('keep me');
  await expect(
    restoreEncryptedBackup(archive, join(directory, 'wrong.sqlite'), randomBytes(32)),
  ).rejects.toThrow('authentication');

  const modified = Buffer.from(before);
  modified[30] ^= 1;
  await writeFile(archive, modified);

  await expect(
    restoreEncryptedBackup(archive, join(directory, 'tampered.sqlite'), key),
  ).rejects.toThrow('authentication');
  expect(
    (await readdir(directory)).filter(
      name =>
        name.includes('wrong') || name.includes('tampered') || name.startsWith('.speely-recovery-'),
    ),
  ).toEqual([]);
});

it('rejects missing and malformed key configuration', () => {
  for (const key of [undefined, '', 'short', 'z'.repeat(64)])
    expect(() => backupKey(key)).toThrow();
  expect(backupKey('ab'.repeat(32))).toHaveLength(32);
});

// Three real Node processes, 2.2-5.2 s each under CPU load.
it('runs the operator CLI and allows fresh login through the restored real API', async () => {
  const sourcePath = join(directory, 'operator.sqlite');
  const source = await store(sourcePath);

  const original = await createApp({ store: source });

  const origin = 'http://127.0.0.1:5173';
  const credentials = { email: 'restore@example.test', password: 'restore-password-123!' };

  let oldCookie = '';

  try {
    const response = await original.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin },
      payload: { ...credentials, name: '복구테스터' },
    });

    expect(response.statusCode).toBe(200);
    oldCookie = `speely_session=${response.cookies[0].value}`;
  } finally {
    await original.app.close();
  }

  const archive = join(directory, 'operator.speely'),
    destination = join(directory, 'operator-restored.sqlite');

  const env = { ...process.env, SPEELY_BACKUP_KEY: randomBytes(32).toString('hex') };
  const run = promisify(execFile);

  for (const args of [
    ['create', sourcePath, archive],
    ['restore', archive, destination],
  ]) {
    const result = await run(
      process.execPath,
      ['--import', 'tsx', 'scripts/operations/backup.ts', ...args],
      { env },
    );
    expect(JSON.parse(result.stdout).format).toBe('SPEELYB1');
    expect(result.stdout).not.toContain(env.SPEELY_BACKUP_KEY);
  }

  const recovered = await createApp({ store: await store(destination) });

  try {
    expect(
      (await recovered.app.inject({ url: '/api/me', headers: { cookie: oldCookie } })).statusCode,
    ).toBe(401);
    const login = await recovered.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin },
      payload: credentials,
    });
    expect(login.statusCode).toBe(200);
    const me = await recovered.app.inject({
      url: '/api/me',
      headers: { cookie: `speely_session=${login.cookies[0].value}` },
    });

    expect(me.statusCode).toBe(200);
    expect(me.json().groups).toHaveLength(1);

    // A successful isolated recovery login must not unlock production startup.
    const startup = await runProductionStartup(destination);

    expect(startup.stdout).not.toContain('server.listening');
    expect(startup.code).toBe(1);
    expect(startup.stderr).toContain('Restored database is quarantined');
  } finally {
    await recovered.app.close();
  }
}, 45_000);

it('keeps stale consent and membership quarantined across re-backup', async () => {
  const path = join(directory, 'privacy-live.sqlite');
  const source = await store(path);

  const owner = newAccountId(),
    member = newAccountId();

  for (const id of [owner, member])
    await source.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '복구시험', 'passwordhash');

  const group = await createLedger(source, owner, '공유');
  await joinLedger(source, member, (await createInvite(source, owner, group)).token);
  await setPatternConsent(source, owner, true);

  const archive = join(directory, 'old.speely'),
    restored = join(directory, 'old.sqlite'),
    key = randomBytes(32);

  await createEncryptedBackup(path, archive, key);
  await setPatternConsent(source, owner, false);
  await source.db.prepare('DELETE FROM members WHERE user_id=? AND group_id=?').run(member, group);
  await restoreEncryptedBackup(archive, restored, key);
  const recovered = await store(restored);
  // Prove the risk exists in the old snapshot instead of silently changing consent.
  expect((await readPatternConsent(recovered, owner)).enabled).toBe(true);
  expect(await listTransactions(recovered, member, group)).toEqual([]);
  await expect(createApp({ store: recovered, production: true })).rejects.toThrow('quarantined');
  expect((await readPatternConsent(source, owner)).enabled).toBe(false);
  await expect(listTransactions(source, member, group)).rejects.toThrow();

  const secondArchive = join(directory, 'second.speely'),
    secondRestore = join(directory, 'second.sqlite');

  await createEncryptedBackup(restored, secondArchive, key);
  await restoreEncryptedBackup(secondArchive, secondRestore, key);

  await expect(createApp({ store: await store(secondRestore), production: true })).rejects.toThrow(
    'quarantined',
  );
});

it('purges backed-up email verification and password reset capabilities while retaining quarantine', async () => {
  const path = join(directory, 'auth-live.sqlite'),
    source = await store(path),
    owner = randomUUID();

  await source.db
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run(owner, 'restore@example.test', '복원 시험', 'passwordhash');

  const proof = await EmailVerification.create(source),
    first = await proof.issue(owner, async () => true);

  await proof.confirm(owner, first.token);

  const pending = await proof.issue(owner, async () => true),
    reset = await (
      await PasswordResetGrants.create(source)
    ).issue(owner, Date.now() + 60000, () => proof.isVerified(owner));

  const archive = join(directory, 'auth.speely'),
    destination = join(directory, 'auth-restored.sqlite'),
    key = randomBytes(32);

  await createEncryptedBackup(path, archive, key);
  await restoreEncryptedBackup(archive, destination, key);

  const recovered = await store(destination);

  for (const table of ['email_verification_grants', 'password_reset_grants']) {
    expect((await recovered.db.prepare(`SELECT count(*) AS n FROM ${table}`).get())?.n).toBe(0);
    expect((await source.db.prepare(`SELECT count(*) AS n FROM ${table}`).get())?.n).toBe(1);
  }

  await expect(createApp({ store: recovered, production: true })).rejects.toThrow('quarantined');
  await expect(
    (await EmailVerification.create(recovered)).confirm(owner, pending.token),
  ).rejects.toThrow();
  await expect(
    (await PasswordResetGrants.create(recovered)).resetPassword(
      reset.token,
      'replacement-password-123!',
    ),
  ).rejects.toThrow();
});
