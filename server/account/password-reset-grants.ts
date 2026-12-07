import { isRecoveryQuarantined } from '../backup/backup';
import { randomBytes } from 'node:crypto';
import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { hash } from '../hashing';
import { passwordHash, passwordInput } from './passwords';
import { revokeUserSessions } from '../auth/sessions';
import { overwritePasswordHash } from '../auth/credentials';
import type { Database } from '../../db/database';

const invalid = () => new ApiError(400, '복구 권한이 유효하지 않습니다. 다시 복구를 시작하세요.');

// Delivery adapters authorize issuance under the write lock. Bind grants to
// both credentials and email, so an email change invalidates an old link.
const binding = (user: { password: unknown; email: unknown }) =>
  hash(JSON.stringify([user.password, user.email]));

export class PasswordResetGrants {
  private constructor(
    private store: Store,
    private now: () => number,
  ) {}

  static async create(store: Store, now = () => Date.now()): Promise<PasswordResetGrants> {
    await createPasswordResetGrantTable(store.db);
    return new PasswordResetGrants(store, now);
  }

  private async requireLiveStore() {
    if (await isRecoveryQuarantined(this.store.db)) throw invalid();
  }

  issue(
    userId: string,
    expiresAt: number,
    authorize: () => Promise<boolean>,
  ): Promise<{ token: string; expiresAt: number }> {
    return this.store.atomic(async () => {
      await this.requireLiveStore();
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= this.now()) throw invalid();
      // Authorization must recheck the selected proof here; accepting a user ID or
      // the fact that a reset was requested is not proof of account ownership.
      if ((await authorize()) !== true) throw invalid();

      const user = await this.store.db
        .prepare('SELECT password,email FROM users WHERE id=?')
        .get(userId);
      if (!user) throw invalid();

      const token = randomBytes(32).toString('hex');

      await this.store.db
        .prepare('DELETE FROM password_reset_grants WHERE user_id=? OR expires<=?')
        .run(userId, this.now());
      await this.store.db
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

  private async find(token: string) {
    await this.requireLiveStore();
    if (!/^[a-f0-9]{64}$/.test(token)) throw invalid();

    const grant = await this.store.db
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
    const initial = await this.find(token);
    const next = await passwordHash(password);

    return this.store.atomic(async () => {
      // Hashing yielded: expiry, replacement, deletion and concurrent resets may
      // all have changed the grant or credentials, including on another connection.
      const current = await this.find(token);
      if (
        current.user_id !== initial.user_id ||
        current.credential_binding !== initial.credential_binding
      )
        throw invalid();

      await overwritePasswordHash(this.store.db, String(current.user_id), next);
      await revokeUserSessions(this.store.db, String(current.user_id));
      await this.store.db
        .prepare('DELETE FROM password_reset_grants WHERE user_id=?')
        .run(String(current.user_id));
      return { ok: true as const };
    });
  }
}

export async function createPasswordResetGrantTable(database: Database): Promise<void> {
  await database.exec(`CREATE TABLE IF NOT EXISTS password_reset_grants(
   token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
   credential_binding TEXT NOT NULL,expires BIGINT NOT NULL)`);
}

export async function deletePasswordResetGrant(
  database: Database,
  grant: { token: string; userId: string },
): Promise<void> {
  await database
    .prepare('DELETE FROM password_reset_grants WHERE token_hash=? AND user_id=?')
    .run(hash(grant.token), grant.userId);
}
