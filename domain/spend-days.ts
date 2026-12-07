import type { Transaction } from './contracts';
import { monthBounds } from './ledger';

type SpendOrderKey = Pick<Transaction, 'date' | 'time' | 'createdAt' | 'id'>;

/** One spend date and its transactions, newest first. */
export type SpendDay<Row> = { date: string; transactions: Row[] };

/** The months a month list may show: from the earliest spend up to this month, or a later spend. */
export type SpendMonthRange = { first: string; last: string };

/** Newest spend first: by date, then time (a row without a time after the day's timed rows), then the newest record, then id. */
export function compareBySpendDate(left: SpendOrderKey, right: SpendOrderKey): number {
  if (left.date !== right.date) return left.date < right.date ? 1 : -1;
  if (left.time !== right.time) {
    if (left.time === null) return 1;
    if (right.time === null) return -1;
    return left.time < right.time ? 1 : -1;
  }
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? 1 : -1;
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

/** The month (YYYY-MM) that holds a date. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** The month `offset` months from `month`. */
export function shiftMonth(month: string, offset: number): string {
  return monthOf(monthBounds(`${month}-01`, offset)[0]);
}

/** The rows spent in `month`, grouped by spend date, newest day and newest spend first. */
export function spendDaysInMonth<Row extends SpendOrderKey>(
  rows: readonly Row[],
  month: string,
): SpendDay<Row>[] {
  const [first, last] = monthBounds(`${month}-01`, 0);
  return spendDays(rows.filter(row => row.date >= first && row.date <= last));
}

/** The rows grouped by spend date, newest day and newest spend first. */
export function spendDays<Row extends SpendOrderKey>(rows: readonly Row[]): SpendDay<Row>[] {
  const days: SpendDay<Row>[] = [];

  for (const row of rows.toSorted(compareBySpendDate)) {
    const current = days.at(-1);
    if (current?.date === row.date) current.transactions.push(row);
    else days.push({ date: row.date, transactions: [row] });
  }

  return days;
}

/** The first and last month a month list offers, always including today's. */
export function spendMonthRange(
  rows: readonly Pick<Transaction, 'date'>[],
  today: string,
): SpendMonthRange {
  const months = [monthOf(today), ...rows.map(row => monthOf(row.date))].toSorted();
  return { first: months[0], last: months[months.length - 1] };
}
