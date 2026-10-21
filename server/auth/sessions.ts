import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { hash } from '../hashing';

export const sessionLifetimeMs = 7 * 86_400_000;

export const sessionCookieName = 'speely_session';

export type IssuedSession = { token: string; csrf: string };

type ActiveSession = { userId: string; csrf: string; issuedAtMs: number };

type LiveSessionCheck = { tokenHash: string; userId: string; csrf?: string };

export function sessionTokenHash(token: string): string {
  return hash(token);
}

export function issueSession(database: DatabaseSync, userId: string): IssuedSession {
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(32).toString('base64url');
  const now = Date.now();

  database.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
  database
    .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
    .run(hash(token), userId, csrf, now + sessionLifetimeMs);
  return { token, csrf };
}

export function findActiveSession(
  database: DatabaseSync,
  tokenHash: string,
): ActiveSession | undefined {
  const row = database
    .prepare('SELECT user_id,csrf,expires FROM sessions WHERE token_hash=? AND expires>?')
    .get(tokenHash, Date.now());
  return row
    ? {
        userId: String(row.user_id),
        csrf: String(row.csrf),
        issuedAtMs: Number(row.expires) - sessionLifetimeMs,
      }
    : undefined;
}

export function hasLiveSession(database: DatabaseSync, check: LiveSessionCheck): boolean {
  const session = findActiveSession(database, check.tokenHash);
  if (!session || session.userId !== check.userId) return false;
  return check.csrf === undefined || session.csrf === check.csrf;
}

export function revokeSession(database: DatabaseSync, tokenHash: string): void {
  database.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash);
}

export function revokeUserSessions(database: DatabaseSync, userId: string): void {
  database.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
}
