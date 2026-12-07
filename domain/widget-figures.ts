import type { GroupCategory, LedgerQuery, Member, Widget } from './contracts';
import { summarize, type LedgerShare } from './ledger';

export type WidgetMeasure = NonNullable<Widget['measure']>;

export type ReceiptTotalScope = NonNullable<Widget['totalScope']>;

/** A widget's data definition with every optional field resolved. */
export type WidgetDefinition = {
  readonly measure: WidgetMeasure;
  readonly rowLimit: number;
  readonly totalScope: ReceiptTotalScope;
};

/** What a widget shows when its document predates these fields or leaves them unset. */
export const widgetDefinitionDefaults: WidgetDefinition = Object.freeze({
  measure: 'sum',
  rowLimit: 8,
  totalScope: 'period',
});

/** The widget kinds that read each definition field; any other kind ignores it. */
export const widgetDefinitionKinds: Readonly<
  Record<keyof WidgetDefinition, ReadonlySet<Widget['kind']>>
> = Object.freeze({
  measure: new Set<Widget['kind']>(['total', 'bars', 'calendar']),
  rowLimit: new Set<Widget['kind']>(['receipt']),
  totalScope: new Set<Widget['kind']>(['receipt']),
});

export function widgetDefinition(
  widget: Pick<Widget, 'measure' | 'rowLimit' | 'totalScope'>,
): WidgetDefinition {
  return {
    measure: widget.measure ?? widgetDefinitionDefaults.measure,
    rowLimit: widget.rowLimit ?? widgetDefinitionDefaults.rowLimit,
    totalScope: widget.totalScope ?? widgetDefinitionDefaults.totalScope,
  };
}

export const measureLabels: Readonly<Record<WidgetMeasure, string>> = Object.freeze({
  sum: '합계',
  count: '건수',
});

export const receiptTotalScopeLabels: Readonly<Record<ReceiptTotalScope, string>> = Object.freeze({
  period: '기간 전체',
  listed: '보이는 줄만',
});

/** The names a scope label may show: the ledger's members and shared categories. */
export type ScopeNames = {
  readonly members: readonly Member[];
  readonly groupCategories: readonly GroupCategory[];
};

const unknownPersonName = '알 수 없는 사람';

const unloadedSharedCategoryName = '공유 분류';

function shortDate(date: string): string {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
}

function rangeEndLabel(date: string, today: string): string {
  return date.slice(0, 4) === today.slice(0, 4) ? shortDate(date) : date;
}

function periodLabel(query: LedgerQuery, today: string): string {
  switch (query.period) {
    case 'this-month':
      return '이번 달';
    case 'last-month':
      return '지난달';
    case 'this-week':
      return '이번 주';
    case 'all':
      return '전체 기간';
    case 'custom':
      return `${rangeEndLabel(query.from, today)}~${rangeEndLabel(query.to, today)}`;
    default: {
      const unknownPeriod: never = query;
      throw new Error(`Unknown period: ${String(unknownPeriod)}`);
    }
  }
}

function personName(id: string, members: readonly Member[]): string {
  return members.find(member => member.id === id)?.name ?? unknownPersonName;
}

function categoryFilterLabel(query: LedgerQuery, names: ScopeNames): string | null {
  if (query.groupCategoryId)
    return (
      names.groupCategories.find(category => category.id === query.groupCategoryId)?.name ??
      unloadedSharedCategoryName
    );
  return query.category;
}

/** Which records a widget reads, in words: its period and every filter it applies; a date outside today's year keeps its year. */
export function widgetScopeLabel(query: LedgerQuery, names: ScopeNames, today: string): string {
  const filters = [
    categoryFilterLabel(query, names),
    query.merchant ? `'${query.merchant}' 포함` : null,
    query.ownerId ? `${personName(query.ownerId, names.members)} 기록` : null,
    query.payerId ? `${personName(query.payerId, names.members)} 카드` : null,
    query.consumerId ? `${personName(query.consumerId, names.members)} 소비` : null,
  ];
  return [periodLabel(query, today), ...filters.filter(filter => filter !== null)].join(' · ');
}

function newestFirst(left: LedgerShare, right: LedgerShare): number {
  return (
    right.date.localeCompare(left.date) ||
    right.transaction.createdAt.localeCompare(left.transaction.createdAt) ||
    right.transaction.id.localeCompare(left.transaction.id)
  );
}

export type ReceiptFigures = {
  readonly lines: LedgerShare[];
  readonly totalWon: number;
  readonly totalLabel: string;
};

/** The receipt's newest rows up to its row limit, and a bottom line that says which rows it sums. */
export function receiptFigures(
  shares: readonly LedgerShare[],
  definition: WidgetDefinition,
): ReceiptFigures {
  const lines = [...shares].sort(newestFirst).slice(0, definition.rowLimit);

  switch (definition.totalScope) {
    case 'period': {
      const stats = summarize(shares);
      return { lines, totalWon: stats.total, totalLabel: `기간 전체 ${stats.count}건 합계` };
    }
    case 'listed':
      return {
        lines,
        totalWon: summarize(lines).total,
        totalLabel: `위 ${lines.length}줄 합계`,
      };
    default: {
      const unknownScope: never = definition.totalScope;
      throw new Error(`Unknown receipt total: ${String(unknownScope)}`);
    }
  }
}

function measured(shares: readonly LedgerShare[], measure: WidgetMeasure): number {
  const stats = summarize(shares);
  switch (measure) {
    case 'sum':
      return stats.total;
    case 'count':
      return stats.count;
    default: {
      const unknownMeasure: never = measure;
      throw new Error(`Unknown measure: ${String(unknownMeasure)}`);
    }
  }
}

function groupShares(
  shares: readonly LedgerShare[],
  keyOf: (share: LedgerShare) => string,
): Map<string, LedgerShare[]> {
  const groups = new Map<string, LedgerShare[]>();
  for (const share of shares) {
    const key = keyOf(share);
    const group = groups.get(key);
    if (group) group.push(share);
    else groups.set(key, [share]);
  }
  return groups;
}

export type FigureGroup = { readonly key: string; readonly label: string; readonly figure: number };

/** One figure per group (a category), largest first. */
export function groupFigures(
  shares: readonly LedgerShare[],
  options: {
    measure: WidgetMeasure;
    keyOf: (share: LedgerShare) => string;
    labelOf: (share: LedgerShare) => string;
  },
): FigureGroup[] {
  return [...groupShares(shares, options.keyOf)]
    .map(([key, members]) => ({
      key,
      label: options.labelOf(members[0]),
      figure: measured(members, options.measure),
    }))
    .sort((left, right) => right.figure - left.figure);
}

/** One figure per Seoul day that has records. */
export function dailyFigures(
  shares: readonly LedgerShare[],
  measure: WidgetMeasure,
): Readonly<Record<string, number>> {
  return Object.fromEntries(
    [...groupShares(shares, share => share.date)].map(([date, dayShares]) => [
      date,
      measured(dayShares, measure),
    ]),
  );
}
