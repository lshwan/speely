import type { Database } from '../../db/database';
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

export async function issueSession(database: Database, userId: string): Promise<IssuedSession> {
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(32).toString('base64url');
  const now = Date.now();

  await database.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
  await database
    .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
    .run(hash(token), userId, csrf, now + sessionLifetimeMs);
  return { token, csrf };
}

export async function findActiveSession(
  database: Database,
  tokenHash: string,
): Promise<ActiveSession | undefined> {
  const row = await database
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

export async function hasLiveSession(
  database: Database,
  check: LiveSessionCheck,
): Promise<boolean> {
  const session = await findActiveSession(database, check.tokenHash);
  if (!session || session.userId !== check.userId) return false;
  return check.csrf === undefined || session.csrf === check.csrf;
}

export async function revokeSession(database: Database, tokenHash: string): Promise<void> {
  await database.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash);
}

export async function revokeUserSessions(database: Database, userId: string): Promise<void> {
  await database.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
}
