import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../../server/store';
import { seoulToday } from './ledger-screens';
import { importTransactions } from '../../../server/ledger/service';
import type { TransactionInput } from '../../../domain/contracts';
import { accountIdSchema, ledgerIdSchema } from '../../../server/ids';
import { addLedger } from '../../../server/groups/service';
import { setPatternConsent } from '../../../server/account/service';

// Direct reads and writes on the run's temporary ledger, for states a test cannot reach in real time
// (a week-old session, a day's spent quota). Never point these at a real ledger: callers pass phone.settings.databasePath.

function withLedger<Result>(
  databasePath: string,
  work: (database: DatabaseSync) => Result,
): Result {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec('PRAGMA busy_timeout=5000');
    return work(database);
  } finally {
    database.close();
  }
}

function userIdOf(database: DatabaseSync, email: string): string {
  const row = database.prepare('SELECT id FROM users WHERE email=?').get(email);
  if (!row) throw new Error('the synthetic account is not in the test ledger');
  return String(row.id);
}

/** The account id the app signs in as, which the phone's capture store records as its owner. */
export function accountIdOf(databasePath: string, email: string): string {
  return withLedger(databasePath, database => userIdOf(database, email));
}

/** End every session of this account as if seven days had passed. */
export function expireSessions(databasePath: string, email: string): void {
  withLedger(databasePath, database => {
    database
      .prepare('UPDATE sessions SET expires=? WHERE user_id=?')
      .run(Date.now() - 1, userIdOf(database, email));
  });
}

/** Record that this account already asked Jev about this many merchants today (Seoul day). */
export function spendJevQuota(
  databasePath: string,
  { email, merchants }: { email: string; merchants: number },
): void {
  withLedger(databasePath, database => {
    database
      .prepare(
        'INSERT INTO category_usage VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET requests=excluded.requests',
      )
      .run(userIdOf(database, email), seoulToday(), merchants);
  });
}

/** Integer won amounts this account recorded, as the server stored them. */
export function savedAmounts(
  databasePath: string,
  email: string,
): { kind: string; amountWon: number }[] {
  return withLedger(databasePath, database =>
    database
      .prepare('SELECT payload FROM transactions WHERE owner_id=?')
      .all(userIdOf(database, email))
      .map(row => {
        const payload: unknown = JSON.parse(String(row.payload));
        if (
          !payload ||
          typeof payload !== 'object' ||
          !('kind' in payload) ||
          !('amount' in payload) ||
          typeof payload.amount !== 'number'
        )
          throw new Error('unexpected transaction payload');
        return { kind: String(payload.kind), amountWon: payload.amount };
      }),
  );
}

/** This account's saved diary designs, as the server stored them. */
export function savedDashboards(
  databasePath: string,
  email: string,
): { revision: number; document: unknown }[] {
  return withLedger(databasePath, database =>
    database
      .prepare('SELECT revision, payload FROM dashboards WHERE user_id=?')
      .all(userIdOf(database, email))
      .map(row => ({
        revision: Number(row.revision),
        document: JSON.parse(String(row.payload)),
      })),
  );
}

/** Model bytes the server reserved for this account across months: every download it started counts in full. */
export function reservedModelBytes(databasePath: string, email: string): number {
  return withLedger(databasePath, database =>
    Number(
      database
        .prepare(
          'SELECT COALESCE(SUM(reserved_bytes),0) AS bytes FROM model_download_user_usage WHERE user_id=?',
        )
        .get(userIdOf(database, email))?.bytes ?? 0,
    ),
  );
}

/** How many merchants this account sent to Jev today (Seoul day), as the server's quota counts them. */
export function jevMerchantsToday(databasePath: string, email: string): number {
  return withLedger(databasePath, database =>
    Number(
      database
        .prepare('SELECT requests FROM category_usage WHERE user_id=? AND day=?')
        .get(userIdOf(database, email), seoulToday())?.requests ?? 0,
    ),
  );
}

export type PatternPurchase = {
  merchant: string;
  amountWon: number;
  time: string;
  category: TransactionInput['category'];
};

/** Accounts in ledgers of their own who consented to pattern sharing and each confirmed this purchase's category. */
export async function seedPatternDonors(
  databasePath: string,
  { donors, purchase }: { donors: number; purchase: PatternPurchase },
): Promise<void> {
  const store = await Store.openSqlite(databasePath);
  try {
    for (let i = 0; i < donors; i++) {
      const donorId = accountIdSchema.parse(randomUUID());
      await store.db
        .prepare('INSERT INTO users VALUES(?,?,?,?)')
        .run(donorId, `${donorId}@example.test`, '합성 패턴 기여자', 'unused');
      const groupId = ledgerIdSchema.parse(
        (await addLedger(store, donorId, '합성 기여 가계부')).id,
      );
      await setPatternConsent(store, donorId, true);
      await importTransactions(store, {
        accountId: donorId,
        ledgerId: groupId,
        transactions: [
          {
            clientId: randomUUID(),
            merchant: purchase.merchant,
            issuer: '합성카드',
            amount: purchase.amountWon,
            currency: 'KRW',
            date: seoulToday(),
            time: purchase.time,
            kind: 'purchase',
            installments: 1,
            category: purchase.category,
            classification: 'confirmed',
            source: 'paste',
            sourceKey: null,
            refundOf: null,
          },
        ],
      });
    }
  } finally {
    await store.close();
  }
}

/** Every account and ledger id in a ledger; none for a ledger the run has not created yet (opening would create it). */
export function accountAndLedgerIds(databasePath: string): string[] {
  if (!existsSync(databasePath)) return [];
  return withLedger(databasePath, database =>
    database
      .prepare('SELECT id FROM users UNION ALL SELECT id FROM groups')
      .all()
      .map(row => String(row.id)),
  );
}

/** The accounts a ledger holds, and every erasure key hash its server registered, kept as receipts past deletion. */
export function erasureRegistrations(databasePath: string): {
  accountIds: string[];
  tokenHashes: string[];
} {
  if (!existsSync(databasePath)) return { accountIds: [], tokenHashes: [] };
  return withLedger(databasePath, database => ({
    accountIds: database
      .prepare('SELECT id FROM users')
      .all()
      .map(row => String(row.id)),
    tokenHashes: database
      .prepare(
        'SELECT token_hash FROM device_erasure_keys UNION SELECT token_hash FROM deletion_receipts',
      )
      .all()
      .map(row => String(row.token_hash)),
  }));
}
