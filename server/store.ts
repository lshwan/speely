import { randomUUID } from 'node:crypto';
import { categorySchema, type Transaction, type ConsentState } from '../domain/contracts';
import type { Database } from '../db/database';
import { migrateDatabase } from '../db/migrate';
import { openSqliteDatabase } from '../db/sqlite-database';
import { schemaMigrations } from '../db/migrations';
import { queuePrivacyLogEntry } from './backup/privacy-log';
import { traceAsyncStep } from './telemetry/tracing';

export class Store {
  private constructor(readonly db: Database) {}

  /** Brings the database to the current schema; it is closed again if migration fails. */
  static async open(database: Database): Promise<Store> {
    try {
      await migrateDatabase(database, schemaMigrations);
    } catch (error) {
      await database.close();
      throw error;
    }

    return new Store(database);
  }

  static async openSqlite(path = ':memory:'): Promise<Store> {
    return Store.open(openSqliteDatabase(path));
  }

  /** Authorization a write depends on must run inside the same transaction: any await lets another request in. */
  atomic<T>(work: () => Promise<T>): Promise<T> {
    return traceAsyncStep('database.transaction', () => this.db.atomic(work));
  }

  /** The category independent consenting accounts outside this ledger chose for a similar purchase. */
  async patternSuggestion(
    groupId: string,
    amountBand: number,
    hourBand: number,
  ): Promise<Transaction['patternSuggestion']> {
    const statements = {
      sqlite: this.db.prepare(
        `SELECT p.user_id, json_extract(p.bucket,'$.category') AS category, COUNT(*) AS n
      FROM pattern_contributions p JOIN consents c ON c.user_id=p.user_id AND c.enabled=1
      WHERE json_extract(p.bucket,'$.amountBand')=? AND json_extract(p.bucket,'$.hourBand')=?
      AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=? AND m.user_id=p.user_id)
      GROUP BY p.user_id,category`,
      ),
      postgres: this.db.prepare(
        `SELECT p.user_id, p.bucket::jsonb->>'category' AS category, COUNT(*) AS n
      FROM pattern_contributions p JOIN consents c ON c.user_id=p.user_id AND c.enabled=1
      WHERE (p.bucket::jsonb->'amountBand')::bigint=? AND (p.bucket::jsonb->'hourBand')::bigint=?
      AND NOT EXISTS(SELECT 1 FROM members m WHERE m.group_id=? AND m.user_id=p.user_id)
      GROUP BY p.user_id,category`,
      ),
    };
    const rows = await statements[this.db.dialect].all(amountBand, hourBand, groupId);

    const donors = new Map<
      string,
      { category: Transaction['category']; n: number; tie: boolean }
    >();

    for (const row of rows) {
      const parsed = categorySchema.safeParse(row.category);
      if (!parsed.success) continue;

      const id = String(row.user_id),
        n = Number(row.n),
        previous = donors.get(id);

      if (!previous || n > previous.n) donors.set(id, { category: parsed.data, n, tie: false });
      else if (n === previous.n) previous.tie = true;
    }

    const votes = new Map<Transaction['category'], number>();
    let total = 0;

    for (const donor of donors.values()) {
      if (donor.tie) continue;
      total++;
      votes.set(donor.category, (votes.get(donor.category) ?? 0) + 1);
    }

    const winner = [...votes].sort((a, b) => b[1] - a[1])[0];
    // Suppress small cohorts; one dominant-category vote per independent account.
    // This is a conservative beta heuristic, not a formal anonymity guarantee.
    if (!winner || winner[0] === '기타' || winner[1] < 10 || winner[1] / total < 0.8)
      return undefined;
    return { category: winner[0] };
  }

  async consent(userId: string): Promise<ConsentState> {
    const r = await this.db.prepare('SELECT * FROM consents WHERE user_id=?').get(userId);
    return {
      enabled: r?.enabled === 1,
      version: 'patterns-v1',
      updatedAt: r ? String(r.updated_at) : null,
    };
  }

  /** Every account's consent, including accounts that never set one. */
  async consentsByAccount(): Promise<Map<string, ConsentState>> {
    const rows = await this.db
      .prepare(
        'SELECT u.id,c.enabled,c.updated_at AS "updatedAt" FROM users u LEFT JOIN consents c ON c.user_id=u.id',
      )
      .all();
    return new Map(
      rows.map(row => [
        String(row.id),
        {
          enabled: row.enabled === 1,
          version: 'patterns-v1',
          updatedAt: row.updatedAt === null ? null : String(row.updatedAt),
        },
      ]),
    );
  }

  setConsent(userId: string, enabled: boolean) {
    return this.atomic(async () => {
      const now = new Date().toISOString();
      const wasEnabled = (await this.consent(userId)).enabled;
      await this.db
        .prepare(
          'INSERT INTO consents VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,version=excluded.version,updated_at=excluded.updated_at',
        )
        .run(userId, Number(enabled), 'patterns-v1', now);
      await this.db
        .prepare('INSERT INTO consent_events VALUES(?,?,?,?,?)')
        .run(randomUUID(), userId, Number(enabled), 'patterns-v1', now);
      if (!enabled)
        await this.db.prepare('DELETE FROM pattern_contributions WHERE user_id=?').run(userId);
      if (!enabled && wasEnabled)
        await queuePrivacyLogEntry(this.db, { type: 'consentWithdrawal', userId, at: now });
      // Consent applies prospectively; no silent backfill of historical transactions.
      return this.consent(userId);
    });
  }

  async refreshContribution(t: Transaction): Promise<void> {
    await this.db.prepare('DELETE FROM pattern_contributions WHERE transaction_id=?').run(t.id);
    if (
      !(await this.consent(t.ownerId)).enabled ||
      t.classification !== 'confirmed' ||
      t.kind !== 'purchase'
    )
      return;

    // Reversible staging is deliberately NOT described as anonymous. No merchant or exact timestamp.
    const bucket = JSON.stringify({
      category: t.category,
      amountBand: Math.floor(t.amount / 10000),
      hourBand: t.time ? Math.floor(Number(t.time.slice(0, 2)) / 4) : null,
    });

    await this.db
      .prepare('INSERT INTO pattern_contributions VALUES(?,?,?)')
      .run(t.id, t.ownerId, bucket);
  }

  close(): Promise<void> {
    return this.db.close();
  }
}
