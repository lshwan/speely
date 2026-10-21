import { EmailVerification } from '../../server/account/email-verification';
import { PasswordResetGrants } from '../../server/account/password-reset-grants';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createApp } from '../../server/app';
import { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import {
  backupKey,
  createEncryptedBackup,
  restoreEncryptedBackup,
} from '../../server/backup/backup';
import type { TransactionInput } from '../../domain/contracts';
import { template } from '../../domain/templates';

let directory: string;

const opened: Store[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'speely-backup-test-'));
});

afterEach(async () => {
  for (const store of opened.splice(0)) store.close();
  await rm(directory, { recursive: true, force: true });
});

function store(path: string) {
  const s = new Store(path);
  opened.push(s);
  return s;
}

it('backs up a live WAL database and restores ledger, aliases and authorization with old tokens revoked', async () => {
  const source = store(join(directory, 'live.sqlite'));
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];

  for (const id of [a, b, c])
    source.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '비공개이름', 'passwordhash');

  const group = source.createGroup(a, '공유공간').id;

  source.join(b, source.invite(a, group).token);
  source.setConsent(a, true);

  source.db
    .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
    .run(hash('oldtoken'), a, 'oldcsrf', Date.now() + 100000);
  const invite = source.invite(a, group).token;
  const category = source.addGroupCategory(a, group, {
    name: 'BACKUP_PRIVATE_CATEGORY',
    baseCategory: '카페',
  });

  const document = template('paper');
  document.widgets[0].query.groupCategoryId = category.id;

  const dashboard = source.saveDashboard(a, group, randomUUID(), 0, document);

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

  const transaction = source.import(a, group, [row])[0].transaction;
  const alias = {
    ...row,
    clientId: randomUUID(),
    source: 'file' as const,
    sourceKey: 'b'.repeat(64),
  };
  source.import(
    a,
    group,
    [alias],
    [
      {
        clientId: alias.clientId,
        action: 'same',
        target: { type: 'existing', id: transaction.id },
      },
    ],
  );

  const key = randomBytes(32),
    archive = join(directory, 'backup.speely'),
    restored = join(directory, 'recovered.sqlite');

  await createEncryptedBackup(join(directory, 'live.sqlite'), archive, key);
  const encrypted = await readFile(archive);
  expect(encrypted.includes(Buffer.from(row.merchant))).toBe(false);
  expect(encrypted.includes(Buffer.from(category.name))).toBe(false);
  expect((await stat(archive)).mode & 0o777).toBe(0o600);
  // Data written after the snapshot must not leak into the recovered snapshot.
  source.import(a, group, [
    { ...row, clientId: randomUUID(), sourceKey: 'c'.repeat(64), amount: 7000 },
  ]);
  expect(await restoreEncryptedBackup(archive, restored, key)).toMatchObject({
    reconciliationRequired: true,
  });
  const recovered = store(restored);
  await expect(createApp({ store: recovered, production: true })).rejects.toThrow('quarantined');
  expect(
    recovered.db.prepare('SELECT restored_at FROM recovery_quarantine WHERE id=1').get(),
  ).toBeDefined();
  expect(recovered.transactions(b, group)).toHaveLength(1);
  expect(recovered.groupCategories(b, group)).toEqual([category]);
  expect(recovered.dashboards(a, group)).toEqual([dashboard]);
  expect(recovered.transactions(a, group)[0]).toEqual(transaction);
  expect(() => recovered.transactions(c, group)).toThrow();
  expect(() => recovered.confirm(b, group, transaction.id, 1, '식비')).toThrow();
  expect(recovered.import(a, group, [{ ...alias, clientId: randomUUID() }])[0].duplicate).toBe(
    true,
  );
  expect(recovered.db.prepare('SELECT * FROM pattern_contributions').all()).toHaveLength(1);
  expect(recovered.consent(a).enabled).toBe(true);
  expect(recovered.db.prepare('SELECT * FROM sessions').all()).toHaveLength(0);
  expect(() => recovered.join(c, invite)).toThrow();
  expect(source.db.prepare('SELECT * FROM sessions').all()).toHaveLength(1);
  expect(source.transactions(a, group)).toHaveLength(2);
  expect((await stat(restored)).mode & 0o777).toBe(0o600);
  expect((await readdir(directory)).some(name => name.startsWith('.speely-recovery-'))).toBe(false);
});

