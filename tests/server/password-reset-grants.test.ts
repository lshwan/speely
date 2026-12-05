import { it, expect, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import { PasswordResetGrants } from '../../server/account/password-reset-grants';
import { passwordHash, passwordMatches } from '../../server/account/passwords';
import type * as Passwords from '../../server/account/passwords';
import { createApp } from '../../server/app';
import { deleteAccount } from '../../server/account/account-deletion';
import { foreignKeyViolations, injectStorageFailure } from './test-store';
import { addLedger, listLedgers } from '../../server/groups/service';

const passwordHashSpy = vi.hoisted(() => vi.fn<(password: string) => Promise<string>>());

vi.mock('../../server/account/passwords', async importOriginal => {
  const passwords = await importOriginal<typeof Passwords>();
  passwordHashSpy.mockImplementation(passwords.passwordHash);
  return { ...passwords, passwordHash: passwordHashSpy };
});

/** Holds the next password hash, which a reset starts only after its first authorization check, until released. */
function holdNextPasswordHash(): { hashing: Promise<void>; release: () => void } {
  const hashPassword = passwordHashSpy.getMockImplementation();
  if (!hashPassword) throw new Error('passwordHash mock has no implementation');
  let release = () => {};
  const released = new Promise<void>(resolve => {
    release = resolve;
  });
  const hashing = new Promise<void>(resolve => {
    passwordHashSpy.mockImplementationOnce(async password => {
      resolve();
      await released;
      return hashPassword(password);
    });
  });
  return { hashing, release };
}

const oldPassword = 'original-password-123!',
  newPassword = 'replacement-password-456!';

const cleanups: Array<() => Promise<unknown> | void> = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'speely-reset-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));

  const path = join(directory, 'ledger.sqlite'),
    store = await Store.openSqlite(path);

  cleanups.push(() => store.close());

  const owner = randomUUID(),
    peer = randomUUID(),
    stored = await passwordHash(oldPassword);

  for (const id of [owner, peer])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '복구 시험', stored);

  const group = (await addLedger(store, owner, '개인')).id;

  for (const [token, id] of [
    ['owner-session', owner],
    ['peer-session', peer],
  ])
    await store.db
      .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
      .run(hash(token), id, 'csrf', Date.now() + 60000);

  let now = Date.now();
  const grants = await PasswordResetGrants.create(store, () => now);

  return {
    path,
    store,
    owner,
    peer,
    group,
    stored,
    grants,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    issue: () => grants.issue(owner, now + 60000, async () => true),
  };
}

it('stores only the capability hash, preserves access on issue, and resets actual API login once without affecting peers', async () => {
  const f = await fixture(),
    { app } = await createApp({ store: f.store });

  cleanups.push(() => app.close());

  const grant = await f.issue();
  const persisted = JSON.stringify(
    await f.store.db.prepare('SELECT * FROM password_reset_grants').all(),
  );

  expect(persisted).not.toContain(grant.token);
  expect(persisted).not.toContain(f.stored);

  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get())?.n).toBe(2);
  expect(
    (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
  ).toBe(f.stored);
  expect(await f.grants.resetPassword(grant.token, newPassword)).toEqual({ ok: true });
  expect(
    (await app.inject({ url: '/api/me', headers: { cookie: 'speely_session=owner-session' } }))
      .statusCode,
  ).toBe(401);
  expect(
    (await app.inject({ url: '/api/me', headers: { cookie: 'speely_session=peer-session' } }))
      .statusCode,
  ).toBe(200);

  const login = (password: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'http://127.0.0.1:5173' },
      payload: { email: `${f.owner}@example.test`, password },
    });

  expect((await login(oldPassword)).statusCode).toBe(401);
  expect((await login(newPassword)).statusCode).toBe(200);

  await expect(f.grants.resetPassword(grant.token, 'another-password-789!')).rejects.toThrow(
    '복구 권한',
  );
  expect((await listLedgers(f.store, f.owner)).map(g => g.id)).toEqual([f.group]);
  expect(
    (await f.store.db.prepare('SELECT COUNT(*) AS n FROM password_reset_grants').get())?.n,
  ).toBe(0);
  expect(await foreignKeyViolations(f.store.db)).toEqual([]);
});

it('requires explicit synchronous authorization and valid expiry; a replacement invalidates only the previous grant', async () => {
  const f = await fixture(),
    first = await f.issue();

  await expect(f.grants.issue(f.owner, f.now() + 1000, async () => false)).rejects.toThrow(
    '복구 권한',
  );

  for (const expires of [f.now(), NaN, Infinity, f.now() + 0.5])
    await expect(f.grants.issue(f.owner, expires, async () => true)).rejects.toThrow();

  expect(
    (await f.store.db.prepare('SELECT token_hash FROM password_reset_grants').get())?.token_hash,
  ).toBe(hash(first.token));

  const replacement = await f.issue();
  await expect(f.grants.resetPassword(first.token, newPassword)).rejects.toThrow('복구 권한');

  expect(
    (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
  ).toBe(f.stored);
  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get())?.n).toBe(2);
  await expect(f.grants.resetPassword(replacement.token, newPassword)).resolves.toEqual({
    ok: true,
  });
});

