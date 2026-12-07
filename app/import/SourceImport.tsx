import { useId, useState } from 'react';
import { FileUp } from 'lucide-react';
import {
  extractionDisclosure,
  extractionDisclosureLine,
} from '../../domain/extraction/jev-extraction';
import { importTextLimit } from '../../domain/extraction/import-limits';
import type { GroupCategory, Transaction } from '../../domain/contracts';
import { Disclosure } from '../design/Disclosure';
import { CategoryConsent, type CategoryConsentState } from './CategoryConsent';
import { ImportDraftControls } from './ImportDraftControls';
import { ImportPreview, type PreviewRow } from './ImportPreview';
import { ImportSteps, type SourcePath } from './ImportSteps';
import { IssuerStatus } from './IssuerStatus';
import { StatementPartPicker } from './StatementPartPicker';
import { TableImportReview } from './TableImportReview';
import type { SaveTransactions } from './transaction-save';
import type { SourceImport as SourceImportState } from './useSourceImport';

/** Pasted, file or captured card text, read by Jev or as a table, and the rows to review. */
export function SourceImport({
  sourceImport,
  busy,
  members,
  groupCategories,
  ownRows,
  categoryConsent,
  onBusy,
  onSave,
}: {
  sourceImport: SourceImportState;
  busy: boolean;
  members: { id: string; name: string }[];
  groupCategories: GroupCategory[];
  ownRows: Transaction[];
  categoryConsent: CategoryConsentState;
  onBusy: (busy: boolean) => void;
  onSave: SaveTransactions;
}) {
  const { input, raw, fileReading, previewRows, tableReviewOpen } = sourceImport;
  const captured = input.type === 'capture';
  const categoriesAgreed = categoryConsent.status === 'agreed';
  const fileParts = input.type === 'file' ? input.fileParts : null;
  const [reviewPath, setReviewPath] = useState<SourcePath>('read');
  // The rows the user stepped back from; new rows are a new array, so they open the review again.
  const [revisitedRows, setRevisitedRows] = useState<readonly PreviewRow[] | null>(null);
  const reviewing = previewRows.length > 0 && revisitedRows !== previewRows;

  const draftControls = !captured && (
    <ImportDraftControls
      failed={sourceImport.draft.failed}
      discardPromptOpen={sourceImport.discardPromptOpen}
      hasSavedDraft={sourceImport.draft.savedDraft !== null}
      reviewKept={sourceImport.reviewKept && previewRows.length > 0}
      notice={sourceImport.notice}
      busy={busy}
      fileReading={fileReading}
      canKeep={sourceImport.canKeepDraft}
      onReload={() => void sourceImport.reloadDraft()}
      onDiscardPromptChange={sourceImport.setDiscardPromptOpen}
      onConfirmDiscard={() => void sourceImport.repairDraft()}
      onRestore={sourceImport.restoreDraft}
      onDelete={() => void sourceImport.deleteDraft()}
      onKeep={() => void sourceImport.keepDraft()}
    />
  );
  const consent = <CategoryConsent consent={categoryConsent} disabled={busy} />;
  const partPicker = fileParts && (
    <StatementPartPicker
      parts={fileParts.parts}
      selectedIndex={fileParts.selectedIndex}
      disabled={busy || fileReading}
      onSelect={sourceImport.selectFilePart}
    />
  );

  if (tableReviewOpen)
    return (
      <TableImportReview
        key={raw}
        raw={raw}
        busy={busy || fileReading}
        onBusy={onBusy}
        categorySuggestions={sourceImport.categorySuggestions}
        categoriesAgreed={categoriesAgreed}
        onClose={sourceImport.toggleTableReview}
        onApply={async (rows, categoryFailure) => {
          setReviewPath('table');
          await sourceImport.applyTable(rows, categoryFailure);
        }}
      >
        {draftControls}
        {partPicker}
        {consent}
      </TableImportReview>
    );

  if (reviewing)
    return (
      <>
        <ImportSteps current="review" path={reviewPath} />
        {draftControls}
        {consent}
        <ImportPreview
          rows={previewRows}
          unreadLines={sourceImport.unreadLines}
          onRowsChange={sourceImport.setPreviewRows}
          bulkPeople={sourceImport.bulkPeople}
          onBulkPeopleChange={sourceImport.changeBulkPeople}
          bulkIssuer={sourceImport.bulkIssuer}
          onBulkIssuerChange={sourceImport.setBulkIssuer}
          members={members}
          groupCategories={groupCategories}
          ownRows={ownRows}
          busy={busy}
          disabled={busy || fileReading}
          problems={sourceImport.problems}
          saveError={sourceImport.previewSaveError}
          onClassify={categoriesAgreed ? () => void sourceImport.classify() : undefined}
          onBack={() => setRevisitedRows(previewRows)}
          onSubmit={() => void sourceImport.submit(onSave)}
        />
      </>
    );

  return (
    <>
      <ImportSteps current="input" path="read" />
      {draftControls}
      <div className="source-text-field">
        {sourceImport.issuerPath && <IssuerStatus path={sourceImport.issuerPath} />}
        <label>
          카드 사용 원문
          <textarea
            aria-label="카드 사용 원문"
            value={raw}
            readOnly={captured}
            disabled={busy}
            maxLength={importTextLimit}
            rows={5}
            onChange={event => sourceImport.paste(event.target.value)}
            placeholder="카드사에서 복사한 사용 내역을 붙여넣으세요"
          />
        </label>
      </div>
      {!captured && (
        <StatementFileDrop disabled={busy} onFile={file => void sourceImport.readFile(file)} />
      )}
      {partPicker}
      {!captured && (
        <button
          disabled={busy || fileReading || !raw.trim()}
          onClick={sourceImport.toggleTableReview}
        >
          표 구조 확인
        </button>
      )}
      <Disclosure line={extractionDisclosureLine}>
        <p>{extractionDisclosure}</p>
      </Disclosure>
      {consent}
      <ReadAction
        busy={busy}
        blockedReason={readBlockedReason(raw, fileReading)}
        readRowCount={previewRows.length}
        onShowRead={() => setRevisitedRows(null)}
        onRead={() => void sourceImport.extract()}
      />
    </>
  );
}

