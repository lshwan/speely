import { it, expect, afterEach } from 'vitest';
import type { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import {
  EmailVerification,
  emailVerificationLifetimeMs,
} from '../../server/account/email-verification';
import { PasswordResetGrants } from '../../server/account/password-reset-grants';
import { passwordHash, passwordMatches } from '../../server/account/passwords';
import { foreignKeyViolations, injectStorageFailure, openTestStore } from './test-store';

const stores: Store[] = [];

afterEach(async () => {
  for (const s of stores.splice(0)) await s.close();
});

async function fixture() {
  const store = await openTestStore();
  stores.push(store);
  const password = await passwordHash('original-password-123!');

  for (const id of ['owner', 'other'])
    await store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, id + '@example.test', id, password);

  let now = 10000;

  return {
    store,
    password,
    proof: await EmailVerification.create(store, () => now),
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

it('keeps verification secrets hashed, binds the account and consumes a link only once', async () => {
  const f = await fixture(),
    grant = await f.proof.issue('owner', async () => true);

  expect(await f.proof.isVerified('owner')).toBe(false);

  expect(
    JSON.stringify(await f.store.db.prepare('SELECT * FROM email_verification_grants').all()),
  ).not.toContain(grant.token);

  await expect(f.proof.confirm('other', grant.token)).rejects.toThrow();
  expect(await f.proof.confirm('owner', grant.token)).toEqual({ ok: true });

  expect(await f.proof.isVerified('owner')).toBe(true);
  expect(await f.proof.isVerified('other')).toBe(false);
  await expect(f.proof.confirm('owner', grant.token)).rejects.toThrow();
});

it('rejects unauthorized issuance, replaced links and expiry without verifying the account', async () => {
  const f = await fixture();
  await expect(f.proof.issue('owner', async () => false)).rejects.toThrow();

  const first = await f.proof.issue('owner', async () => true),
    second = await f.proof.issue('owner', async () => true);

  await expect(f.proof.confirm('owner', first.token)).rejects.toThrow();
  f.advance(emailVerificationLifetimeMs);
  await expect(f.proof.confirm('owner', second.token)).rejects.toThrow();
  expect(await f.proof.isVerified('owner')).toBe(false);
});

it.each(['email', 'password'])(
  'invalidates pending proof after the bound %s changes',
  async field => {
    const f = await fixture(),
      grant = await f.proof.issue('owner', async () => true);

    await f.store.db.prepare(`UPDATE users SET ${field}=? WHERE id=?`).run('changed', 'owner');
    await expect(f.proof.confirm('owner', grant.token)).rejects.toThrow();
    expect(await f.proof.isVerified('owner')).toBe(false);
  },
);

it('authorizes password reset only after proof, and an email change requires new proof', async () => {
  const f = await fixture(),
    resets = await PasswordResetGrants.create(f.store, f.now);

  await expect(
    resets.issue('owner', f.now() + 1000, () => f.proof.isVerified('owner')),
  ).rejects.toThrow();
  await f.proof.confirm('owner', (await f.proof.issue('owner', async () => true)).token);
  const reset = await resets.issue('owner', f.now() + 1000, () => f.proof.isVerified('owner'));

  await resets.resetPassword(reset.token, 'new-password-456!');
  expect(
    await passwordMatches(
      'new-password-456!',
      String(
        (await f.store.db.prepare('SELECT password FROM users WHERE id=?').get('owner'))?.password,
      ),
    ),
  ).toBe(true);

  await f.store.db.prepare('UPDATE users SET email=? WHERE id=?').run('new@example.test', 'owner');
  expect(await f.proof.isVerified('owner')).toBe(false);
});

it('rolls back verified status if token consumption fails and removes all proof when the account is deleted', async () => {
  const f = await fixture(),
    grant = await f.proof.issue('owner', async () => true);

  const removeFailure = await injectStorageFailure(f.store.db, {
    name: 'fail_consume',
    before: 'DELETE',
    table: 'email_verification_grants',
    message: 'test failure',
  });

  await expect(f.proof.confirm('owner', grant.token)).rejects.toThrow();
  expect(await f.proof.isVerified('owner')).toBe(false);
  expect(
    (await f.store.db.prepare('SELECT token_hash FROM email_verification_grants').get())
      ?.token_hash,
  ).toBe(hash(grant.token));

  await removeFailure();
  await f.proof.confirm('owner', grant.token);
  await f.proof.issue('owner', async () => true);
  await f.store.db.prepare('DELETE FROM users WHERE id=?').run('owner');

  expect(await f.store.db.prepare('SELECT * FROM verified_emails').all()).toEqual([]);
  expect(await f.store.db.prepare('SELECT * FROM email_verification_grants').all()).toEqual([]);
  expect(await foreignKeyViolations(f.store.db)).toEqual([]);
});

it('refuses issuance, confirmation and trusted status on quarantined restored data', async () => {
  const f = await fixture(),
    grant = await f.proof.issue('owner', async () => true);

  await f.store.db.exec('CREATE TABLE recovery_quarantine(id INTEGER)');

  await expect(f.proof.issue('owner', async () => true)).rejects.toThrow();
  await expect(f.proof.confirm('owner', grant.token)).rejects.toThrow();
  await expect(f.proof.isVerified('owner')).rejects.toThrow();
});