it('rejects malformed tokens and invalid passwords without consuming a valid grant; expiry is rechecked after hashing', async () => {
  const f = await fixture(),
    grant = await f.issue();

  for (const token of ['bad', 'a'.repeat(64), 'F'.repeat(64)])
    await expect(f.grants.resetPassword(token, newPassword)).rejects.toThrow('복구 권한');

  await expect(f.grants.resetPassword(grant.token, 'short')).rejects.toThrow();

  const hold = holdNextPasswordHash(),
    pending = f.grants.resetPassword(grant.token, newPassword);
  await hold.hashing;
  f.advance(60000);
  hold.release();

  await expect(pending).rejects.toThrow('복구 권한');
  expect(
    (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
  ).toBe(f.stored);
  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get())?.n).toBe(2);
});

it('allows only one concurrent reset across separate database connections', async () => {
  const f = await fixture(),
    second = await Store.openSqlite(f.path);

  cleanups.push(() => second.close());

  const other = await PasswordResetGrants.create(second, f.now),
    grant = await f.issue();

  const alternatives = [newPassword, 'competing-password-789!'];

  const results = await Promise.allSettled([
    f.grants.resetPassword(grant.token, alternatives[0]),
    other.resetPassword(grant.token, alternatives[1]),
  ]);

  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  const winner = results.findIndex(r => r.status === 'fulfilled');
  expect(
    await passwordMatches(
      alternatives[winner],
      String(
        (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
      ),
    ),
  ).toBe(true);
  expect(
    (await f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get(f.owner))
      ?.n,
  ).toBe(0);
});

it('does not consume a replacement issued while a previous reset is hashing', async () => {
  const f = await fixture(),
    old = await f.issue(),
    hold = holdNextPasswordHash(),
    pending = f.grants.resetPassword(old.token, newPassword);
  await hold.hashing;
  const replacement = await f.issue();
  hold.release();

  await expect(pending).rejects.toThrow('복구 권한');
  expect(
    (await f.store.db.prepare('SELECT token_hash FROM password_reset_grants').get())?.token_hash,
  ).toBe(hash(replacement.token));
  expect(
    (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
  ).toBe(f.stored);
  await expect(f.grants.resetPassword(replacement.token, newPassword)).resolves.toEqual({
    ok: true,
  });
});

it('invalidates reset authority after password changes and cascades it on actual account deletion', async () => {
  const f = await fixture(),
    different = await passwordHash('changed-elsewhere-123!'),
    grant = await f.issue();

  const changing = holdNextPasswordHash(),
    pending = f.grants.resetPassword(grant.token, newPassword);
  await changing.hashing;
  await f.store.db.prepare('UPDATE users SET password=? WHERE id=?').run(different, f.owner);
  changing.release();
  await expect(pending).rejects.toThrow('복구 권한');
  expect(
    (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
  ).toBe(different);

  const next = await f.issue(),
    deletion = holdNextPasswordHash(),
    deleting = f.grants.resetPassword(next.token, newPassword);
  await deletion.hashing;
  await deleteAccount(f.store, f.owner);
  deletion.release();

  await expect(deleting).rejects.toThrow('복구 권한');
  expect(
    (await f.store.db.prepare('SELECT COUNT(*) AS n FROM password_reset_grants').get())?.n,
  ).toBe(0);
});

it('rolls back password, sessions and capability together on a late storage failure and permits a safe retry', async () => {
  const f = await fixture(),
    grant = await f.issue();

  const removeFailure = await injectStorageFailure(f.store.db, {
    name: 'reset_failure',
    before: 'DELETE',
    table: 'password_reset_grants',
    message: 'injected grant failure',
  });
  await expect(f.grants.resetPassword(grant.token, newPassword)).rejects.toThrow(
    'injected grant failure',
  );
  expect(
    (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
  ).toBe(f.stored);
  expect((await f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get())?.n).toBe(2);
  expect(
    (await f.store.db.prepare('SELECT token_hash FROM password_reset_grants').get())?.token_hash,
  ).toBe(hash(grant.token));

  await removeFailure();
  await expect(f.grants.resetPassword(grant.token, newPassword)).resolves.toEqual({ ok: true });
});

it('refuses grants and pending resets on a quarantined restored ledger', async () => {
  const f = await fixture(),
    grant = await f.issue(),
    hold = holdNextPasswordHash(),
    pending = f.grants.resetPassword(grant.token, newPassword);
  await hold.hashing;

  await f.store.db.exec('CREATE TABLE recovery_quarantine(reason TEXT)');

  await expect(f.issue()).rejects.toThrow('복구 권한');
  hold.release();
  await expect(pending).rejects.toThrow('복구 권한');

  expect(
    (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner))?.password,
  ).toBe(f.stored);
});
