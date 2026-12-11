import { Check } from 'lucide-react';
import type { GroupCategory, Member, Transaction } from '../../domain/contracts';
import { wonText } from '../../domain/won';
import { CategoryIcon } from './CategoryIcon';
import { CategorySelect, categoryLabel } from './CategorySelect';
import { PeoplePopover, type PeopleAccess, type RowPeople } from './PeoplePopover';
import { VisibilityToggle } from './VisibilityToggle';

/** Which list a row sits in: the month's spending, or the review inbox where it is confirmed. */
export type TransactionListView = 'transactions' | 'review';

export type TransactionRowProps = {
  transaction: Transaction;
  view: TransactionListView;
  signedInAccountId: string;
  members: readonly Member[];
  groupCategories: GroupCategory[];
  /** The refund's purchase is hidden, so the refund is hidden with it. */
  followsHiddenPurchase: boolean;
  peopleOpen: boolean;
  busy: boolean;
  onPeopleOpenChange: (open: boolean) => void;
  onEdit: (patch: Partial<Transaction>) => void;
  onSavePeople: () => void;
  onConfirm: () => void;
  onToggleHidden: () => void;
  /** The ledger has other members, so hiding a row means something. */
  shared: boolean;
};

function memberName(members: readonly Member[], id: string | null | undefined): string | null {
  return members.find(member => member.id === id)?.name ?? null;
}

function rowPeople(
  transaction: Transaction,
  { members, signedInAccountId }: Pick<TransactionRowProps, 'members' | 'signedInAccountId'>,
): RowPeople {
  return {
    recorder:
      transaction.ownerId === signedInAccountId
        ? '나'
        : (memberName(members, transaction.ownerId) ?? '공유 멤버'),
    cardHolder: memberName(members, transaction.payerId),
    spender: memberName(members, transaction.consumerId),
  };
}

function peopleAccess(transaction: Transaction, props: TransactionRowProps): PeopleAccess {
  if (transaction.ownerId !== props.signedInAccountId || transaction.refundOf) return 'read';
  return props.view === 'review' ? 'edit-with-category' : 'edit-and-save';
}

function PatternSuggestion({
  transaction,
  onEdit,
}: Pick<TransactionRowProps, 'transaction' | 'onEdit'>) {
  const suggestion = transaction.patternSuggestion;
  if (!suggestion) return null;

  return (
    <>
      <small>
        비슷한 금액·시간대의 공통 패턴 제안: {suggestion.category}. 가맹점·구매 품목을 확인한 결과는
        아니에요.
      </small>
      <button
        className="text-button"
        onClick={() => onEdit({ category: suggestion.category, patternSuggestion: undefined })}
      >
        {suggestion.category} 제안 선택
      </button>
    </>
  );
}

/** One spend: category icon, merchant, people, category and amount, with the row's own action in a fixed last column. */
export function TransactionRow(props: TransactionRowProps) {
  const { transaction, view, groupCategories, busy, onEdit } = props;
  const reviewing = view === 'review';
  const isOwn = transaction.ownerId === props.signedInAccountId;

  return (
    <div className={transaction.hidden ? 'transaction is-hidden' : 'transaction'}>
      <CategoryIcon transaction={transaction} />
      <div className="transaction-detail">
        <strong>{transaction.merchant}</strong>
        <small className="transaction-meta">
          {[transaction.time, transaction.issuer].filter(Boolean).join(' · ')}
        </small>
        {reviewing && <PatternSuggestion transaction={transaction} onEdit={onEdit} />}
      </div>
      <PeoplePopover
        merchant={transaction.merchant}
        people={rowPeople(transaction, props)}
        value={transaction}
        members={props.members}
        access={peopleAccess(transaction, props)}
        followsPurchase={!!transaction.refundOf}
        open={props.peopleOpen}
        busy={busy}
        onOpenChange={props.onPeopleOpenChange}
        onChange={onEdit}
        onSave={props.onSavePeople}
      />
      {reviewing ? (
        <span className="transaction-category">
          <CategorySelect
            label={`${transaction.merchant} 분류`}
            groups={groupCategories}
            category={transaction.category}
            groupCategoryId={transaction.groupCategoryId}
            disabled={busy || !!transaction.refundOf}
            onChange={(category, id) => {
              if (category) onEdit({ category, groupCategoryId: id });
            }}
          />
        </span>
      ) : (
        <span className="category-tag">
          {categoryLabel(transaction, groupCategories)}
          {transaction.classification === 'suggested' ? ' · 확인 전' : ''}
        </span>
      )}
      <strong className="transaction-amount">
        {transaction.kind === 'refund' ? '-' : ''}
        {wonText(transaction.amount)}
      </strong>
      {reviewing && (
        <button
          className="transaction-action confirm-button"
          aria-label={`${transaction.merchant} 확인`}
          disabled={busy}
          onClick={props.onConfirm}
        >
          <Check size={18} />
        </button>
      )}
      {!reviewing && isOwn && (props.shared || transaction.hidden) && (
        <span className="transaction-action">
          <VisibilityToggle
            merchant={transaction.merchant}
            hidden={transaction.hidden}
            followsPurchase={props.followsHiddenPurchase}
            disabled={busy}
            onToggle={props.onToggleHidden}
          />
        </span>
      )}
    </div>
  );
}
