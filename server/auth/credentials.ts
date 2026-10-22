import type { Database } from '../../db/database';

type StoredAccount = { id: string; name: string; passwordHash: string };

type AccountProfile = { id: string; name: string };

export async function findAccountByEmail(
  database: Database,
  email: string,
): Promise<StoredAccount | undefined> {
  const row = await database.prepare('SELECT id,name,password FROM users WHERE email=?').get(email);
  return row
    ? { id: String(row.id), name: String(row.name), passwordHash: String(row.password) }
    : undefined;
}

export async function findAccountProfile(
  database: Database,
  userId: string,
): Promise<AccountProfile | undefined> {
  const row = await database.prepare('SELECT id,name FROM users WHERE id=?').get(userId);
  return row ? { id: String(row.id), name: String(row.name) } : undefined;
}

export async function storedPasswordHash(
  database: Database,
  userId: string,
): Promise<string | undefined> {
  const row = await database.prepare('SELECT password FROM users WHERE id=?').get(userId);
  return row ? String(row.password) : undefined;
}

export async function replacePasswordHash(
  database: Database,
  userId: string,
  expectedHash: string,
  nextHash: string,
): Promise<boolean> {
  return (
    (
      await database
        .prepare('UPDATE users SET password=? WHERE id=? AND password=?')
        .run(nextHash, userId, expectedHash)
    ).changes === 1
  );
}

export async function overwritePasswordHash(
  database: Database,
  userId: string,
  nextHash: string,
): Promise<void> {
  await database.prepare('UPDATE users SET password=? WHERE id=?').run(nextHash, userId);
}
