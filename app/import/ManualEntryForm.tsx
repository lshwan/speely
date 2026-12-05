import { useState } from 'react';
import {
  maximumAmountWon,
  maximumInstallmentMonths,
  type GroupCategory,
  type Transaction,
} from '../../domain/contracts';
import { CategorySelect } from '../ledger/CategorySelect';
import { PeopleFields } from '../ledger/PeopleFields';
import { ManualDraftControls } from './ManualDraftControls';
import { RefundLink } from './RefundLink';
import type { SaveTransactions } from './transaction-save';
import { formText, type ManualEntry } from './useManualEntry';

/** The 직접 기록 form: one transaction typed by hand, with its device draft; remount it to show new values. */
export function ManualEntryForm({
  entry,
  busy,
  members,
  groupCategories,
  ownRows,
  onSave,
}: {
  entry: ManualEntry;
  busy: boolean;
  members: { id: string; name: string }[];
  groupCategories: GroupCategory[];
  ownRows: Transaction[];
  onSave: SaveTransactions;
}) {
  const [defaults] = useState(entry.enteredValues);
  const { draft } = entry;

  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        void entry.submit(event.currentTarget, onSave);
      }}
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
            defaultValue={formText(defaults.merchant)}
            name="merchant"
            required
            maxLength={120}
            placeholder="가맹점 이름"
          />
        </label>
        <label>
          카드·결제 수단
          <input
            defaultValue={formText(defaults.issuer)}
            name="issuer"
            required
            maxLength={40}
            placeholder="삼성 / 현금"
          />
        </label>
        <label>
          금액
          <input
            defaultValue={formText(defaults.amount)}
            name="amount"
            type="number"
            min={1}
            max={maximumAmountWon}
            required
            placeholder="0"
          />
        </label>
        <label>
          날짜
          <input
            name="date"
            type="date"
            required
            defaultValue={formText(defaults.date, entry.startDate ?? undefined)}
          />
        </label>
        <label>
          시간
          <input defaultValue={formText(defaults.time)} name="time" type="time" />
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
        <label>
          할부 개월 (일시불은 1)
          <input
            name="installments"
            type="number"
            min={1}
            max={maximumInstallmentMonths}
            required
            defaultValue={formText(defaults.installments, '1')}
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
      <button className="primary" disabled={busy}>
        기록 저장
      </button>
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
      <p className="muted">
        보관한 초안은 이 기기에 암호화해 저장합니다. 7일 뒤에는 복구되지 않으며, 다음 초안 확인 때
        지워집니다.
      </p>
    </form>
  );
}
