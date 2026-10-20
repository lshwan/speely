import type { DatabaseSync } from 'node:sqlite';

type StoredAccount = { id: string; name: string; passwordHash: string };

type AccountProfile = { id: string; name: string };

export function findAccountByEmail(
  database: DatabaseSync,
  email: string,
): StoredAccount | undefined {
  const row = database.prepare('SELECT id,name,password FROM users WHERE email=?').get(email);
  return row
    ? { id: String(row.id), name: String(row.name), passwordHash: String(row.password) }
    : undefined;
}

export function findAccountProfile(
  database: DatabaseSync,
  userId: string,
): AccountProfile | undefined {
  const row = database.prepare('SELECT id,name FROM users WHERE id=?').get(userId);
  return row ? { id: String(row.id), name: String(row.name) } : undefined;
}

export function storedPasswordHash(database: DatabaseSync, userId: string): string | undefined {
  const row = database.prepare('SELECT password FROM users WHERE id=?').get(userId);
  return row ? String(row.password) : undefined;
}

export function replacePasswordHash(
  database: DatabaseSync,
  userId: string,
  expectedHash: string,
  nextHash: string,
): boolean {
  return (
    database
      .prepare('UPDATE users SET password=? WHERE id=? AND password=?')
      .run(nextHash, userId, expectedHash).changes === 1
  );
}

export function overwritePasswordHash(
  database: DatabaseSync,
  userId: string,
  nextHash: string,
): void {
  database.prepare('UPDATE users SET password=? WHERE id=?').run(nextHash, userId);
}
