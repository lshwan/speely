import {
  maximumInstallmentMonths,
  type GroupCategory,
  type Transaction,
} from '../../domain/contracts';
import {
  repeatedIssue,
  reviewNoteIssues,
  yearInferredIssue,
} from '../../domain/extraction/review-notes';
import type { UnreadLine } from '../../domain/extraction/unread-lines';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, CircleAlert, Undo2 } from 'lucide-react';
import { CategorySelect, categoryLabel } from '../ledger/CategorySelect';
import { AmountInput } from './AmountInput';
import { StepActions } from './ImportSteps';
import { PeopleFields, type People } from '../ledger/PeopleFields';
import { RefundLink } from './RefundLink';
import {
  sumReviewedRows,
  type PreviewField,
  type PreviewProblems,
  type ReviewedRow,
} from '../../domain/import-review';

/** One read row the user reviews and corrects before it is imported. */
export type PreviewRow = ReviewedRow &
  People & {
    sourceExcerpt: string;
    sectionIndex: number;
    sectionCount: number;
    issues: string[];
  };

type PreviewRowsUpdate = (current: PreviewRow[]) => PreviewRow[];

type Member = { id: string; name: string };

const fieldLabels: Record<PreviewField, string> = {
  merchant: '가맹점',
  amount: '금액',
  date: '날짜',
  time: '시간',
  issuer: '카드사',
  currency: '통화',
  kind: '거래 종류',
  installments: '할부 개월',
  category: '카테고리',
  people: '사람',
  refund: '환불 원거래',
};

function draftElementId(clientId: string): string {
  return `import-draft-${clientId}`;
}

function fieldList(fields: Iterable<PreviewField>): string {
  return [...new Set(fields)].map(field => fieldLabels[field]).join(', ');
}

/** The count of rows to fix and every field they need, shown beside the register button. */
function problemSummary(problems: PreviewProblems): string {
  const fields = fieldList([...problems.values()].flat());
  const count = `확인이 필요한 내역 ${problems.size}건`;
  return fields ? `${count} · ${fields}` : count;
}

/** An alert scrolled into view when it appears, since rows above it can push it off screen. */
function RevealedAlert({ className, children }: { className: string; children: ReactNode }) {
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alertRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <div ref={alertRef} className={className} role="alert">
      {children}
    </div>
  );
}

function kindFromChoice(choice: string): PreviewRow['kind'] {
  return choice === 'purchase' || choice === 'refund' ? choice : null;
}

function numberOrNull(input: string): number | null {
  return input ? Number(input) : null;
}

/** Whether the date still needs the user, or took its year from the day the text was read. */
function DateNote({ row }: { row: PreviewRow }) {
  if (row.date === null) return <small>날짜 입력 필요</small>;
  if (!row.issues.includes(yearInferredIssue)) return null;
  return <small>연도 추정 · 원문 {row.evidence.date}</small>;
}

