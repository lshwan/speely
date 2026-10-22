import type { Database } from '../../db/database';

export type StoredDashboard = { id: string; payload: string };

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
