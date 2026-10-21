import type { ClassificationRule, LedgerQuery, Transaction } from './contracts';

export function seoulDate(now: Date): string {
  return new Date(now.valueOf() + 9 * 3600_000).toISOString().slice(0, 10);
}

export function bounds(query: LedgerQuery, now: Date): [string, string] {
  const today = seoulDate(now);
  if (query.period === 'all') return ['0000-01-01', '9999-12-31'];

  if (query.period === 'custom') {
    if (!query.from || !query.to || query.from > query.to) throw new Error('Invalid range');
    return [query.from, query.to];
  }

  const [year, month] = today.split('-').map(Number);

  if (query.period === 'this-week') {
    const day = new Date(`${today}T00:00:00Z`);
    const offset = (day.getUTCDay() + 6) % 7;
    const start = new Date(day.valueOf() - offset * 86400_000);

    return [
      start.toISOString().slice(0, 10),
      new Date(start.valueOf() + 6 * 86400_000).toISOString().slice(0, 10),
    ];
  }

  const offset = query.period === 'last-month' ? -1 : 0;

  return [
    new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10),
    new Date(Date.UTC(year, month + offset, 0)).toISOString().slice(0, 10),
  ];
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

// Purchase-date accounting: full purchase amount on purchase day; refunds negative on refund day.
// Installment metadata never creates extra expenses; bill payment is not imported as a purchase.
export function summarize(rows: Transaction[]) {
  const byCategory: Record<string, number> = {};
  const byDay: Record<string, number> = {};
  let total = 0;

  for (const t of rows) {
    const amount = t.kind === 'refund' ? -t.amount : t.amount;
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

export function matchRule(
  t: Pick<Transaction, 'merchant' | 'amount' | 'time'>,
  rules: ClassificationRule[],
) {
  return matchRuleTarget(t, rules)?.category ?? null;
}

export function matchRuleTarget(
  t: Pick<Transaction, 'merchant' | 'amount' | 'time'>,
  rules: ClassificationRule[],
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
