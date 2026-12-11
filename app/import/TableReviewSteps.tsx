import { useId } from 'react';
import { CircleAlert } from 'lucide-react';
import {
  amountSignFilterSchema,
  isNegativeAmount,
  tableRowKindChoiceSchema,
  tableSelectionSignProblem,
  tableSelectionTotalWon,
  type AmountSignFilter,
  type readImportTable,
  type TablePreviewRow,
  type TableRowKindChoice,
} from '../../domain/extraction/table-import';
import type { TableMapping } from '../../domain/extraction/table-mapping';
import { previewRowLimit } from '../../domain/extraction/import-limits';
import { StepActions, StepNext } from './ImportSteps';

type ImportTable = ReturnType<typeof readImportTable>;

/** The rows the table offers and which of them the user picked. */
export type TableRowChoice = {
  rows: readonly TablePreviewRow[];
  selected: readonly number[];
  amountSign: AmountSignFilter;
  onSelect: (rowIndexes: number[]) => void;
  onAmountSign: (sign: AmountSignFilter) => void;
  onClear: () => void;
};

const columnChoices = [
  ['merchantColumn', '가맹점 열'],
  ['amountColumn', '이용금액 열'],
  ['dateColumn', '거래 날짜 열'],
] as const;

const sampleRowCount = 3;

function isMapped(mapping: TableMapping): boolean {
  return mapping.merchantColumn > 0 && mapping.amountColumn > 0 && mapping.dateColumn > 0;
}

function columnsBlockedReason(mapping: TableMapping, readableCount: number): string | null {
  if (!isMapped(mapping)) return '가맹점·이용금액·날짜 열을 골라 주세요';
  if (readableCount === 0) return '읽을 수 있는 행이 없어요 · 열과 연도를 확인해 주세요';
  return null;
}

