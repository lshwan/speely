import type { ExtractedTransaction, GroupCategory, Transaction } from '../../domain/contracts';
import { CategorySelect } from '../ledger/CategorySelect';
import { PeopleFields, type People } from '../ledger/PeopleFields';
import { RefundLink } from './RefundLink';

/** One read row the user reviews and corrects before it is imported. */
export type PreviewRow = ExtractedTransaction &
  People & {
    groupCategoryId?: string | null;
    sourceExcerpt: string;
    sectionIndex: number;
    sectionCount: number;
    clientId: string;
    sourceKey: string;
    issues: string[];
    refundOf: string | null;
  };

type PreviewRowsUpdate = (current: PreviewRow[]) => PreviewRow[];

type Member = { id: string; name: string };

export const maximumAmountWon = 1_000_000_000;

export const maximumInstallmentMonths = 60;

function kindFromChoice(choice: string): PreviewRow['kind'] {
  return choice === 'purchase' || choice === 'refund' ? choice : null;
}

function numberOrNull(input: string): number | null {
  return input ? Number(input) : null;
}

function PreviewRowFields({
  row,
  position,
  members,
  groupCategories,
  ownRows,
  busy,
  onPatch,
  onExclude,
}: {
  row: PreviewRow;
  position: number;
  members: Member[];
  groupCategories: GroupCategory[];
  ownRows: Transaction[];
  busy: boolean;
  onPatch: (changes: Partial<PreviewRow>) => void;
  onExclude: () => void;
}) {
  const linkedPeople = row.refundOf
    ? (ownRows.find(transaction => transaction.id === row.refundOf) ?? row)
    : row;

  function linkRefund(id: string | null) {
    const original = ownRows.find(transaction => transaction.id === id);
    const originalCategory = original
      ? { category: original.category, groupCategoryId: original.groupCategoryId ?? null }
      : {};
    onPatch({ refundOf: id, ...originalCategory });
  }

  return (
    <div className="draft">
      <details>
        <summary>
          원문 {row.sectionIndex}/{row.sectionCount}묶음과 비교
        </summary>
        <pre className="source-excerpt">{row.sourceExcerpt}</pre>
      </details>
      <div className="form-grid">
        <label>
          가맹점
          <input
            value={row.merchant ?? ''}
            maxLength={120}
            onChange={event => onPatch({ merchant: event.target.value })}
          />
        </label>
        <label>
          금액
          <input
            type="number"
            min={1}
            max={maximumAmountWon}
            value={row.amount ?? ''}
            onChange={event => onPatch({ amount: numberOrNull(event.target.value) })}
          />
        </label>
        <label>
          날짜
          <input
            type="date"
            value={row.date ?? ''}
            onChange={event => onPatch({ date: event.target.value || null })}
          />
        </label>
        <label>
          시간
          <input
            type="time"
            value={row.time ?? ''}
            onChange={event => onPatch({ time: event.target.value || null })}
          />
        </label>
        <label>
          카드사
          <input
            maxLength={40}
            value={row.issuer ?? ''}
            onChange={event => onPatch({ issuer: event.target.value })}
          />
        </label>
        <label>
          통화
          <select
            value={row.currency ?? ''}
            onChange={event => onPatch({ currency: event.target.value || null })}
          >
            <option value="">확인 필요</option>
            {row.currency && row.currency !== 'KRW' && <option>{row.currency}</option>}
            <option value="KRW">원화 KRW</option>
          </select>
        </label>
        <label>
          거래 종류
          <select
            value={row.kind ?? ''}
            onChange={event =>
              onPatch({ kind: kindFromChoice(event.target.value), refundOf: null })
            }
          >
            <option value="">확인 필요</option>
            <option value="purchase">소비</option>
            <option value="refund">취소·환불</option>
          </select>
        </label>
        <label>
          할부 개월 (일시불은 1)
          <input
            type="number"
            min={1}
            max={maximumInstallmentMonths}
            value={row.installments ?? ''}
            onChange={event => onPatch({ installments: numberOrNull(event.target.value) })}
          />
        </label>
        <PeopleFields
          members={members}
          disabled={!!row.refundOf}
          value={linkedPeople}
          prefix={`${position}번 `}
          onChange={people => onPatch(people)}
        />
        <label>
          카테고리
          <CategorySelect
            label="카테고리"
            groups={groupCategories}
            category={row.category}
            groupCategoryId={row.groupCategoryId}
            disabled={!!row.refundOf}
            onChange={(category, groupCategoryId) => {
              if (category) onPatch({ category, groupCategoryId });
            }}
          />
        </label>
      </div>
      {row.kind === 'refund' && (
        <RefundLink rows={ownRows} value={row.refundOf} disabled={busy} onChange={linkRefund} />
      )}
      {row.issues.length > 0 && (
        <small>원문 근거가 부족한 값이 있어요. 위 정보를 원문과 비교해 확인하세요.</small>
      )}
      <button className="text-button" onClick={onExclude}>
        이 내역 제외
      </button>
    </div>
  );
}

