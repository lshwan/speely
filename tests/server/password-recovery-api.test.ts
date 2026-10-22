import { it, expect, afterEach, vi } from 'vitest';
import { createApp } from '../../server/app';
import { Store } from '../../server/store';
import { EmailVerification } from '../../server/account/email-verification';
import type { RecoveryMailDelivery } from '../../server/account/password-recovery-api';
import type * as Passwords from '../../server/account/passwords';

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

const origin = 'http://127.0.0.1:5173',
  password = 'original-password-123!',
  next = 'replacement-password-456!';

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

async function fixture(delivery?: RecoveryMailDelivery) {
  const store = await Store.openSqlite(),
    { app } = await createApp({ store, recoveryMail: delivery });

  cleanup.push(async () => {
    await app.close();
    await store.close();
  });

  const register = async (name: string) => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin },
      payload: { name, email: name + '@example.test', password },
    });

    expect(r.statusCode).toBe(200);
    return { id: r.json().user.id, cookie: r.cookies.map(c => `${c.name}=${c.value}`).join('; ') };
  };

  const request = (email: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/recovery/request',
      headers: { origin },
      payload: { email },
    });
  const confirm = (token: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/recovery/confirm',
      headers: { origin },
      payload: { token, newPassword: next },
    });

  const verify = async (id: string) => {
    const proof = await EmailVerification.create(store),
      grant = await proof.issue(id, async () => true);

    await proof.confirm(id, grant.token);
  };

  return { app, store, register, request, confirm, verify };
}

it('requires configuration and preserves the origin boundary for logged-out recovery', async () => {
  const f = await fixture();
  expect((await f.request('absent@example.test')).statusCode).toBe(503);

  const r = await f.app.inject({
    method: 'POST',
    url: '/api/auth/recovery/request',
    headers: { origin: 'https://evil.example' },
    payload: { email: 'absent@example.test' },
  });

  expect(r.statusCode).toBe(403);
});

it('only delivers to verified accounts, consumes once and revokes existing sessions without auto-login', async () => {
  const mail: Array<{ to: string; token: string; expiresAt: number }> = [],
    f = await fixture({
      sendPasswordReset: async m => {
        mail.push(m);
      },
    });

  const owner = await f.register('owner'),
    peer = await f.register('peer');

  await f.verify(owner.id);

  const absent = await f.request('absent@example.test'),
    unverified = await f.request('peer@example.test'),
    sent = await f.request('OWNER@example.test');

  expect(absent.statusCode).toBe(200);
  expect(sent.body).toBe(absent.body);
  expect(sent.body).toBe(unverified.body);
  expect(mail).toHaveLength(1);
  expect(mail[0].to).toBe('owner@example.test');
  expect(sent.body).not.toContain(mail[0].token);

  expect(
    (await f.app.inject({ url: '/api/auth/recovery/confirm', headers: { origin } })).statusCode,
  ).toBe(404);

  const done = await f.confirm(mail[0].token);
  expect(done.statusCode).toBe(200);
  expect(done.cookies).toHaveLength(0);
  expect((await f.confirm(mail[0].token)).statusCode).toBe(400);

  expect(
    await f.store.db.prepare('SELECT 1 FROM sessions WHERE user_id=?').get(owner.id),
  ).toBeUndefined();
  expect(
    await f.store.db.prepare('SELECT 1 FROM sessions WHERE user_id=?').get(peer.id),
  ).toBeDefined();

  const login = async (p: string) =>
    f.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin },
      payload: { email: 'owner@example.test', password: p },
    });

  expect((await login(password)).statusCode).toBe(401);
  expect((await login(next)).statusCode).toBe(200);
});

it('retires links after delivery failure without revealing provider secrets', async () => {
  let token = '';

  const f = await fixture({
      sendPasswordReset: async m => {
        token = m.token;
        throw Error('provider-secret-' + token);
      },
    }),
    owner = await f.register('owner');

  await f.verify(owner.id);

  const absent = await f.request('absent@example.test'),
    failed = await f.request('owner@example.test');

  expect(failed.body).toBe(absent.body);
  expect(failed.statusCode).toBe(200);
  expect(failed.body).not.toContain(token);
  expect((await f.confirm(token)).statusCode).toBe(400);
});

it('invalidates a delivered reset link when the email changes, including while hashing', async () => {
  let token = '';

  const f = await fixture({
      sendPasswordReset: async m => {
        token = m.token;
      },
    }),
    owner = await f.register('owner');

  await f.verify(owner.id);
  await f.request('owner@example.test');

  await f.store.db.prepare('UPDATE users SET email=? WHERE id=?').run('new@example.test', owner.id);
  expect((await f.confirm(token)).statusCode).toBe(400);

  await f.verify(owner.id);
  await f.store.db.prepare('DELETE FROM recovery_mail_cooldowns WHERE user_id=?').run(owner.id);
  await f.request('new@example.test');

  // Start the real asynchronous hash directly, then change the email before commit.
  const { PasswordResetGrants } = await import('../../server/account/password-reset-grants');
  const grants = await PasswordResetGrants.create(f.store),
    hold = holdNextPasswordHash(),
    pending = grants.resetPassword(token, next);
  await hold.hashing;

  await f.store.db
    .prepare('UPDATE users SET email=? WHERE id=?')
    .run('newer@example.test', owner.id);
  hold.release();
  await expect(pending).rejects.toThrow();

  expect(
    await f.store.db.prepare('SELECT 1 FROM sessions WHERE user_id=?').get(owner.id),
  ).toBeDefined();
});

it('limits public requests before sending additional messages', async () => {
  let sent = 0;

  const f = await fixture({
      sendPasswordReset: async () => {
        sent++;
      },
    }),
    owner = await f.register('owner');

  await f.verify(owner.id);

  for (let i = 0; i < 3; i++) expect((await f.request('owner@example.test')).statusCode).toBe(200);

  expect((await f.request('owner@example.test')).statusCode).toBe(429);
  expect(sent).toBe(1);
});

it('returns while delivery is pending, preserves the link on rapid retries and retires it on shutdown', async () => {
  let token = '',
    signal: AbortSignal | undefined,
    sent = 0;

  const f = await fixture({
      sendPasswordReset: async (m, options) => {
        token = m.token;
        signal = options.signal;
        sent++;
        await new Promise(() => {});
      },
    }),
    owner = await f.register('owner');

  await f.verify(owner.id);

  expect((await f.request('owner@example.test')).statusCode).toBe(200);
  expect(token).toHaveLength(64);

  expect((await f.request('owner@example.test')).statusCode).toBe(200);
  expect(sent).toBe(1);

  expect(
    await f.store.db.prepare('SELECT 1 FROM password_reset_grants WHERE user_id=?').get(owner.id),
  ).toBeDefined();

  await f.app.close();
  expect(signal?.aborted).toBe(true);
  expect(
    await f.store.db.prepare('SELECT 1 FROM password_reset_grants WHERE user_id=?').get(owner.id),
  ).toBeUndefined();
});
