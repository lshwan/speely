import { randomBytes } from 'node:crypto';
import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { hash } from '../hashing';
import { passwordHash, passwordInput } from './passwords';
import { revokeUserSessions } from '../auth/sessions';
import { overwritePasswordHash } from '../auth/credentials';

const invalid = () => new ApiError(400, '복구 권한이 유효하지 않습니다. 다시 복구를 시작하세요.');

// Delivery adapters authorize issuance under the write lock. Bind grants to
// both credentials and email, so an email change invalidates an old link.
const binding = (user: { password: unknown; email: unknown }) =>
  hash(JSON.stringify([user.password, user.email]));

export class PasswordResetGrants {
  constructor(
    private store: Store,
    private now = () => Date.now(),
  ) {
    this.store.db.exec(`CREATE TABLE IF NOT EXISTS password_reset_grants(
   token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
   credential_binding TEXT NOT NULL,expires INTEGER NOT NULL)`);
  }

  private requireLiveStore() {
    if (
      this.store.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recovery_quarantine'")
        .get()
    )
      throw invalid();
  }

  issue(
    userId: string,
    expiresAt: number,
    authorize: () => boolean,
  ): { token: string; expiresAt: number } {
    return this.store.atomic(() => {
      this.requireLiveStore();
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= this.now()) throw invalid();
      // Authorization must recheck the selected proof here; accepting a user ID or
      // the fact that a reset was requested is not proof of account ownership.
      if (authorize() !== true) throw invalid();

      const user = this.store.db.prepare('SELECT password,email FROM users WHERE id=?').get(userId);
      if (!user) throw invalid();

      const token = randomBytes(32).toString('hex');

      this.store.db
        .prepare('DELETE FROM password_reset_grants WHERE user_id=? OR expires<=?')
        .run(userId, this.now());
      this.store.db
        .prepare('INSERT INTO password_reset_grants VALUES(?,?,?,?)')
        .run(
          hash(token),
          userId,
          binding(user as { password: unknown; email: unknown }),
          expiresAt,
        );
      return { token, expiresAt };
    });
  }

  private find(token: string) {
    this.requireLiveStore();
    if (!/^[a-f0-9]{64}$/.test(token)) throw invalid();

    const grant = this.store.db
      .prepare(
        `SELECT g.user_id,g.credential_binding,u.password,u.email
   FROM password_reset_grants g JOIN users u ON u.id=g.user_id
   WHERE g.token_hash=? AND g.expires>?`,
      )
      .get(hash(token), this.now());

    if (
      !grant ||
      grant.credential_binding !== binding(grant as { password: unknown; email: unknown })
    )
      throw invalid();
    return grant;
  }

  async resetPassword(token: string, newPassword: unknown) {
    const password = passwordInput.parse(newPassword);
    const initial = this.find(token);
    const next = await passwordHash(password);

    return this.store.atomic(() => {
      // Hashing yielded: expiry, replacement, deletion and concurrent resets may
      // all have changed the grant or credentials, including on another connection.
      const current = this.find(token);
      if (
        current.user_id !== initial.user_id ||
        current.credential_binding !== initial.credential_binding
      )
        throw invalid();

      overwritePasswordHash(this.store.db, String(current.user_id), next);
      revokeUserSessions(this.store.db, String(current.user_id));
      this.store.db
        .prepare('DELETE FROM password_reset_grants WHERE user_id=?')
        .run(String(current.user_id));
      return { ok: true as const };
    });
  }
}
