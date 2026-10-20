import type { Dashboard, LedgerQuery } from './contracts';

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
