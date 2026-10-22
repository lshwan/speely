import { z } from 'zod';
import type { Database } from '../../db/database';
import { dashboardSchema } from '../../domain/contracts';
import { withoutMemberAsPerson, withoutMemberFilters } from '../../domain/departed-member';
import { othersDashboardsFilteringMember, replaceDashboardPayload } from '../diary/dashboards';
import {
  othersTransactionsNamingMember,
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

  for (const transaction of await othersTransactionsNamingMember(database, memberId, groupId)) {
    const payload = withoutMemberAsPerson(
      storedPayloadSchema.parse(JSON.parse(transaction.payload)),
      memberId,
    );
    await replaceTransactionPayload(database, transaction.id, JSON.stringify(payload));
  }

  for (const dashboard of await othersDashboardsFilteringMember(database, memberId, groupId)) {
    const document = withoutMemberFilters(
      dashboardSchema.parse(JSON.parse(dashboard.payload)),
      memberId,
    );
    await replaceDashboardPayload(database, dashboard.id, JSON.stringify(document));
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
