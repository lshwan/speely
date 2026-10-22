import type { Database } from '../../db/database';

export type StoredDashboard = { id: string; payload: string };

/** Other users' dashboards with a widget filtered to the member, in one group or, given null, in every group. */
export async function othersDashboardsFilteringMember(
  database: Database,
  memberId: string,
  groupId: string | null,
): Promise<StoredDashboard[]> {
  const statements = {
    sqlite: database.prepare(
      `SELECT id,payload FROM dashboards WHERE user_id<>?1 AND (?2 IS NULL OR group_id=?2)
   AND EXISTS(SELECT 1 FROM json_each(payload,'$.widgets') WHERE json_extract(value,'$.query.ownerId')=?1 OR json_extract(value,'$.query.payerId')=?1 OR json_extract(value,'$.query.consumerId')=?1)`,
    ),
    postgres: database.prepare(
      `SELECT id,payload FROM dashboards WHERE user_id<>?1 AND (?2::text IS NULL OR group_id=?2)
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(payload::jsonb->'widgets') widget WHERE widget->'query'->>'ownerId'=?1 OR widget->'query'->>'payerId'=?1 OR widget->'query'->>'consumerId'=?1)`,
    ),
  };

  return (await statements[database.dialect].all(memberId, groupId)).map(row => ({
    id: String(row.id),
    payload: String(row.payload),
  }));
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
