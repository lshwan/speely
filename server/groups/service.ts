import { z } from 'zod';
import type { Database } from '../../db/database';
import { dashboardSchema } from '../../domain/contracts';
import {
  filtersMember,
  namesMemberAsPerson,
  withoutMemberAsPerson,
  withoutMemberFilters,
} from '../../domain/departed-member';
import { othersDashboardsMentioning, replaceDashboardPayload } from '../diary/dashboards';
import {
  othersTransactionsMentioning,
  replaceTransactionPayload,
} from '../ledger/transaction-people';

const storedPayloadSchema = z.record(z.string(), z.unknown());

export type DepartureScope = { type: 'group'; groupId: string } | { type: 'everyGroup' };

/** Clears a departing member from the remaining members' records; run it inside the departure's Store.atomic. */
export async function clearDepartedMemberReferences(
  database: Database,
  memberId: string,
  scope: DepartureScope,
): Promise<void> {
  const groupId = scopedGroupId(scope);

  // Matching on parsed JSON in code: Postgres refuses to parse payloads holding \u0000 or lone surrogates.
  for (const transaction of await othersTransactionsMentioning(database, memberId, groupId)) {
    const payload = storedPayloadSchema.parse(JSON.parse(transaction.payload));
    if (!namesMemberAsPerson(payload, memberId)) continue;
    await replaceTransactionPayload(
      database,
      transaction.id,
      JSON.stringify(withoutMemberAsPerson(payload, memberId)),
    );
  }

  for (const dashboard of await othersDashboardsMentioning(database, memberId, groupId)) {
    const document = dashboardSchema.parse(JSON.parse(dashboard.payload));
    if (!filtersMember(document, memberId)) continue;
    await replaceDashboardPayload(
      database,
      dashboard.id,
      JSON.stringify(withoutMemberFilters(document, memberId)),
    );
  }
}

function scopedGroupId(scope: DepartureScope): string | null {
  switch (scope.type) {
    case 'group':
      return scope.groupId;
    case 'everyGroup':
      return null;
    default:
      return scope satisfies never;
  }
}
