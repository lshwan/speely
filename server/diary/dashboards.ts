import type { DatabaseSync } from 'node:sqlite';

export type StoredDashboard = { id: string; payload: string };

/** Other users' dashboards with a widget filtered to the member, in one group or, given null, in every group. */
export function othersDashboardsFilteringMember(
  database: DatabaseSync,
  memberId: string,
  groupId: string | null,
): StoredDashboard[] {
  return database
    .prepare(
      `SELECT id,payload FROM dashboards WHERE user_id<>?1 AND (?2 IS NULL OR group_id=?2)
   AND EXISTS(SELECT 1 FROM json_each(payload,'$.widgets') WHERE json_extract(value,'$.query.ownerId')=?1 OR json_extract(value,'$.query.payerId')=?1 OR json_extract(value,'$.query.consumerId')=?1)`,
    )
    .all(memberId, groupId)
    .map(row => ({ id: String(row.id), payload: String(row.payload) }));
}

export function replaceDashboardPayload(database: DatabaseSync, id: string, payload: string): void {
  database
    .prepare('UPDATE dashboards SET payload=?,revision=revision+1 WHERE id=?')
    .run(payload, id);
}
