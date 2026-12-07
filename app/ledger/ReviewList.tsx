import { useState, type ReactNode } from 'react';
import { seoulDate } from '../../domain/ledger';
import { CheckCheck, Undo2 } from 'lucide-react';
import { spendDays } from '../../domain/spend-days';
import type { Transaction } from '../../domain/contracts';
import { SpendDayList, type SpendDayListProps } from './SpendDayList';
import type { BulkConfirm } from './useBulkConfirm';

type ReviewListProps = Omit<SpendDayListProps, 'view' | 'days' | 'today'> & {
  /** The viewer's own rows still waiting for review, without the ones a bulk confirm holds. */
  inbox: Transaction[];
  bulkConfirm: BulkConfirm;
  emptyState: ReactNode;
};

function BulkConfirmUndo({ bulkConfirm, busy }: { bulkConfirm: BulkConfirm; busy: boolean }) {
  const count = bulkConfirm.heldIds.size;

  return (
    <div className="bulk-undo" aria-live="polite">
      <span>
        {count}건 확인{bulkConfirm.phase === 'saving' ? ' 저장 중…' : ''}
      </span>
      {bulkConfirm.phase === 'waiting' && (
        <button className="secondary" disabled={busy} onClick={bulkConfirm.undo}>
          <Undo2 size={16} />
          실행 취소
        </button>
      )}
    </div>
  );
}

/** The review inbox under day headings; 제안대로 모두 확인 holds the rows for an undo window before saving. */
export function ReviewList({ inbox, bulkConfirm, emptyState, ...listProps }: ReviewListProps) {
  const [today] = useState(() => seoulDate(new Date()));

  return (
    <section className="panel transaction-panel" aria-label="분류 확인할 내역">
      <div className="panel-heading">
        <h2>확인할 내역 {inbox.length}건</h2>
        {bulkConfirm.phase !== null && (
          <BulkConfirmUndo bulkConfirm={bulkConfirm} busy={listProps.busy} />
        )}
        {bulkConfirm.phase === null && inbox.length > 0 && (
          <button
            className="secondary"
            disabled={listProps.busy}
            onClick={() => bulkConfirm.hold(new Set(inbox.map(transaction => transaction.id)))}
          >
            <CheckCheck size={16} />
            제안대로 모두 확인
          </button>
        )}
      </div>
      {inbox.length > 0 ? (
        <SpendDayList {...listProps} view="review" days={spendDays(inbox)} today={today} />
      ) : (
        emptyState
      )}
    </section>
  );
}