function PreviewRowFields({
  row,
  position,
  problems,
  members,
  groupCategories,
  ownRows,
  busy,
  onPatch,
  onExclude,
}: {
  row: PreviewRow;
  position: number;
  problems: readonly PreviewField[] | undefined;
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

  const invalid = (field: PreviewField) => problems?.includes(field) || undefined;

  return (
    <>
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
            aria-invalid={invalid('merchant')}
            maxLength={120}
            onChange={event => onPatch({ merchant: event.target.value })}
          />
        </label>
        <div className="amount-cell">
          <AmountInput
            label="금액"
            kindFieldLabel="거래 종류"
            initialTyped={row.amount === null ? '' : String(row.amount)}
            amountWon={row.amount}
            placeholder="입력 필요"
            invalid={invalid('amount') || row.amount === null || undefined}
            showProblem
            onAmount={amountWon => onPatch({ amount: amountWon })}
          />
        </div>
        <label>
          날짜
          <input
            type="date"
            value={row.date ?? ''}
            aria-invalid={invalid('date')}
            onChange={event =>
              onPatch({
                date: event.target.value || null,
                issues: row.issues.filter(issue => issue !== yearInferredIssue),
              })
            }
          />
        </label>
        <label>
          시간
          <input
            type="time"
            value={row.time ?? ''}
            aria-invalid={invalid('time')}
            onChange={event => onPatch({ time: event.target.value || null })}
          />
        </label>
        <label>
          카드사
          <input
            maxLength={40}
            value={row.issuer ?? ''}
            aria-invalid={invalid('issuer')}
            onChange={event => onPatch({ issuer: event.target.value })}
          />
        </label>
        <label>
          통화
          <select
            value={row.currency ?? ''}
            aria-invalid={invalid('currency')}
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
            aria-invalid={invalid('kind')}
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
            aria-invalid={invalid('installments')}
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
      <DateNote row={row} />
      {row.issues.includes(repeatedIssue) && <small>같은 줄 반복 · 중복일 수 있어요</small>}
      {row.issues.some(issue => !reviewNoteIssues.has(issue)) && (
        <small>원문 근거가 부족한 값이 있어요. 위 정보를 원문과 비교해 확인하세요.</small>
      )}
      <button className="text-button" onClick={onExclude}>
        이 내역 제외
      </button>
    </>
  );
}

/** Whether a row carries a note the user should look at: no date, a guessed year, a repeated line or thin evidence. */
function needsLook(row: PreviewRow): boolean {
  return (
    row.date === null ||
    row.amount === null ||
    row.issues.includes(yearInferredIssue) ||
    row.issues.includes(repeatedIssue) ||
    row.issues.some(issue => !reviewNoteIssues.has(issue))
  );
}

/** The row as one compact line: what it is, how much, when, and whether it needs a fix. */
function PreviewRowSummary({
  row,
  position,
  needsFix,
  open,
  editorId,
  groupCategories,
  onToggle,
}: {
  row: PreviewRow;
  position: number;
  needsFix: boolean;
  open: boolean;
  editorId: string;
  groupCategories: GroupCategory[];
  onToggle: () => void;
}) {
  const merchant = row.merchant?.trim() || '가맹점 없음';
  const amount = row.amount === null ? '금액 없음' : `${row.amount.toLocaleString('ko-KR')}원`;
  const date = row.date ?? '날짜 없음';
  const category = row.category
    ? categoryLabel({ ...row, category: row.category }, groupCategories)
    : '';

  return (
    <button
      type="button"
      className="draft-summary"
      aria-expanded={open}
      aria-controls={editorId}
      onClick={onToggle}
    >
      <span className="draft-index" aria-hidden="true">
        {position}
      </span>
      <span className="draft-what">
        <span className="draft-merchant">{merchant}</span>
        <span className="draft-meta">
          {date}
          {category && ` · ${category}`}
          {row.issuer && ` · ${row.issuer}`}
        </span>
      </span>
      {row.kind === 'refund' && <Undo2 className="draft-refund" size={15} aria-label="취소·환불" />}
      <span className="draft-amount money">{amount}</span>
      {needsFix && <CircleAlert className="draft-flag" size={16} aria-hidden="true" />}
      <ChevronDown className="draft-chevron" size={16} aria-hidden="true" />
    </button>
  );
}

/** One read row: compact and read-only until tapped, then its fields to correct. */
function PreviewRowItem({
  row,
  position,
  problems,
  open,
  onToggle,
  ...editor
}: {
  row: PreviewRow;
  position: number;
  problems: readonly PreviewField[] | undefined;
  open: boolean;
  onToggle: () => void;
  members: Member[];
  groupCategories: GroupCategory[];
  ownRows: Transaction[];
  busy: boolean;
  onPatch: (changes: Partial<PreviewRow>) => void;
  onExclude: () => void;
}) {
  const editorId = useId();
  const expanded = open;
  const classNames = ['draft', problems ? 'needs-fix' : '', expanded ? 'open' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div
      id={draftElementId(row.clientId)}
      className={classNames}
      tabIndex={problems ? -1 : undefined}
    >
      <PreviewRowSummary
        row={row}
        position={position}
        needsFix={problems !== undefined}
        open={expanded}
        editorId={editorId}
        groupCategories={editor.groupCategories}
        onToggle={onToggle}
      />
      {problems && (
        <p className="draft-problem">
          <CircleAlert size={16} aria-hidden="true" />
          {problems.length > 0 ? `확인 필요 · ${fieldList(problems)}` : '확인 필요'}
        </p>
      )}
      {/* Collapsed editors stay mounted, so a typed amount survives folding the row. */}
      <div
        id={editorId}
        className="draft-editor"
        role="group"
        aria-label={`${position}번 내역 수정`}
        hidden={!expanded}
      >
        <PreviewRowFields row={row} position={position} problems={problems} {...editor} />
      </div>
    </div>
  );
}

/** Pasted lines that became no draft, so every line is accounted for. */
function UnreadLines({ lines }: { lines: readonly UnreadLine[] }) {
  if (!lines.length) return null;

  return (
    <details className="unread-lines">
      <summary>읽지 않은 줄 {lines.length}</summary>
      <ul>
        {lines.map(line => (
          <li key={`${line.sectionIndex}:${line.lineNumber}`}>
            <small>결제로 읽지 않음</small> {line.text}
          </li>
        ))}
      </ul>
      <small>필요하면 직접 기록하세요.</small>
    </details>
  );
}

/** People and card issuer set on every row at once. */
function BulkTools({
  rowCount,
  bulkPeople,
  onBulkPeopleChange,
  bulkIssuer,
  onBulkIssuerChange,
  members,
  busy,
  onRowsChange,
}: {
  rowCount: number;
  bulkPeople: People;
  onBulkPeopleChange: (people: People) => void;
  bulkIssuer: string;
  onBulkIssuerChange: (issuer: string) => void;
  members: Member[];
  busy: boolean;
  onRowsChange: (update: PreviewRowsUpdate) => void;
}) {
  return (
    <details className="bulk-tools">
      <summary>
        한 번에 바꾸기
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="bulk-tools-body">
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
          <div className="bulk-issuer">
            <label>
              적용할 카드사
              <input
                maxLength={40}
                value={bulkIssuer}
                onChange={event => onBulkIssuerChange(event.target.value)}
              />
            </label>
            <button
              disabled={busy || !bulkIssuer.trim()}
              onClick={() =>
                onRowsChange(current => current.map(row => ({ ...row, issuer: bulkIssuer.trim() })))
              }
            >
              미리보기 {rowCount}건의 카드사 변경
            </button>
          </div>
        </fieldset>
      </div>
    </details>
  );
}

/** The rows' count and exact net; rows left out of the net for want of an amount are flagged beside it. */
function DraftsTotal({ rows }: { rows: readonly PreviewRow[] }) {
  const { netWon, rowsWithoutAmount } = sumReviewedRows(rows);

  return (
    <h3>
      {rows.length}건 <span className="money">{netWon.toLocaleString('ko-KR')}원</span>
      {rowsWithoutAmount > 0 && (
        <>
          {' '}
          <span className="total-incomplete">
            <CircleAlert size={14} aria-hidden="true" />
            금액 없음 {rowsWithoutAmount}건
          </span>
        </>
      )}
    </h3>
  );
}

/** The read rows, with bulk corrections, for the user to check before importing them. */
export function ImportPreview({
  rows,
  categoryConsent,
  unreadLines,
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
  problems,
  saveError,
  onClassify,
  onBack,
  onSubmit,
}: {
  rows: PreviewRow[];
  categoryConsent: ReactNode;
  unreadLines: readonly UnreadLine[];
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
  problems: PreviewProblems;
  saveError: string;
  onClassify?: () => void;
  onBack: () => void;
  onSubmit: () => void;
}) {
  // The user's own open or folded choice per row; a row with no choice opens while it needs a fix or a look.
  const [openChoices, setOpenChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  // The jump waits a render: the row's editor is still hidden when the row is opened.
  const pendingProblemFocus = useRef<string | null>(null);

  useEffect(() => {
    const clientId = pendingProblemFocus.current;
    if (!clientId) return;
    pendingProblemFocus.current = null;
    const draft = document.getElementById(draftElementId(clientId));
    const firstInvalid = draft?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? draft;
    firstInvalid?.scrollIntoView({ block: 'center' });
    firstInvalid?.focus({ preventScroll: true });
  });

  function chooseOpen(clientId: string, open: boolean) {
    setOpenChoices(current => new Map(current).set(clientId, open));
  }

  function patchRow(clientId: string, changes: Partial<PreviewRow>) {
    // An edit keeps its row open, even once the fix clears the problem that opened it.
    chooseOpen(clientId, true);
    onRowsChange(current =>
      current.map(row => (row.clientId === clientId ? { ...row, ...changes } : row)),
    );
  }

  function showFirstProblem() {
    const firstRow = rows.find(row => problems.has(row.clientId));
    if (!firstRow) return;

    chooseOpen(firstRow.clientId, true);
    pendingProblemFocus.current = firstRow.clientId;
  }

  return (
    <section className="drafts import-step" aria-label="가져온 내역 확인">
      <fieldset className="import-step-body" disabled={disabled}>
        <div className="drafts-heading">
          <DraftsTotal rows={rows} />
          {onClassify && (
            <button type="button" className="secondary" onClick={onClassify}>
              분류 다시 제안받기
            </button>
          )}
        </div>
        <div className="step-scroll draft-list" role="group" aria-label="가져온 내역">
          {categoryConsent}
          <BulkTools
            rowCount={rows.length}
            bulkPeople={bulkPeople}
            onBulkPeopleChange={onBulkPeopleChange}
            bulkIssuer={bulkIssuer}
            onBulkIssuerChange={onBulkIssuerChange}
            members={members}
            busy={busy}
            onRowsChange={onRowsChange}
          />
          <UnreadLines lines={unreadLines} />
          {rows.map((row, index) => {
            const rowProblems = problems.get(row.clientId);
            const open =
              openChoices.get(row.clientId) ?? (rowProblems !== undefined || needsLook(row));
            return (
              <PreviewRowItem
                key={row.clientId}
                row={row}
                position={index + 1}
                problems={rowProblems}
                open={open}
                onToggle={() => chooseOpen(row.clientId, !open)}
                members={members}
                groupCategories={groupCategories}
                ownRows={ownRows}
                busy={busy}
                onPatch={changes => patchRow(row.clientId, changes)}
                onExclude={() =>
                  onRowsChange(current => current.filter(other => other.clientId !== row.clientId))
                }
              />
            );
          })}
        </div>
        <StepActions>
          {problems.size > 0 && (
            <RevealedAlert className="save-problems">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{problemSummary(problems)}</span>
              <button type="button" className="secondary" onClick={showFirstProblem}>
                첫 내역으로 이동
              </button>
            </RevealedAlert>
          )}
          {saveError && (
            <RevealedAlert key={saveError} className="error">
              {saveError}
            </RevealedAlert>
          )}
          <button type="button" className="secondary" onClick={onBack}>
            이전
          </button>
          <button className="primary" disabled={busy} onClick={onSubmit}>
            확인한 내역 {rows.length}건 등록
          </button>
        </StepActions>
      </fieldset>
    </section>
  );
}
