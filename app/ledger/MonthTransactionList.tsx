import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { seoulDate } from '../../domain/ledger';
import { monthOf, shiftMonth, spendDaysInMonth, spendMonthRange } from '../../domain/spend-days';
import { SpendDayList, type SpendDayListProps } from './SpendDayList';

type MonthTransactionListProps = Omit<SpendDayListProps, 'view' | 'days'> & {
  /** Shown when the ledger has no spending at all. */
  emptyState: ReactNode;
};

function monthLabel(month: string, today: string): string {
  const monthNumber = `${Number(month.slice(5, 7))}월`;
  return month.slice(0, 4) === today.slice(0, 4)
    ? monthNumber
    : `${month.slice(0, 4)}년 ${monthNumber}`;
}

function clampMonth(month: string, range: { first: string; last: string }): string {
  if (month < range.first) return range.first;
  if (month > range.last) return range.last;
  return month;
}

/** The ledger one Seoul month at a time, newest spend first under day headings, opening on this month. */
export function MonthTransactionList({ emptyState, ...listProps }: MonthTransactionListProps) {
  const [today] = useState(() => seoulDate(new Date()));
  const [chosenMonth, setChosenMonth] = useState(() => monthOf(today));
  const range = spendMonthRange(listProps.ledgerRows, today);
  const month = clampMonth(chosenMonth, range);
  const days = spendDaysInMonth(listProps.ledgerRows, month);
  const count = days.reduce((total, day) => total + day.transactions.length, 0);
  const label = monthLabel(month, today);

  return (
    <section className="panel transaction-panel" aria-label={`${label} 소비`}>
      <div className="panel-heading month-heading">
        <button
          type="button"
          className="month-step"
          aria-label="이전 달"
          disabled={month <= range.first}
          onClick={() => setChosenMonth(shiftMonth(month, -1))}
        >
          <ChevronLeft size={20} />
        </button>
        <h2 aria-live="polite">
          {label} <small>{count}건</small>
        </h2>
        <button
          type="button"
          className="month-step"
          aria-label="다음 달"
          disabled={month >= range.last}
          onClick={() => setChosenMonth(shiftMonth(month, 1))}
        >
          <ChevronRight size={20} />
        </button>
      </div>
      {listProps.ledgerRows.length === 0 && emptyState}
      {listProps.ledgerRows.length > 0 && count === 0 && (
        <p className="month-empty">이 달에는 기록이 없어요</p>
      )}
      {count > 0 && <SpendDayList {...listProps} view="transactions" days={days} />}
    </section>
  );
}
