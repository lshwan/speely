import type { ClassificationRule, LedgerQuery, Period, Transaction } from './contracts';

export function seoulDate(now: Date): string {
  return new Date(now.valueOf() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** The date of a year, month and day, or null when that day does not exist. */
export function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return date.toISOString().slice(0, 10);
}

/** A month-day after today means the most recent past one: "12월 28일" asked in January is last year; null when that day does not exist. */
export function monthDayDate(today: string, month: number, day: number): string | null {
  const year = Number(today.slice(0, 4));
  const thisYear = isoDate(year, month, day);
  return thisYear !== null && thisYear > today ? isoDate(year - 1, month, day) : thisYear;
}

export function bounds(query: LedgerQuery, now: Date): [string, string] {
  switch (query.period) {
    case 'all':
      return ['0000-01-01', '9999-12-31'];
    case 'custom':
      if (query.from > query.to) throw new Error('Invalid range');
      return [query.from, query.to];
    case 'this-week':
      return weekBounds(seoulDate(now));
    case 'this-month':
      return monthBounds(seoulDate(now), 0);
    case 'last-month':
      return monthBounds(seoulDate(now), -1);
    default: {
      const unknownPeriod: never = query;
      throw new Error(`Unknown period: ${String(unknownPeriod)}`);
    }
  }
}

function weekBounds(today: string): [string, string] {
  const day = new Date(`${today}T00:00:00Z`);
  const offset = (day.getUTCDay() + 6) % 7;
  const start = new Date(day.valueOf() - offset * 86400_000);

  return [
    start.toISOString().slice(0, 10),
    new Date(start.valueOf() + 6 * 86400_000).toISOString().slice(0, 10),
  ];
}

function monthBounds(today: string, monthOffset: number): [string, string] {
  const [year, month] = today.split('-').map(Number);

  return [
    new Date(Date.UTC(year, month - 1 + monthOffset, 1)).toISOString().slice(0, 10),
    new Date(Date.UTC(year, month + monthOffset, 0)).toISOString().slice(0, 10),
  ];
}

/** The query over another period; a custom range keeps its dates, or starts on today. */
export function withPeriod(query: LedgerQuery, period: Period, today: string): LedgerQuery {
  switch (period) {
    case 'this-month':
    case 'last-month':
    case 'this-week':
    case 'all':
      return { ...query, period, from: undefined, to: undefined };
    case 'custom':
      return query.period === 'custom' ? query : { ...query, period, from: today, to: today };
    default: {
      const unknownPeriod: never = period;
      throw new Error(`Unknown period: ${String(unknownPeriod)}`);
    }
  }
}

export function selectTransactions(
  rows: Transaction[],
  query: LedgerQuery,
  now = new Date(),
): Transaction[] {
  const [from, to] = bounds(query, now);

  return rows.filter(
    t =>
      t.date >= from &&
      t.date <= to &&
      (!query.ownerId || t.ownerId === query.ownerId) &&
      (!query.payerId || t.payerId === query.payerId) &&
      (!query.consumerId || t.consumerId === query.consumerId) &&
      (!query.category || t.category === query.category) &&
      (!query.groupCategoryId || t.groupCategoryId === query.groupCategoryId) &&
      (!query.merchant ||
        t.merchant.toLocaleLowerCase().includes(query.merchant.toLocaleLowerCase())),
  );
}

/** A refund counts against spending: negative integer won. */
export function signedWon(transaction: Pick<Transaction, 'kind' | 'amount'>): number {
  return transaction.kind === 'refund' ? -transaction.amount : transaction.amount;
}

// Purchase-date accounting: full purchase amount on purchase day; refunds negative on refund day.
// Installment metadata never creates extra expenses; bill payment is not imported as a purchase.
export function summarize(rows: Transaction[]) {
  const byCategory: Record<string, number> = {};
  const byDay: Record<string, number> = {};
  let total = 0;

  for (const t of rows) {
    const amount = signedWon(t);
    total += amount;
    if (!Number.isSafeInteger(total)) throw new Error('금액 합계 범위를 초과했습니다.');
    byCategory[t.category] = (byCategory[t.category] ?? 0) + amount;
    byDay[t.date] = (byDay[t.date] ?? 0) + amount;
  }

  return {
    total,
    count: rows.length,
    pending: rows.filter(t => t.classification === 'suggested').length,
    byCategory,
    byDay,
  };
}

export function matchRuleTarget(
  t: Pick<Transaction, 'merchant' | 'amount' | 'time'>,
  rules: readonly ClassificationRule[],
) {
  const matches = rules.filter(r => {
    if (!t.merchant.toLocaleLowerCase().includes(r.merchantContains.toLocaleLowerCase()))
      return false;
    if (r.maxAmount !== null && t.amount > r.maxAmount) return false;

    if (r.startHour !== null && r.endHour !== null) {
      if (!t.time) return false;
      const hour = Number(t.time.slice(0, 2));
      if (hour < r.startHour || hour > r.endHour) return false;
    }

    return true;
  });

  // Conflicting matching rules go to review instead of silently choosing insertion order.
  return new Set(matches.map(r => `${r.category}:${r.groupCategoryId ?? ''}`)).size === 1
    ? { category: matches[0].category, groupCategoryId: matches[0].groupCategoryId ?? null }
    : null;
}