/** Step 1: which row holds the column titles and which columns hold the payment, with a live sample. */
export function TableColumnsStep({
  table,
  header,
  mapping,
  year,
  preview,
  notice,
  onHeader,
  onMapping,
  onYear,
  onSuggest,
  onBack,
  onNext,
}: {
  table: ImportTable;
  header: number;
  mapping: TableMapping;
  year: string;
  preview: readonly TablePreviewRow[];
  notice: string;
  onHeader: (header: number) => void;
  onMapping: (mapping: TableMapping) => void;
  onYear: (year: string) => void;
  onSuggest: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const headers = table[header]?.cells ?? [];
  const readableCount = preview.filter(row => !row.reason).length;

  return (
    <>
      <div className="step-scroll column-step">
        <div className="column-header-row">
          <label>
            열 제목이 있는 행
            <select value={header} onChange={event => onHeader(Number(event.target.value))}>
              {table.map((row, rowIndex) => (
                <option key={row.raw + String(rowIndex)} value={rowIndex}>
                  {rowIndex + 1}행 · {row.cells.filter(Boolean).join(' / ').slice(0, 100)}
                </option>
              ))}
            </select>
          </label>
          <button className="secondary" onClick={onSuggest}>
            열 제안받기
          </button>
        </div>
        {notice && <p role="status">{notice}</p>}
        <div className="column-grid">
          {columnChoices.map(([key, label]) => (
            <label key={key}>
              {label}
              <select
                value={mapping[key]}
                onChange={event => onMapping({ ...mapping, [key]: Number(event.target.value) })}
              >
                <option value={0}>확인 필요</option>
                {headers.map((title, columnIndex) => (
                  <option
                    key={`${String(columnIndex)}:${title}`}
                    value={columnIndex + 1}
                    disabled={!title.trim()}
                  >
                    {columnIndex + 1}열 · {title || '빈 제목'}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label>
            연도가 없는 날짜에 적용할 연도
            <input
              inputMode="numeric"
              maxLength={4}
              value={year}
              placeholder="원문에서 확인"
              onChange={event => onYear(event.target.value)}
            />
          </label>
        </div>
        <ColumnSample rows={preview.slice(0, sampleRowCount)} />
      </div>
      <StepActions>
        <button className="secondary" onClick={onBack}>
          표 확인 닫기
        </button>
        <StepNext
          label="다음"
          blockedReason={columnsBlockedReason(mapping, readableCount)}
          onNext={onNext}
        />
      </StepActions>
    </>
  );
}

/** The first rows as the chosen columns read them, so a wrong column shows at once. */
function ColumnSample({ rows }: { rows: readonly TablePreviewRow[] }) {
  if (!rows.length) return null;

  return (
    <table className="column-sample" aria-label="읽은 모습">
      <thead>
        <tr>
          <th scope="col">가맹점</th>
          <th scope="col">이용금액</th>
          <th scope="col">날짜</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.rowIndex} className={row.reason ? 'unreadable' : undefined}>
            <td>{row.merchant || '—'}</td>
            <td className="money">
              {row.amount === null
                ? row.amountText || '—'
                : `${row.amount.toLocaleString('ko-KR')}원`}
            </td>
            <td>{row.date ?? (row.dateText || '—')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function eligibleRows(choice: TableRowChoice): readonly TablePreviewRow[] {
  const readable = choice.rows.filter(row => !row.reason);
  switch (choice.amountSign) {
    case 'positive':
      return readable.filter(row => !isNegativeAmount(row));
    case 'negative':
      return readable.filter(isNegativeAmount);
    case 'all':
      return readable;
    default: {
      const unhandled: never = choice.amountSign;
      return unhandled;
    }
  }
}

/** How many readable rows are left out, on the base the sign choice counts, then the unreadable ones. */
function exclusionLabel(rows: readonly TablePreviewRow[], selectedCount: number): string {
  const readableCount = rows.filter(row => !row.reason).length;
  const unreadableCount = rows.length - readableCount;
  const excluded = `${String(readableCount - selectedCount)}개 제외`;
  return unreadableCount ? `${excluded} · 읽지 못한 행 ${String(unreadableCount)}개` : excluded;
}

function firstRowIndexes(rows: readonly TablePreviewRow[], start: number): number[] {
  return rows.slice(start, start + previewRowLimit).map(row => row.rowIndex);
}

/** Step 2: which rows become payments; the list scrolls inside its own region. */
export function TableRowsStep({
  choice,
  onBack,
  onNext,
}: {
  choice: TableRowChoice;
  onBack: () => void;
  onNext: () => void;
}) {
  const { rows, selected } = choice;
  const readable = rows.filter(row => !row.reason);
  const eligible = eligibleRows(choice);
  const overLimit = eligible.length > previewRowLimit;

  return (
    <>
      <div className="row-tools">
        <button
          className="secondary"
          disabled={!eligible.length}
          onClick={() => choice.onSelect(firstRowIndexes(eligible, 0))}
        >
          {overLimit
            ? '날짜·금액을 읽을 수 있는 앞의 100개 행 선택'
            : '날짜·금액을 읽을 수 있는 행 선택'}
        </button>
        <button className="secondary" onClick={choice.onClear}>
          행 선택 해제
        </button>
        <AmountSignChoice choice={choice} readable={readable} />
        {overLimit && <RowBatchChoice eligible={eligible} onSelect={choice.onSelect} />}
      </div>
      <p className="row-count">
        {selected.length}개 선택 · {exclusionLabel(rows, selected.length)}
      </p>
      {overLimit && <p role="status">한 번에 100건까지 가져올 수 있어요.</p>}
      <div className="step-scroll table-rows" role="group" aria-label="표의 행">
        {rows.map(row => (
          <TableRowTick key={row.rowIndex} row={row} choice={choice} />
        ))}
      </div>
      <StepActions>
        <button className="secondary" onClick={onBack}>
          이전
        </button>
        <StepNext
          label="다음"
          blockedReason={selected.length ? null : '가져올 행을 골라 주세요'}
          onNext={onNext}
        />
      </StepActions>
    </>
  );
}

function TableRowTick({ row, choice }: { row: TablePreviewRow; choice: TableRowChoice }) {
  const { selected } = choice;
  const checked = selected.includes(row.rowIndex);
  const full = selected.length >= previewRowLimit && !checked;

  return (
    <label className={row.reason ? 'table-choice unreadable' : 'table-choice'}>
      <input
        type="checkbox"
        aria-label={`${row.rowIndex + 1}행 포함`}
        disabled={!!row.reason || full}
        checked={checked}
        onChange={event =>
          choice.onSelect(
            event.target.checked
              ? [...selected, row.rowIndex]
              : selected.filter(rowIndex => rowIndex !== row.rowIndex),
          )
        }
      />
      <span className="row-number">{row.rowIndex + 1}</span>
      <span className="row-merchant">{row.merchant || '빈 행'}</span>
      <span className="row-amount money">{row.amountText}</span>
      <span className="row-date">{row.date ?? row.dateText}</span>
      {row.reason && (
        <span className="row-reason">
          <CircleAlert size={14} aria-hidden="true" />
          제외: {row.reason}
        </span>
      )}
    </label>
  );
}

function AmountSignChoice({
  choice,
  readable,
}: {
  choice: TableRowChoice;
  readable: readonly TablePreviewRow[];
}) {
  const positiveCount = readable.filter(row => !isNegativeAmount(row)).length;
  const negativeCount = readable.length - positiveCount;
  if (!positiveCount || !negativeCount) return null;

  return (
    <select
      aria-label="금액 부호별 행 선택"
      value={choice.amountSign}
      onChange={event => {
        const parsedSign = amountSignFilterSchema.safeParse(event.target.value);
        if (!parsedSign.success) return;
        choice.onAmountSign(parsedSign.data);
        choice.onSelect(
          firstRowIndexes(eligibleRows({ ...choice, amountSign: parsedSign.data }), 0),
        );
      }}
    >
      <option value="all">전체 · {readable.length}개</option>
      <option value="positive">양수 금액 · {positiveCount}개</option>
      <option value="negative">음수 금액 · {negativeCount}개</option>
    </select>
  );
}

function RowBatchChoice({
  eligible,
  onSelect,
}: {
  eligible: readonly TablePreviewRow[];
  onSelect: (rowIndexes: number[]) => void;
}) {
  const batchStarts = Array.from(
    { length: Math.ceil(eligible.length / previewRowLimit) },
    (_, batch) => batch * previewRowLimit,
  );

  return (
    <select
      aria-label="다른 행 묶음 선택"
      value=""
      onChange={event => {
        if (!event.target.value) return;
        onSelect(firstRowIndexes(eligible, Number(event.target.value)));
      }}
    >
      <option value="">선택하면 현재 선택한 행을 바꿉니다</option>
      {batchStarts.map(start => (
        <option key={start} value={String(start)}>
          {start + 1}~{Math.min(start + previewRowLimit, eligible.length)}번째 읽을 수 있는 행
        </option>
      ))}
    </select>
  );
}

function approveBlockedReason({
  selectedRows,
  issuer,
  kind,
  confirmed,
}: {
  selectedRows: readonly TablePreviewRow[];
  issuer: string;
  kind: TableRowKindChoice;
  confirmed: boolean;
}): string | null {
  if (!selectedRows.length) return '가져올 행을 골라 주세요';
  if (!issuer.trim()) return '카드사를 적어 주세요';
  if (!kind) return '거래 종류를 골라 주세요';
  const signProblem = tableSelectionSignProblem(selectedRows, kind);
  if (signProblem) return signProblem;
  if (!confirmed) return '확인란을 체크해 주세요';
  return null;
}

/** Step 3: what the selected rows are, and the user's confirmation before they become drafts. */
export function TableApproveStep({
  rows,
  selected,
  issuer,
  kind,
  installments,
  confirmed,
  notice,
  onIssuer,
  onKind,
  onInstallments,
  onConfirmed,
  onBack,
  onApply,
}: {
  rows: readonly TablePreviewRow[];
  selected: readonly number[];
  issuer: string;
  kind: TableRowKindChoice;
  installments: number;
  confirmed: boolean;
  notice: string;
  onIssuer: (issuer: string) => void;
  onKind: (kind: TableRowKindChoice) => void;
  onInstallments: (installments: number) => void;
  onConfirmed: (confirmed: boolean) => void;
  onBack: () => void;
  onApply: () => void;
}) {
  const reasonId = useId();
  const selectedRows = rows.filter(row => selected.includes(row.rowIndex));
  const blockedReason = approveBlockedReason({
    selectedRows,
    issuer,
    kind,
    confirmed,
  });

  return (
    <>
      <div className="step-scroll approve-step">
        <p className="table-summary">
          <strong>{selected.length}건</strong>
          <span className="money">
            {tableSelectionTotalWon(rows, selected, kind).toLocaleString('ko-KR')}원
          </span>
          <span className="muted">원화 · {exclusionLabel(rows, selected.length)}</span>
        </p>
        <div className="approve-grid">
          <label>
            이 표의 카드사
            <input maxLength={40} value={issuer} onChange={event => onIssuer(event.target.value)} />
          </label>
          <label>
            선택한 행의 거래 종류
            <select
              value={kind}
              onChange={event => {
                const choice = tableRowKindChoiceSchema.safeParse(event.target.value);
                if (choice.success) onKind(choice.data);
              }}
            >
              <option value="">확인 필요</option>
              <option value="purchase">소비</option>
              <option value="refund">취소·환불</option>
            </select>
          </label>
          <label>
            선택한 행의 할부개월
            <input
              type="number"
              min={1}
              max={60}
              value={installments}
              onChange={event => onInstallments(Number(event.target.value))}
            />
          </label>
        </div>
        <p className="muted hint">1개월은 일시불 · 종류나 할부가 다른 행은 따로 가져오세요</p>
        {notice && <p role="status">{notice}</p>}
        <label className="table-choice approval">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={event => onConfirmed(event.target.checked)}
          />
          선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.
        </label>
      </div>
      <StepActions>
        {blockedReason && (
          <p id={reasonId} className="action-reason">
            {blockedReason}
          </p>
        )}
        <button className="secondary" onClick={onBack}>
          이전
        </button>
        <button
          className="primary"
          disabled={blockedReason !== null}
          aria-describedby={blockedReason ? reasonId : undefined}
          onClick={onApply}
        >
          선택한 행으로 거래 미리보기
        </button>
      </StepActions>
    </>
  );
}