it('rejects altered or wrongly keyed archives and never overwrites a destination', async () => {
  const live = join(directory, 'live.sqlite');
  store(live);

  const key = randomBytes(32),
    archive = join(directory, 'backup.speely');

  await createEncryptedBackup(live, archive, key);
  const before = await readFile(archive);
  await expect(createEncryptedBackup(live, archive, key)).rejects.toThrow();
  expect(await readFile(archive)).toEqual(before);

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

it('runs the operator CLI and allows fresh login through the restored real API', async () => {
  const sourcePath = join(directory, 'operator.sqlite');
  const source = store(sourcePath);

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

  const recovered = await createApp({ store: store(destination) });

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
    let failure: { code?: number; stdout?: string; stderr?: string } | undefined;

    try {
      await run(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
        env: { ...process.env, NODE_ENV: 'production', SPEELY_DB: destination, PORT: '0' },
        timeout: 10000,
      });
    } catch (error) {
      failure = error as typeof failure;
    }

    expect(failure?.code).toBe(1);
    expect(failure?.stderr).toContain('Restored database is quarantined');
    expect(failure?.stdout).not.toContain('server.listening');
  } finally {
    await recovered.app.close();
  }
});

it('keeps stale consent and membership quarantined across re-backup', async () => {
  const path = join(directory, 'privacy-live.sqlite');
  const source = store(path);

  const owner = randomUUID(),
    member = randomUUID();

  for (const id of [owner, member])
    source.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '복구시험', 'passwordhash');

  const group = source.createGroup(owner, '공유').id;
  source.join(member, source.invite(owner, group).token);
  source.setConsent(owner, true);

  const archive = join(directory, 'old.speely'),
    restored = join(directory, 'old.sqlite'),
    key = randomBytes(32);

  await createEncryptedBackup(path, archive, key);
  source.setConsent(owner, false);
  source.db.prepare('DELETE FROM members WHERE user_id=? AND group_id=?').run(member, group);
  await restoreEncryptedBackup(archive, restored, key);
  const recovered = store(restored);
  // Prove the risk exists in the old snapshot instead of silently changing consent.
  expect(recovered.consent(owner).enabled).toBe(true);
  expect(recovered.transactions(member, group)).toEqual([]);
  await expect(createApp({ store: recovered, production: true })).rejects.toThrow('quarantined');
  expect(source.consent(owner).enabled).toBe(false);
  expect(() => source.transactions(member, group)).toThrow();

  const secondArchive = join(directory, 'second.speely'),
    secondRestore = join(directory, 'second.sqlite');

  await createEncryptedBackup(restored, secondArchive, key);
  await restoreEncryptedBackup(secondArchive, secondRestore, key);

  await expect(createApp({ store: store(secondRestore), production: true })).rejects.toThrow(
    'quarantined',
  );
});

it('purges backed-up email verification and password reset capabilities while retaining quarantine', async () => {
  const path = join(directory, 'auth-live.sqlite'),
    source = store(path),
    owner = randomUUID();

  source.db
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run(owner, 'restore@example.test', '복원 시험', 'passwordhash');

  const proof = new EmailVerification(source),
    first = proof.issue(owner, () => true);

  proof.confirm(owner, first.token);

  const pending = proof.issue(owner, () => true),
    reset = new PasswordResetGrants(source).issue(owner, Date.now() + 60000, () =>
      proof.isVerified(owner),
    );

  const archive = join(directory, 'auth.speely'),
    destination = join(directory, 'auth-restored.sqlite'),
    key = randomBytes(32);

  await createEncryptedBackup(path, archive, key);
  await restoreEncryptedBackup(archive, destination, key);

  const recovered = store(destination);

  for (const table of ['email_verification_grants', 'password_reset_grants']) {
    expect(recovered.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n).toBe(0);
    expect(source.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n).toBe(1);
  }

  await expect(createApp({ store: recovered, production: true })).rejects.toThrow('quarantined');
  expect(() => new EmailVerification(recovered).confirm(owner, pending.token)).toThrow();
  await expect(
    new PasswordResetGrants(recovered).resetPassword(reset.token, 'replacement-password-123!'),
  ).rejects.toThrow();
});
