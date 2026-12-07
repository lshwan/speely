import type { ClassificationRule, LedgerQuery, Period, Transaction } from './contracts';
import { installmentDate, splitIntoMonths } from './installments';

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

/** The first and last dates of the month `monthOffset` months from the one holding `today`. */
export function monthBounds(today: string, monthOffset: number): [string, string] {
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

/** One transaction's part of the statistics on one day: its whole amount, or one instalment month. */
export type LedgerShare = {
  transaction: Transaction;
  date: string;
  amountWon: number;
  installment: { month: number; months: number } | null;
};

/** A refund counts against spending: negative integer won. */
export function signedWon(transaction: Pick<Transaction, 'kind' | 'amount'>): number {
  return transaction.kind === 'refund' ? -transaction.amount : transaction.amount;
}

function isInstallmentPurchase(transaction: Transaction): boolean {
  return transaction.kind === 'purchase' && transaction.installments > 1;
}

/** An unlinked cancellation that carries its own instalment count spreads like a purchase. */
function isUnlinkedInstallmentRefund(transaction: Transaction): boolean {
  return (
    transaction.kind === 'refund' && transaction.refundOf === null && transaction.installments > 1
  );
}

/**
 * How each row counts in statistics; the rows themselves stay as recorded. A purchase over several
 * months counts in each of them, and a refund linked to it lowers those months instead of its own.
 * An unlinked refund over several months is spread the same way from its own date.
 */
export function ledgerShares(rows: readonly Transaction[]): LedgerShare[] {
  const installmentPurchaseIds = new Set(rows.filter(isInstallmentPurchase).map(row => row.id));
  const refundedWonByPurchase = new Map<string, number>();

  for (const row of rows)
    if (row.kind === 'refund' && row.refundOf !== null && installmentPurchaseIds.has(row.refundOf))
      refundedWonByPurchase.set(
        row.refundOf,
        (refundedWonByPurchase.get(row.refundOf) ?? 0) + row.amount,
      );

  return rows.flatMap((row): LedgerShare[] => {
    if (isInstallmentPurchase(row))
      return installmentShares(row, row.amount - (refundedWonByPurchase.get(row.id) ?? 0));
    if (isUnlinkedInstallmentRefund(row)) return installmentShares(row, signedWon(row));
    if (row.refundOf !== null && installmentPurchaseIds.has(row.refundOf)) return [];
    return [{ transaction: row, date: row.date, amountWon: signedWon(row), installment: null }];
  });
}

function installmentShares(transaction: Transaction, signedTotalWon: number): LedgerShare[] {
  const months = transaction.installments;

  return splitIntoMonths(signedTotalWon, months).map((amountWon, i) => ({
    transaction,
    date: installmentDate(transaction.date, i),
    amountWon,
    installment: { month: i + 1, months },
  }));
}

function matchesFilters(transaction: Transaction, query: LedgerQuery): boolean {
  return (
    (!query.ownerId || transaction.ownerId === query.ownerId) &&
    (!query.payerId || transaction.payerId === query.payerId) &&
    (!query.consumerId || transaction.consumerId === query.consumerId) &&
    (!query.category || transaction.category === query.category) &&
    (!query.groupCategoryId || transaction.groupCategoryId === query.groupCategoryId) &&
    (!query.merchant ||
      transaction.merchant.toLocaleLowerCase().includes(query.merchant.toLocaleLowerCase()))
  );
}

/** The shares a query's statistics count: those on a day in its period, of rows its filters keep. */
export function selectShares(
  rows: readonly Transaction[],
  query: LedgerQuery,
  now = new Date(),
): LedgerShare[] {
  const [from, to] = bounds(query, now);

  return ledgerShares(rows).filter(
    share => share.date >= from && share.date <= to && matchesFilters(share.transaction, query),
  );
}

/** The recorded rows behind some shares, each once, in order. */
export function shareTransactions(shares: readonly LedgerShare[]): Transaction[] {
  return [...new Map(shares.map(share => [share.transaction.id, share.transaction])).values()];
}

export function summarize(shares: readonly LedgerShare[]) {
  const byCategory: Record<string, number> = {};
  const byDay: Record<string, number> = {};
  let total = 0;

  for (const share of shares) {
    total += share.amountWon;
    if (!Number.isSafeInteger(total)) throw new Error('금액 합계 범위를 초과했습니다.');
    const { category } = share.transaction;
    byCategory[category] = (byCategory[category] ?? 0) + share.amountWon;
    byDay[share.date] = (byDay[share.date] ?? 0) + share.amountWon;
  }

  const transactions = shareTransactions(shares);
  return {
    total,
    count: transactions.length,
    pending: transactions.filter(transaction => transaction.classification === 'suggested').length,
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
