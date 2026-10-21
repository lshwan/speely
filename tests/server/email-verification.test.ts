import { it, expect, afterEach } from 'vitest';
import { Store } from '../../server/store';
import { hash } from '../../server/hashing';
import {
  EmailVerification,
  emailVerificationLifetimeMs,
} from '../../server/account/email-verification';
import { PasswordResetGrants } from '../../server/account/password-reset-grants';
import { passwordHash, passwordMatches } from '../../server/account/passwords';

const stores: Store[] = [];

afterEach(() => {
  for (const s of stores.splice(0)) s.close();
});

async function fixture() {
  const store = new Store();
  stores.push(store);
  const password = await passwordHash('original-password-123!');

  for (const id of ['owner', 'other'])
    store.db
      .prepare('INSERT INTO users VALUES(?,?,?,?)')
      .run(id, id + '@example.test', id, password);

  let now = 10000;

  return {
    store,
    password,
    proof: new EmailVerification(store, () => now),
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

it('keeps verification secrets hashed, binds the account and consumes a link only once', async () => {
  const f = await fixture(),
    grant = f.proof.issue('owner', () => true);

  expect(f.proof.isVerified('owner')).toBe(false);

  expect(
    JSON.stringify(f.store.db.prepare('SELECT * FROM email_verification_grants').all()),
  ).not.toContain(grant.token);

  expect(() => f.proof.confirm('other', grant.token)).toThrow();
  expect(f.proof.confirm('owner', grant.token)).toEqual({ ok: true });

  expect(f.proof.isVerified('owner')).toBe(true);
  expect(f.proof.isVerified('other')).toBe(false);
  expect(() => f.proof.confirm('owner', grant.token)).toThrow();
});

it('rejects unauthorized issuance, replaced links and expiry without verifying the account', async () => {
  const f = await fixture();
  expect(() => f.proof.issue('owner', () => false)).toThrow();

  const first = f.proof.issue('owner', () => true),
    second = f.proof.issue('owner', () => true);

  expect(() => f.proof.confirm('owner', first.token)).toThrow();
  f.advance(emailVerificationLifetimeMs);
  expect(() => f.proof.confirm('owner', second.token)).toThrow();
  expect(f.proof.isVerified('owner')).toBe(false);
});

it.each(['email', 'password'])(
  'invalidates pending proof after the bound %s changes',
  async field => {
    const f = await fixture(),
      grant = f.proof.issue('owner', () => true);

    f.store.db.prepare(`UPDATE users SET ${field}=? WHERE id=?`).run('changed', 'owner');
    expect(() => f.proof.confirm('owner', grant.token)).toThrow();
    expect(f.proof.isVerified('owner')).toBe(false);
  },
);

it('authorizes password reset only after proof, and an email change requires new proof', async () => {
  const f = await fixture(),
    resets = new PasswordResetGrants(f.store, f.now);

  expect(() => resets.issue('owner', f.now() + 1000, () => f.proof.isVerified('owner'))).toThrow();
  f.proof.confirm('owner', f.proof.issue('owner', () => true).token);
  const reset = resets.issue('owner', f.now() + 1000, () => f.proof.isVerified('owner'));

  await resets.resetPassword(reset.token, 'new-password-456!');
  expect(
    await passwordMatches(
      'new-password-456!',
      String(f.store.db.prepare('SELECT password FROM users WHERE id=?').get('owner')?.password),
    ),
  ).toBe(true);

  f.store.db.prepare('UPDATE users SET email=? WHERE id=?').run('new@example.test', 'owner');
  expect(f.proof.isVerified('owner')).toBe(false);
});

it('rolls back verified status if token consumption fails and removes all proof when the account is deleted', async () => {
  const f = await fixture(),
    grant = f.proof.issue('owner', () => true);

  f.store.db.exec(
    "CREATE TRIGGER fail_consume BEFORE DELETE ON email_verification_grants BEGIN SELECT RAISE(ABORT,'test failure'); END;",
  );

  expect(() => f.proof.confirm('owner', grant.token)).toThrow();
  expect(f.proof.isVerified('owner')).toBe(false);
  expect(
    f.store.db.prepare('SELECT token_hash FROM email_verification_grants').get()?.token_hash,
  ).toBe(hash(grant.token));

  f.store.db.exec('DROP TRIGGER fail_consume');
  f.proof.confirm('owner', grant.token);
  f.proof.issue('owner', () => true);
  f.store.db.prepare('DELETE FROM users WHERE id=?').run('owner');

  expect(f.store.db.prepare('SELECT * FROM verified_emails').all()).toEqual([]);
  expect(f.store.db.prepare('SELECT * FROM email_verification_grants').all()).toEqual([]);
  expect(f.store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('refuses issuance, confirmation and trusted status on quarantined restored data', async () => {
  const f = await fixture(),
    grant = f.proof.issue('owner', () => true);

  f.store.db.exec('CREATE TABLE recovery_quarantine(id INTEGER)');

  expect(() => f.proof.issue('owner', () => true)).toThrow();
  expect(() => f.proof.confirm('owner', grant.token)).toThrow();
  expect(() => f.proof.isVerified('owner')).toThrow();
});