const statementFileTypes = '.txt,.csv,.tsv,.xls,.xlsx';

/** A statement file picked or dropped: the transparent input covers the zone, so a drop lands on it. */
function StatementFileDrop({
  disabled,
  onFile,
}: {
  disabled: boolean;
  onFile: (file: File | undefined) => void;
}) {
  return (
    <div className="file-drop">
      <FileUp size={20} aria-hidden="true" />
      <span>
        <strong>파일 선택</strong> 또는 끌어다 놓기
      </span>
      <small>xlsx · xls · csv · tsv · txt</small>
      <input
        type="file"
        aria-label="내역 파일"
        accept={statementFileTypes}
        disabled={disabled}
        onChange={event => onFile(event.target.files?.[0])}
      />
    </div>
  );
}

/** Why the source cannot be read yet, or null when it can. */
function readBlockedReason(raw: string, fileReading: boolean): string | null {
  if (fileReading) return '파일을 읽는 중이에요';
  if (!raw.trim()) return '원문을 붙여넣거나 파일을 고르세요';
  return null;
}

/** The read action; while the source is not ready it stays focusable and says why. */
function ReadAction({
  busy,
  blockedReason,
  readRowCount,
  onShowRead,
  onRead,
}: {
  busy: boolean;
  blockedReason: string | null;
  /** Rows already read from this text, which the user stepped back from. */
  readRowCount: number;
  onShowRead: () => void;
  onRead: () => void;
}) {
  const reasonId = useId();

  return (
    <div className="import-actions pinned">
      {readRowCount > 0 && (
        <button className="secondary" disabled={busy} onClick={onShowRead}>
          읽은 내역 {readRowCount}건 보기
        </button>
      )}
      {blockedReason && (
        <p id={reasonId} className="action-reason">
          {blockedReason}
        </p>
      )}
      <button
        className="primary"
        disabled={busy}
        aria-disabled={blockedReason ? true : undefined}
        aria-describedby={blockedReason ? reasonId : undefined}
        onClick={() => {
          if (!blockedReason) onRead();
        }}
      >
        {busy ? '처리 중…' : 'Jev로 내역 읽기'}
      </button>
    </div>
  );
}

/** Where the last Jev read stopped, while the text it failed on is still the source. */
export function ReadFailureNotice({ sourceImport }: { sourceImport: SourceImportState }) {
  const { failedSection } = sourceImport;
  if (!failedSection || failedSection.raw !== sourceImport.raw) return null;

  return (
    <section aria-label="읽지 못한 원문 확인">
      <h3>
        읽지 못한 부분 · {failedSection.index}/{failedSection.count}
      </h3>
      <p>
        아래 부분을 포함해 전체 원문을 확인한 뒤 다시 읽어 주세요. 일부 결과만 등록하지 않았어요.
      </p>
      <details>
        <summary>읽지 못한 원문 보기</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {failedSection.excerpt}
        </pre>
      </details>
    </section>
  );
}

/** Jev's read and categorization progress, and a file still being read. */
export function SourceImportProgress({
  sourceImport,
  busy,
}: {
  sourceImport: SourceImportState;
  busy: boolean;
}) {
  const { progress, categorizing, fileReading } = sourceImport;

  return (
    <>
      {busy && !categorizing && progress && (
        <p role="status" className="muted">
          {progress}
        </p>
      )}
      {categorizing && (
        <div className="table-category-progress">
          <p role="status">{progress}</p>
          <button className="secondary" onClick={sourceImport.stopCategorizing}>
            분류 제안 중지
          </button>
        </div>
      )}
      {fileReading && (
        <p role="status" className="muted">
          선택한 파일을 읽고 있어요…
        </p>
      )}
    </>
  );
}
