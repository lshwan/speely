import { z } from 'zod';
import type { Database } from '../../db/database';
import { parseStoredRecord } from '../stored-records';

type PatternBand = { amountBand: number; hourBand: number };

const cohortRowSchema = z
  .object({ user_id: z.string(), category: z.unknown(), contributions: z.number() })
  .transform(row => ({ accountId: row.user_id, category: row.category, count: row.contributions }));

type CohortCount = z.output<typeof cohortRowSchema>;

/** Per consenting account, how many of its contributions in the band chose each category. */
export async function consentingCohortCounts(
  database: Database,
  band: PatternBand,
): Promise<CohortCount[]> {
  const statements = {
    sqlite: database.prepare(
      `SELECT p.user_id, json_extract(p.bucket,'$.category') AS category, COUNT(*) AS contributions
      FROM pattern_contributions p JOIN consents c ON c.user_id=p.user_id AND c.enabled=1
      WHERE json_extract(p.bucket,'$.amountBand')=? AND json_extract(p.bucket,'$.hourBand')=?
      GROUP BY p.user_id,category`,
    ),
    postgres: database.prepare(
      `SELECT p.user_id, p.bucket::jsonb->>'category' AS category, COUNT(*) AS contributions
      FROM pattern_contributions p JOIN consents c ON c.user_id=p.user_id AND c.enabled=1
      WHERE (p.bucket::jsonb->'amountBand')::bigint=? AND (p.bucket::jsonb->'hourBand')::bigint=?
      GROUP BY p.user_id,category`,
    ),
  };
  return (await statements[database.dialect].all(band.amountBand, band.hourBand)).map(row =>
    parseStoredRecord('pattern_contributions', cohortRowSchema, row),
  );
}

export async function insertPatternContribution(
  database: Database,
  contribution: { transactionId: string; accountId: string; bucket: string },
): Promise<void> {
  await database
    .prepare('INSERT INTO pattern_contributions VALUES(?,?,?)')
    .run(contribution.transactionId, contribution.accountId, contribution.bucket);
}

export async function deleteTransactionContribution(
  database: Database,
  transactionId: string,
): Promise<void> {
  await database
    .prepare('DELETE FROM pattern_contributions WHERE transaction_id=?')
    .run(transactionId);
}

export async function deleteAccountContributions(
  database: Database,
  accountId: string,
): Promise<void> {
  await database.prepare('DELETE FROM pattern_contributions WHERE user_id=?').run(accountId);
}

export async function countAccountContributions(
  database: Database,
  accountId: string,
): Promise<number> {
  const row = await database
    .prepare('SELECT COUNT(*) AS total FROM pattern_contributions WHERE user_id=?')
    .get(accountId);
  return Number(row?.total ?? 0);
}