/** The read rows, with bulk corrections, for the user to check before importing them. */
export function ImportPreview({
  rows,
  onRowsChange,
  bulkPeople,
  onBulkPeopleChange,
  bulkIssuer,
  onBulkIssuerChange,
  members,
  groupCategories,
  ownRows,
  busy,
  disabled,
  onClassify,
  onSubmit,
}: {
  rows: PreviewRow[];
  onRowsChange: (update: PreviewRowsUpdate) => void;
  bulkPeople: People;
  onBulkPeopleChange: (people: People) => void;
  bulkIssuer: string;
  onBulkIssuerChange: (issuer: string) => void;
  members: Member[];
  groupCategories: GroupCategory[];
  ownRows: Transaction[];
  busy: boolean;
  disabled: boolean;
  onClassify: () => void;
  onSubmit: () => void;
}) {
  function patchRow(index: number, changes: Partial<PreviewRow>) {
    onRowsChange(current =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...changes } : row)),
    );
  }

  return (
    <fieldset className="drafts" disabled={disabled} aria-label="가져온 내역 확인">
      <h3>가져오기 전에 확인하세요</h3>
      <button type="button" onClick={onClassify}>
        Jev로 분류 다시 제안
      </button>
      <p className="muted">
        읽은 건수가 원문과 같은지 확인하고, 원문과 다른 값은 수정하세요. 줄바꿈 경계에서 정보가
        빠졌을 수 있어요. 애매한 카테고리는 등록 후 분류 확인함에서 확정할 수 있어요.
      </p>
      <fieldset>
        <legend>사람 정보를 한 번에 지정</legend>
        <div className="form-grid">
          <PeopleFields
            members={members}
            prefix="일괄 "
            value={bulkPeople}
            onChange={onBulkPeopleChange}
          />
        </div>
        <button
          disabled={busy}
          onClick={() => onRowsChange(current => current.map(row => ({ ...row, ...bulkPeople })))}
        >
          전체 내역에 적용
        </button>
      </fieldset>
      <fieldset>
        <legend>카드사 한 번에 수정</legend>
        <label>
          적용할 카드사
          <input
            maxLength={40}
            value={bulkIssuer}
            onChange={event => onBulkIssuerChange(event.target.value)}
          />
        </label>
        <p className="muted">
          아래 모든 내역의 카드사를 바꿉니다. 여러 카드사 내역이 섞여 있다면 각 내역에서 따로
          수정하세요.
        </p>
        <button
          disabled={busy || !bulkIssuer.trim()}
          onClick={() =>
            onRowsChange(current => current.map(row => ({ ...row, issuer: bulkIssuer.trim() })))
          }
        >
          미리보기 {rows.length}건의 카드사 변경
        </button>
      </fieldset>
      {rows.map((row, index) => (
        <PreviewRowFields
          key={row.clientId}
          row={row}
          position={index + 1}
          members={members}
          groupCategories={groupCategories}
          ownRows={ownRows}
          busy={busy}
          onPatch={changes => patchRow(index, changes)}
          onExclude={() =>
            onRowsChange(current => current.filter(other => other.clientId !== row.clientId))
          }
        />
      ))}
      <button className="primary" disabled={busy} onClick={onSubmit}>
        확인한 내역 {rows.length}건 등록
      </button>
    </fieldset>
  );
}
