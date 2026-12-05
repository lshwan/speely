import { z } from 'zod';
import type { Database } from '../../db/database';
import { parseStoredRecord } from '../stored-records';

type StoredDashboard = { id: string; payload: string };

/** Other users' dashboards whose payload contains the member's id, in one group or, given null, in every group. */
export async function othersDashboardsMentioning(
  database: Database,
  memberId: string,
  groupId: string | null,
): Promise<StoredDashboard[]> {
  return (
    await database
      .prepare(
        'SELECT id,payload FROM dashboards WHERE user_id<>?1 AND (CAST(?2 AS TEXT) IS NULL OR group_id=?2) AND payload LIKE ?3',
      )
      .all(memberId, groupId, `%${memberId}%`)
  ).map(row => ({ id: String(row.id), payload: String(row.payload) }));
}

export async function replaceDashboardPayload(
  database: Database,
  id: string,
  payload: string,
): Promise<void> {
  await database
    .prepare('UPDATE dashboards SET payload=?,revision=revision+1 WHERE id=?')
    .run(payload, id);
}

const dashboardRowSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  group_id: z.string(),
  revision: z.number().int(),
  payload: z.string(),
});

type DashboardRow = z.output<typeof dashboardRowSchema>;

type MemberLedger = { accountId: string; ledgerId: string };

function parseDashboardRow(row: unknown): DashboardRow {
  return parseStoredRecord('dashboards', dashboardRowSchema, row);
}

export async function findDashboard(
  database: Database,
  id: string,
): Promise<DashboardRow | undefined> {
  const row = await database.prepare('SELECT * FROM dashboards WHERE id=?').get(id);
  return row ? parseDashboardRow(row) : undefined;
}

export async function memberDashboards(
  database: Database,
  key: MemberLedger,
): Promise<DashboardRow[]> {
  return (
    await database
      .prepare('SELECT * FROM dashboards WHERE user_id=? AND group_id=?')
      .all(key.accountId, key.ledgerId)
  ).map(parseDashboardRow);
}

/** Inserts the dashboard, or replaces its revision and payload. */
export async function upsertDashboard(
  database: Database,
  dashboard: MemberLedger & { id: string; revision: number; payload: string },
): Promise<void> {
  await database
    .prepare(
      'INSERT INTO dashboards VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload',
    )
    .run(
      dashboard.id,
      dashboard.accountId,
      dashboard.ledgerId,
      dashboard.revision,
      dashboard.payload,
    );
}

export async function deleteMemberDashboards(database: Database, key: MemberLedger): Promise<void> {
  await database
    .prepare('DELETE FROM dashboards WHERE user_id=? AND group_id=?')
    .run(key.accountId, key.ledgerId);
}

export async function countAccountDashboards(
  database: Database,
  accountId: string,
): Promise<number> {
  const row = await database
    .prepare('SELECT COUNT(*) AS total FROM dashboards WHERE user_id=?')
    .get(accountId);
  return Number(row?.total ?? 0);
}

export async function hasOthersDashboardsInLedger(
  database: Database,
  key: MemberLedger,
): Promise<boolean> {
  const row = await database
    .prepare('SELECT 1 FROM dashboards WHERE group_id=? AND user_id<>? LIMIT 1')
    .get(key.ledgerId, key.accountId);
  return row !== undefined;
}

export async function deleteAccountDashboards(
  database: Database,
  accountId: string,
): Promise<void> {
  await database.prepare('DELETE FROM dashboards WHERE user_id=?').run(accountId);
}
