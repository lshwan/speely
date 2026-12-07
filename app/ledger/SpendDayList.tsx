import { useState } from 'react';
import type { GroupCategory, Member, Transaction } from '../../domain/contracts';
import type { SpendDay } from '../../domain/spend-days';
import { TransactionRow, type TransactionListView } from './TransactionRow';

/** What a list does with a row; each saves through the ledger. */
export type RowActions = {
  onEdit: (transaction: Transaction, patch: Partial<Transaction>) => void;
  onSavePeople: (transaction: Transaction) => void;
  onConfirm: (transaction: Transaction) => void;
  onToggleHidden: (transaction: Transaction) => void;
};

export type SpendDayListProps = RowActions & {
  view: TransactionListView;
  days: SpendDay<Transaction>[];
  /** Every row on screen, to tell whether a refund's purchase is hidden. */
  ledgerRows: readonly Transaction[];
  signedInAccountId: string;
  members: readonly Member[];
  groupCategories: GroupCategory[];
  busy: boolean;
};

const weekdays = ['일', '월', '화', '수', '목', '금', '토'] as const;

function dayLabel(date: string): string {
  const weekday = weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${Number(date.slice(8, 10))}일 ${weekday}요일`;
}

/** Rows under a sticky heading per spend date; one row's people popover is open at a time. */
export function SpendDayList(props: SpendDayListProps) {
  const { days, ledgerRows } = props;
  const [openPeopleId, setOpenPeopleId] = useState<string | null>(null);

  return (
    <div
      className={`transaction-list is-${props.view}${props.members.length > 1 ? ' is-shared' : ''}`}
    >
      {days.map(day => (
        <section className="transaction-day" data-date={day.date} key={day.date}>
          <h3 className="day-heading">
            <time dateTime={day.date}>{dayLabel(day.date)}</time>
          </h3>
          {day.transactions.map(transaction => (
            <TransactionRow
              key={transaction.id}
              transaction={transaction}
              view={props.view}
              signedInAccountId={props.signedInAccountId}
              members={props.members}
              groupCategories={props.groupCategories}
              shared={props.members.length > 1}
              followsHiddenPurchase={ledgerRows.some(
                row => row.id === transaction.refundOf && row.hidden,
              )}
              peopleOpen={openPeopleId === transaction.id}
              busy={props.busy}
              onPeopleOpenChange={open => setOpenPeopleId(open ? transaction.id : null)}
              onEdit={patch => props.onEdit(transaction, patch)}
              onSavePeople={() => props.onSavePeople(transaction)}
              onConfirm={() => props.onConfirm(transaction)}
              onToggleHidden={() => props.onToggleHidden(transaction)}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
