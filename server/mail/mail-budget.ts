import { isRecoveryQuarantined } from '../backup/backup';
import type { Store } from '../store';
import type { VerificationMailDelivery } from '../account/email-verification-api';
import type { RecoveryMailDelivery } from '../account/password-recovery-api';
import type { Database } from '../../db/database';

type Delivery = VerificationMailDelivery & RecoveryMailDelivery;

const defaultMailDailyLimit = 100;

export function mailDailyLimit(value: string | undefined) {
  if (value === undefined) return defaultMailDailyLimit;

  if (!/^[1-9]\d*$/.test(value) || Number(value) > 1000)
    throw Error('SPEELY_MAIL_DAILY_LIMIT must be an integer from 1 to 1000.');

  return Number(value);
}

export async function budgetedMail(
  store: Store,
  delivery: Delivery,
  limit = defaultMailDailyLimit,
  now = () => Date.now(),
): Promise<Delivery> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw Error('Invalid mail budget');
  // Aggregate only: no recipients, tokens, email contents or financial data.
  await createMailBudgetTable(store.db);

  const reserve = async (signal: AbortSignal) => {
    signal.throwIfAborted();

    await store.atomic(async () => {
      if (await isRecoveryQuarantined(store.db)) throw Error('Mail unavailable during recovery');

      const day = Math.floor(now() / 86400_000);
      if (!Number.isSafeInteger(day) || day < 0) throw Error('Invalid mail budget time');

      const row = await store.db.prepare('SELECT day,attempts FROM mail_budget WHERE id=1').get();
      if (row && Number(row.day) > day) throw Error('Mail budget clock moved backwards');
      const attempts = row && Number(row.day) === day ? Number(row.attempts) : 0;
      if (attempts >= limit) throw Error('Daily mail limit reached');
      await store.db
        .prepare(
          'INSERT INTO mail_budget VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET day=excluded.day,attempts=excluded.attempts',
        )
        .run(day, attempts + 1);
    });
  };

  // Charge before awaiting delivery; ambiguous failures can still have cost.
  return {
    sendVerification: async (m, o) => {
      await reserve(o.signal);
      await delivery.sendVerification(m, o);
    },
    sendPasswordReset: async (m, o) => {
      await reserve(o.signal);
      await delivery.sendPasswordReset(m, o);
    },
  };
}

export async function createMailBudgetTable(database: Database): Promise<void> {
  await database.exec(
    'CREATE TABLE IF NOT EXISTS mail_budget(id INTEGER PRIMARY KEY CHECK(id=1),day BIGINT NOT NULL,attempts BIGINT NOT NULL)',
  );
}
