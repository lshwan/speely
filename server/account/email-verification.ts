import { isRecoveryQuarantined } from '../backup/backup';
import { randomBytes } from 'node:crypto';
import { type Store } from '../store';
import { ApiError } from '../api-errors';
import { hash } from '../hashing';
import type { Database } from '../../db/database';

export const emailVerificationLifetimeMs = 30 * 60_000;

const invalid = () => new ApiError(400, '이메일 확인 링크가 유효하지 않습니다. 다시 요청하세요.');

// Tokens go only to the delivery adapter. Never expose them in an account API.
export class EmailVerification {
  private constructor(
    private store: Store,
    private now: () => number,
  ) {}

  static async create(store: Store, now = () => Date.now()): Promise<EmailVerification> {
    await createEmailVerificationTables(store.db);
    return new EmailVerification(store, now);
  }

  private async requireLive() {
    if (await isRecoveryQuarantined(this.store.db)) throw invalid();
  }

  issue(userId: string, authorize: () => Promise<boolean>) {
    return this.store.atomic(async () => {
      await this.requireLive();
      // The route must recheck the current session/password under this lock.
      if ((await authorize()) !== true) throw invalid();

      const user = await this.store.db
        .prepare('SELECT email,password FROM users WHERE id=?')
        .get(userId);
      if (!user) throw invalid();

      const token = randomBytes(32).toString('hex'),
        expiresAt = this.now() + emailVerificationLifetimeMs;

      await this.store.db
        .prepare('DELETE FROM email_verification_grants WHERE user_id=? OR expires<=?')
        .run(userId, this.now());
      await this.store.db
        .prepare('INSERT INTO email_verification_grants VALUES(?,?,?,?,?)')
        .run(hash(token), userId, String(user.email), hash(String(user.password)), expiresAt);
      return { token, email: String(user.email), expiresAt };
    });
  }

  confirm(userId: string, token: string) {
    return this.store.atomic(async () => {
      await this.requireLive();
      if (!/^[a-f0-9]{64}$/.test(token)) throw invalid();

      const grant = await this.store.db
        .prepare(
          `SELECT g.email,g.credential_binding,u.email AS current_email,u.password
    FROM email_verification_grants g JOIN users u ON u.id=g.user_id
    WHERE g.token_hash=? AND g.user_id=? AND g.expires>?`,
        )
        .get(hash(token), userId, this.now());

      if (
        !grant ||
        grant.email !== grant.current_email ||
        grant.credential_binding !== hash(String(grant.password))
      )
        throw invalid();
      await this.store.db
        .prepare(
          'INSERT INTO verified_emails VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,verified_at=excluded.verified_at',
        )
        .run(userId, String(grant.email), this.now());
      await this.store.db
        .prepare('DELETE FROM email_verification_grants WHERE user_id=?')
        .run(userId);
      return { ok: true as const };
    });
  }

  async isVerified(userId: string) {
    await this.requireLive();
    return !!(await this.store.db
      .prepare(
        'SELECT 1 FROM verified_emails v JOIN users u ON u.id=v.user_id WHERE v.user_id=? AND v.email=u.email',
      )
      .get(userId));
  }
}

export async function createEmailVerificationTables(database: Database): Promise<void> {
  await database.exec(`CREATE TABLE IF NOT EXISTS verified_emails(
   user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,email TEXT NOT NULL,verified_at BIGINT NOT NULL);
   CREATE TABLE IF NOT EXISTS email_verification_grants(
   token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
   email TEXT NOT NULL,credential_binding TEXT NOT NULL,expires BIGINT NOT NULL);`);
}
