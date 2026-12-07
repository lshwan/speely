import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, CloudOff } from 'lucide-react';
import {
  maximumAmountWon,
  maximumInstallmentMonths,
  type GroupCategory,
  type Transaction,
} from '../../domain/contracts';
import { groupedWon, wonDigits } from '../../domain/won-input';
import { Disclosure } from '../design/Disclosure';
import { CategorySelect } from '../ledger/CategorySelect';
import { PeopleFields } from '../ledger/PeopleFields';
import { ManualDraftControls } from './ManualDraftControls';
import { RefundLink } from './RefundLink';
import type { ImportDelivery, SaveTransactions } from './transaction-save';
import type { ManualEntry } from './useManualEntry';

type FormDefaults = ReturnType<ManualEntry['enteredValues']>;

/** Whether a restored entry set any field kept under 더 보기, so it opens showing them. */
function setsMoreFields(defaults: FormDefaults, entry: ManualEntry): boolean {
  const installments = defaults.installments ?? '1';
  return (
    Boolean(defaults.time) || installments !== '1' || entry.kind === 'refund' || entry.peopleChosen
  );
}

/** The 직접 기록 form: one transaction typed by hand, with its device draft; remount it to show new values. */
export function ManualEntryForm({
  entry,
  busy,
  members,
  groupCategories,
  ownRows,
  delivery,
  onSave,
}: {
  entry: ManualEntry;
  busy: boolean;
  members: { id: string; name: string }[];
  groupCategories: GroupCategory[];
  ownRows: Transaction[];
  delivery: ImportDelivery;
  onSave: SaveTransactions;
}) {
  const [defaults] = useState(entry.enteredValues);
  const [moreOpen, setMoreOpen] = useState(() => setsMoreFields(defaults, entry));
  const { draft } = entry;

  function handleInvalid(event: FormEvent<HTMLFormElement>) {
    if (event.target instanceof Element && event.target.closest('.more-fields')) setMoreOpen(true);
  }

  return (
    <form
      className="manual-entry"
      onSubmit={event => {
        event.preventDefault();
        void entry.submit(event.currentTarget, onSave);
      }}
      onInvalidCapture={handleInvalid}
      onChange={event => entry.recordValues(event.currentTarget)}
    >
      <ManualDraftControls
        failed={draft.failed}
        discardPromptOpen={entry.discardPromptOpen}
        savedDraft={draft.savedDraft}
        notice={entry.notice}
        busy={busy}
        onRetry={() => void entry.retryDraft()}
        onDiscardPromptChange={entry.setDiscardPromptOpen}
        onConfirmDiscard={() => void entry.repairDraft()}
        onRestore={entry.restoreDraft}
        onDelete={() => void entry.deleteDraft()}
      />
      <div className="form-grid">
        <label>
          어디에서
          <input
            defaultValue={defaults.merchant ?? ''}
            name="merchant"
            required
            maxLength={120}
            placeholder="가맹점 이름"
          />
        </label>
        <AmountField defaultAmount={defaults.amount ?? ''} />
        <label>
          날짜
          <input
            name="date"
            type="date"
            required
            defaultValue={defaults.date ?? entry.startDate ?? undefined}
          />
        </label>
        <label>
          카드·결제 수단
          <input
            defaultValue={defaults.issuer ?? ''}
            name="issuer"
            required
            maxLength={40}
            placeholder="삼성 / 현금"
          />
        </label>
        <label className="full">
          카테고리
          <CategorySelect
            label="카테고리"
            groups={groupCategories}
            category={entry.category}
            groupCategoryId={entry.groupCategoryId}
            disabled={entry.refundLinked}
            onChange={entry.changeCategory}
          />
        </label>
      </div>
      <details
        className="more-fields"
        open={moreOpen}
        onToggle={event => setMoreOpen(event.currentTarget.open)}
      >
        <summary>
          더 보기
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="form-grid">
          <label>
            시간
            <input defaultValue={defaults.time ?? ''} name="time" type="time" />
          </label>
          <label>
            거래 종류
            <select
              name="kind"
              value={entry.kind}
              onChange={event => entry.changeKind(event.target.value)}
            >
              <option value="purchase">소비</option>
              <option value="refund">취소·환불</option>
            </select>
          </label>
          <PeopleFields
            members={members}
            disabled={entry.refundLinked}
            value={entry.peopleShown}
            onChange={entry.changePeople}
          />
          <label>
            할부 개월 (일시불은 1)
            <input
              name="installments"
              type="number"
              min={1}
              max={maximumInstallmentMonths}
              required
              defaultValue={defaults.installments ?? '1'}
            />
          </label>
        </div>
        {entry.kind === 'refund' && (
          <RefundLink
            rows={ownRows}
            value={entry.refundOf}
            disabled={busy}
            onChange={entry.linkRefund}
          />
        )}
      </details>
      <Disclosure line="이 기기에 7일간 암호화 보관해요">
        <p>
          보관한 초안은 이 기기에 암호화해 저장합니다. 7일 뒤에는 복구되지 않으며, 다음 초안 확인 때
          지워집니다.
        </p>
      </Disclosure>
      <div className="import-actions pinned">
        {delivery === 'hold-until-session-check' && (
          <p className="action-reason">
            <CloudOff size={14} aria-hidden="true" />
            기기에 보관했다가 연결되면 보내요
          </p>
        )}
        <div className="import-action-row">
          <button
            type="button"
            className="secondary"
            disabled={busy || !draft.ready}
            onClick={event => {
              const { form } = event.currentTarget;
              if (form) void entry.keepDraft(form);
            }}
          >
            작성 중인 기록 보관
          </button>
          <button className="primary" disabled={busy}>
            기록 저장
          </button>
        </div>
      </div>
    </form>
  );
}

const amountLimitMessage = `금액은 ${maximumAmountWon.toLocaleString('ko-KR')}원까지 입력할 수 있어요.`;

/** The amount in won, grouped by thousands as it is typed; the hook reads its digits back. */
function AmountField({ defaultAmount }: { defaultAmount: string }) {
  const [shown, setShown] = useState(() => groupedWon(defaultAmount));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.setCustomValidity(
      Number(wonDigits(shown)) > maximumAmountWon ? amountLimitMessage : '',
    );
  }, [shown]);

  return (
    <label>
      금액
      <span className="amount-field">
        <input
          name="amount"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          required
          placeholder="0"
          value={shown}
          ref={inputRef}
          onChange={event => setShown(groupedWon(event.target.value))}
        />
      </span>
    </label>
  );
}
