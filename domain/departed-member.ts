import type { Dashboard, LedgerQuery } from './contracts';

export function filtersMember(dashboard: Dashboard, memberId: string): boolean {
  return dashboard.widgets.some(({ query }) =>
    [query.ownerId, query.payerId, query.consumerId].includes(memberId),
  );
}

/** A widget filtered to a member who left shows everyone's spending instead. */
export function withoutMemberFilters(dashboard: Dashboard, memberId: string): Dashboard {
  return {
    ...dashboard,
    widgets: dashboard.widgets.map(widget => ({
      ...widget,
      query: withoutMemberFilter(widget.query, memberId),
    })),
  };
}

function withoutMemberFilter(query: LedgerQuery, memberId: string): LedgerQuery {
  return {
    ...query,
    ownerId: query.ownerId === memberId ? null : query.ownerId,
    ...(query.payerId === memberId ? { payerId: null } : {}),
    ...(query.consumerId === memberId ? { consumerId: null } : {}),
  };
}

export function namesMemberAsPerson(
  payload: Readonly<Record<string, unknown>>,
  memberId: string,
): boolean {
  return payload.payerId === memberId || payload.consumerId === memberId;
}

/** A transaction stops naming a member who left as its payer or consumer; both fields end up present. */
export function withoutMemberAsPerson(
  payload: Readonly<Record<string, unknown>>,
  memberId: string,
): Record<string, unknown> {
  return {
    ...payload,
    payerId: remainingPerson(payload.payerId, memberId),
    consumerId: remainingPerson(payload.consumerId, memberId),
  };
}

function remainingPerson(personId: unknown, memberId: string): unknown {
  return personId === memberId || personId === undefined ? null : personId;
}
