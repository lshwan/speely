import type { Database } from '../../db/database';

export async function createRecoveryMailCooldownTable(database: Database): Promise<void> {
  await database.exec(`CREATE TABLE IF NOT EXISTS recovery_mail_cooldowns(
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,next_at BIGINT NOT NULL)`);
}

export async function findRecoveryMailCooldownEnd(
  database: Database,
  userId: string,
): Promise<number | undefined> {
  const row = await database
    .prepare('SELECT next_at FROM recovery_mail_cooldowns WHERE user_id=?')
    .get(userId);
  return row ? Number(row.next_at) : undefined;
}

export async function saveRecoveryMailCooldownEnd(
  database: Database,
  userId: string,
  cooldownEndsAt: number,
): Promise<void> {
  await database
    .prepare(
      'INSERT INTO recovery_mail_cooldowns VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET next_at=excluded.next_at',
    )
    .run(userId, cooldownEndsAt);
}
