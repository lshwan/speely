import { it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import { PasswordResetGrants } from '../../server/account/password-reset-grants';
import { passwordHash, passwordMatches } from '../../server/account/passwords';
import { createApp } from '../../server/app';
import { deleteAccount } from '../../server/account/account-deletion';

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
    store = new Store(path);

  cleanups.push(() => store.close());

  const owner = randomUUID(),
    peer = randomUUID(),
    stored = await passwordHash(oldPassword);

  for (const id of [owner, peer])
    store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, '복구 시험', stored);

  const group = store.createGroup(owner, '개인').id;

  for (const [token, id] of [
    ['owner-session', owner],
    ['peer-session', peer],
  ])
    store.db
      .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
      .run(hash(token), id, 'csrf', Date.now() + 60000);

  let now = Date.now();
  const grants = new PasswordResetGrants(store, () => now);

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
    issue: () => grants.issue(owner, now + 60000, () => true),
  };
}

it('stores only the capability hash, preserves access on issue, and resets actual API login once without affecting peers', async () => {
  const f = await fixture(),
    { app } = await createApp({ store: f.store });

  cleanups.push(() => app.close());

  const grant = f.issue();
  const persisted = JSON.stringify(f.store.db.prepare('SELECT * FROM password_reset_grants').all());

  expect(persisted).not.toContain(grant.token);
  expect(persisted).not.toContain(f.stored);

  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n).toBe(2);
  expect(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password).toBe(
    f.stored,
  );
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
  expect(f.store.groups(f.owner).map(g => g.id)).toEqual([f.group]);
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM password_reset_grants').get()?.n).toBe(0);
  expect(f.store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('requires explicit synchronous authorization and valid expiry; a replacement invalidates only the previous grant', async () => {
  const f = await fixture(),
    first = f.issue();

  expect(() => f.grants.issue(f.owner, f.now() + 1000, () => false)).toThrow('복구 권한');

  for (const expires of [f.now(), NaN, Infinity, f.now() + 0.5])
    expect(() => f.grants.issue(f.owner, expires, () => true)).toThrow();

  expect(f.store.db.prepare('SELECT token_hash FROM password_reset_grants').get()?.token_hash).toBe(
    hash(first.token),
  );

  const replacement = f.issue();
  await expect(f.grants.resetPassword(first.token, newPassword)).rejects.toThrow('복구 권한');

  expect(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password).toBe(
    f.stored,
  );
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n).toBe(2);
  await expect(f.grants.resetPassword(replacement.token, newPassword)).resolves.toEqual({
    ok: true,
  });
});

it('rejects malformed tokens and invalid passwords without consuming a valid grant; expiry is rechecked after hashing', async () => {
  const f = await fixture(),
    grant = f.issue();

  for (const token of ['bad', 'a'.repeat(64), 'F'.repeat(64)])
    await expect(f.grants.resetPassword(token, newPassword)).rejects.toThrow('복구 권한');

  await expect(f.grants.resetPassword(grant.token, 'short')).rejects.toThrow();

  const pending = f.grants.resetPassword(grant.token, newPassword);
  f.advance(60000);

  await expect(pending).rejects.toThrow('복구 권한');
  expect(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password).toBe(
    f.stored,
  );
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n).toBe(2);
});

it('allows only one concurrent reset across separate database connections', async () => {
  const f = await fixture(),
    second = new Store(f.path);

  cleanups.push(() => second.close());

  const other = new PasswordResetGrants(second, f.now),
    grant = f.issue();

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
      String(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password),
    ),
  ).toBe(true);
  expect(
    f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get(f.owner)?.n,
  ).toBe(0);
});

it('does not consume a replacement issued while a previous reset is hashing', async () => {
  const f = await fixture(),
    old = f.issue(),
    pending = f.grants.resetPassword(old.token, newPassword),
    replacement = f.issue();

  await expect(pending).rejects.toThrow('복구 권한');
  expect(f.store.db.prepare('SELECT token_hash FROM password_reset_grants').get()?.token_hash).toBe(
    hash(replacement.token),
  );
  expect(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password).toBe(
    f.stored,
  );
  await expect(f.grants.resetPassword(replacement.token, newPassword)).resolves.toEqual({
    ok: true,
  });
});

it('invalidates reset authority after password changes and cascades it on actual account deletion', async () => {
  const f = await fixture(),
    different = await passwordHash('changed-elsewhere-123!'),
    grant = f.issue();

  const pending = f.grants.resetPassword(grant.token, newPassword);
  f.store.db.prepare('UPDATE users SET password=? WHERE id=?').run(different, f.owner);
  await expect(pending).rejects.toThrow('복구 권한');
  expect(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password).toBe(
    different,
  );

  const next = f.issue(),
    deleting = f.grants.resetPassword(next.token, newPassword);

  deleteAccount(f.store, f.owner);

  await expect(deleting).rejects.toThrow('복구 권한');
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM password_reset_grants').get()?.n).toBe(0);
});

it('rolls back password, sessions and capability together on a late storage failure and permits a safe retry', async () => {
  const f = await fixture(),
    grant = f.issue();

  f.store.db.exec(
    "CREATE TRIGGER reset_failure BEFORE DELETE ON password_reset_grants BEGIN SELECT RAISE(ABORT,'injected grant failure'); END",
  );
  await expect(f.grants.resetPassword(grant.token, newPassword)).rejects.toThrow(
    'injected grant failure',
  );
  expect(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password).toBe(
    f.stored,
  );
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n).toBe(2);
  expect(f.store.db.prepare('SELECT token_hash FROM password_reset_grants').get()?.token_hash).toBe(
    hash(grant.token),
  );

  f.store.db.exec('DROP TRIGGER reset_failure');
  await expect(f.grants.resetPassword(grant.token, newPassword)).resolves.toEqual({ ok: true });
});

it('refuses grants and pending resets on a quarantined restored ledger', async () => {
  const f = await fixture(),
    grant = f.issue(),
    pending = f.grants.resetPassword(grant.token, newPassword);

  f.store.db.exec('CREATE TABLE recovery_quarantine(reason TEXT)');

  expect(() => f.issue()).toThrow('복구 권한');
  await expect(pending).rejects.toThrow('복구 권한');

  expect(f.store.db.prepare('SELECT password FROM users WHERE id=?').get(f.owner)?.password).toBe(
    f.stored,
  );
});
