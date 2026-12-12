import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react';
import { ClipboardPaste, CloudOff, PenLine, X } from 'lucide-react';
import type { DuplicateResolution } from '../../domain/duplicates';
import type { GroupCategory, Transaction, TransactionInput } from '../../domain/contracts';
import { sheetBackStep } from '../../domain/import-review';
import { awaitingReviewCount, type ImportOutcome } from '../../domain/import-outcome';
import type { CapturedRecord } from '../native/capture';
import type { PendingImport } from '../offline/import-outbox';
import type { CategoryConsentState } from './CategoryConsent';
import { DuplicateReviewForm, type DuplicateReviewState } from './DuplicateReviewForm';
import { ManualEntryForm } from './ManualEntryForm';
import { PendingImportRecovery, type PendingImportAction } from './PendingImportRecovery';
import { ReadFailureNotice, SourceImport, SourceImportProgress } from './SourceImport';
import { UnkeptReviewPrompt } from './UnkeptReviewPrompt';
import {
  duplicateReviewsIn,
  isRejectedSave,
  postTransactions,
  type ImportDelivery,
} from './transaction-save';
import { BackScope } from '../native/BackScope';
import { useBackLayer } from '../native/useBackHandler';
import { useCategorySuggestions } from './useCategorySuggestions';
import { useDialogActivity } from './useDialogActivity';
import { useDialogFocusTrap } from './useDialogFocusTrap';
import { useImportOutbox } from './useImportOutbox';
import { useManualEntry } from './useManualEntry';
import { useSourceImport } from './useSourceImport';

type ImportResult = ImportOutcome & { captureId: string | null };

type EntryMode = 'source' | 'manual';

/** What the dialog's body shows: a staged save to recover first, then duplicates, then entry. */
type DialogView =
  | { type: 'checking-outbox' }
  | { type: 'pending'; pending: PendingImport }
  | { type: 'duplicate-review'; review: DuplicateReviewState }
  | { type: 'entry'; mode: EntryMode };

const heldSaveNotice = '직접 기록을 저장했어요.';

/** Two saves made in one sitting, reported together once the sheet closes. */
function combinedResult(earlier: ImportResult, later: ImportResult): ImportResult {
  return {
    captureId: later.captureId ?? earlier.captureId,
    inserted: earlier.inserted + later.inserted,
    duplicates: earlier.duplicates + later.duplicates,
    awaitingReview: earlier.awaitingReview + later.awaitingReview,
  };
}

export function ImportDialog({
  open,
  group,
  onClose,
  onDone,
  initialCapture,
  rows,
  userId,
  members,
  groupCategories,
  delivery = 'send',
  resendQueued = false,
  categoryConsent,
}: {
  open: boolean;
  group: string;
  onClose: () => void;
  onDone: (result: ImportResult) => void;
  initialCapture?: CapturedRecord;
  rows: Transaction[];
  userId: string;
  members: { id: string; name: string }[];
  groupCategories: GroupCategory[];
  delivery?: ImportDelivery;
  resendQueued?: boolean;
  categoryConsent: CategoryConsentState;
}) {
  const activity = useDialogActivity();
  const { busy, error, setError, runBusy } = activity;
  const outbox = useImportOutbox(userId, group, setError);
  const categorySuggestions = useCategorySuggestions();
  const ownRows = rows.filter(row => row.ownerId === userId);
  const manual = useManualEntry({ userId, group, ownRows, activity });
  const sourceImport = useSourceImport({
    userId,
    group,
    open,
    initialCapture,
    categoriesAgreed: categoryConsent.status === 'agreed',
    categorySuggestions,
    activity,
  });
  const [duplicateReview, setDuplicateReview] = useState<DuplicateReviewState | null>(null);
  const [entryMode, setEntryMode] = useState<EntryMode>('source');
  const [unkeptClosePrompt, setUnkeptClosePrompt] = useState(false);
  const [heldCompletion, setHeldCompletion] = useState<ImportResult | null>(null);
  const { dialogRef, keepTabInDialog } = useDialogFocusTrap(open);
  const provideInnerBackScope = useBackLayer(open ? stepBack : null);

  async function persist(
    transactions: TransactionInput[],
    resolutions: DuplicateResolution[] = [],
  ) {
    const captureId = initialCapture?.id ?? null;
    if (delivery === 'hold-until-session-check') {
      await outbox.hold({ transactions, resolutions, captureId });
      await manual.clearSubmittedDraft(transactions);
      await sourceImport.clearSubmittedDraft(transactions);
      outbox.showQueued();
      return;
    }

    const staged = await outbox.stage({ transactions, resolutions, captureId });

    try {
      const results = await postTransactions(group, transactions, resolutions);
      // Reported after the save answers; the request never delays or fails the import.
      void categorySuggestions.sendFeedback(
        transactions.filter(transaction => transaction.source !== 'manual'),
      );
      await manual.clearSubmittedDraft(transactions);
      await sourceImport.clearSubmittedDraft(transactions);
      await outbox.removeQueued();
      finishImport(transactions, {
        captureId: staged.payload.captureId,
        inserted: results.filter(row => !row.duplicate).length,
        duplicates: results.filter(row => row.duplicate).length,
        awaitingReview: awaitingReviewCount(results),
      });
    } catch (caught) {
      const reviews = duplicateReviewsIn(caught);
      if (reviews) {
        outbox.hideRecovered();
        setDuplicateReview({ transactions, reviews, resolutions });
        return;
      }

      if (isRejectedSave(caught) && outbox.hasQueued()) {
        await outbox.removeQueued();
      } else {
        outbox.showQueued();
      }
      throw caught;
    }
  }

  async function resendPending(pending: PendingImport) {
    if (busy) return;

    setError('');
    await runBusy(() => persist(pending.payload.transactions, pending.payload.resolutions));
  }

  const queuedResendStarted = useRef(false);
  const resendQueuedOnce = useEffectEvent((pending: PendingImport) => {
    if (queuedResendStarted.current) return;

    queuedResendStarted.current = true;
    void resendPending(pending);
  });
  useEffect(() => {
    if (resendQueued && outbox.recovered) resendQueuedOnce(outbox.recovered);
  }, [resendQueued, outbox.recovered]);

  async function forgetPending(pending: PendingImport) {
    const confirmed = confirm(
      '기기에 보관한 재시도 요청을 삭제할까요? 이미 서버에 등록된 거래는 삭제되지 않습니다.',
    );
    if (!confirmed) return;

    await runBusy(async () => {
      await outbox.forget(pending);
      setError('');
      sourceImport.clearPreviewSaveError();
    });
  }

  async function submitDuplicateReview(review: DuplicateReviewState) {
    if (busy) return;

    setError('');
    await runBusy(() => persist(review.transactions, review.resolutions));
  }

  function leaveDuplicateReview() {
    setDuplicateReview(null);
    outbox.showQueuedIfResumed();
    setError('');
  }

  function openManualEntry() {
    manual.open();
    setEntryMode('manual');
  }

  /** Whether every read row is already staged on the device, by a failed save or a duplicate review. */
  function previewStagedOnDevice(): boolean {
    const staged = outbox.recovered?.payload.transactions ?? duplicateReview?.transactions;
    if (!staged) return false;

    const stagedIds = new Set(staged.map(transaction => transaction.clientId));
    return sourceImport.previewRows.every(row => stagedIds.has(row.clientId));
  }

  /** Completes a save, unless it left read rows that are neither saved nor kept: those ask first. */
  function finishImport(saved: readonly TransactionInput[], result: ImportResult) {
    const savedIds = new Set(saved.map(transaction => transaction.clientId));
    const leavesUnkeptRows =
      sourceImport.hasUnkeptReview &&
      !sourceImport.previewRows.every(row => savedIds.has(row.clientId));
    const completion = heldCompletion ? combinedResult(heldCompletion, result) : result;
    if (!leavesUnkeptRows) {
      onDone(completion);
      return;
    }

    setHeldCompletion(completion);
    manual.startNext();
    setEntryMode('source');
    sourceImport.setNotice(heldSaveNotice);
    setUnkeptClosePrompt(true);
  }

  function leavesUnkeptRowsOnClose(): boolean {
    return sourceImport.hasUnkeptReview && !previewStagedOnDevice();
  }

  function requestClose() {
    if (leavesUnkeptRowsOnClose()) {
      setUnkeptClosePrompt(true);
      return;
    }
    closeDialog();
  }

  function closeDialog() {
    setUnkeptClosePrompt(false);
    if (manual.resetIfUntouched()) setEntryMode('source');
    if (heldCompletion) onDone(heldCompletion);
    else onClose();
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      stepBack();
    }
    keepTabInDialog(event);
  }

  /** Escape and Android's Back: answer the keep prompt with 계속 확인, else close as the X does. */
  function stepBack() {
    const step = sheetBackStep({
      busy,
      askingToKeep: unkeptClosePrompt,
      leavesUnkeptRows: leavesUnkeptRowsOnClose(),
    });
    switch (step) {
      case 'wait':
        return;
      case 'stay':
        setUnkeptClosePrompt(false);
        return;
      case 'ask-before-closing':
        setUnkeptClosePrompt(true);
        return;
      case 'close':
        closeDialog();
        return;
      default: {
        const unhandled: never = step;
        return unhandled;
      }
    }
  }

  function pendingAction(pending: PendingImport): PendingImportAction {
    switch (delivery) {
      case 'send':
        return { type: 'resend', onResend: () => resendPending(pending) };
      case 'hold-until-session-check':
        return { type: 'held', onRecordMore: startNextHeldEntry };
      default: {
        const unhandled: never = delivery;
        return unhandled;
      }
    }
  }

  /** A held request has not been sent, so the next entry gets its own id and an empty form. */
  function startNextHeldEntry() {
    manual.startNext();
    sourceImport.forgetRows();
    setError('');
    outbox.hideRecovered();
  }

  function currentView(): DialogView {
    if (!outbox.ready) return { type: 'checking-outbox' };
    if (outbox.recovered) return { type: 'pending', pending: outbox.recovered };
    if (duplicateReview) return { type: 'duplicate-review', review: duplicateReview };
    return { type: 'entry', mode: entryMode };
  }

  function renderView(view: DialogView) {
    switch (view.type) {
      case 'checking-outbox':
        return <p role="status">기기의 등록 대기함을 확인하고 있어요.</p>;
      case 'pending':
        return (
          <PendingImportRecovery
            pending={view.pending}
            busy={busy}
            action={pendingAction(view.pending)}
            onForget={() => forgetPending(view.pending)}
          />
        );
      case 'duplicate-review':
        return (
          <DuplicateReviewForm
            state={view.review}
            busy={busy}
            onChange={setDuplicateReview}
            onSubmit={() => submitDuplicateReview(view.review)}
            onBack={leaveDuplicateReview}
          />
        );
      case 'entry':
        return renderEntry(view.mode);
      default: {
        const unhandled: never = view;
        return unhandled;
      }
    }
  }

  function renderEntry(mode: EntryMode) {
    switch (mode) {
      case 'manual':
        return (
          <ManualEntryForm
            key={manual.formVersion}
            entry={manual}
            busy={busy}
            members={members}
            groupCategories={groupCategories}
            ownRows={ownRows}
            delivery={delivery}
            onSave={persist}
          />
        );
      case 'source':
        return (
          <SourceImport
            sourceImport={sourceImport}
            busy={busy}
            members={members}
            groupCategories={groupCategories}
            ownRows={ownRows}
            categoryConsent={categoryConsent}
            onBusy={activity.setBusy}
            onSave={persist}
          />
        );
      default: {
        const unhandled: never = mode;
        return unhandled;
      }
    }
  }

  const view = currentView();
  // The preview, which shows its own save error, is replaced while a failed save waits for recovery.
  const visibleError = error || (outbox.recovered ? sourceImport.previewSaveError : '');

  return (
    <div
      className="modal-backdrop"
      style={{ display: open ? undefined : 'none' }}
      onClick={event => {
        if (event.target === event.currentTarget && !busy) requestClose();
      }}
    >
      <section
        ref={dialogRef}
        className="modal"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="import-title"
        onKeyDown={handleDialogKeyDown}
      >
        <BackScope provide={provideInnerBackScope}>
          <div className="panel-heading">
            <h2 id="import-title">소비 가져오기</h2>
            {delivery === 'hold-until-session-check' && (
              <span className="offline-chip">
                <CloudOff size={14} aria-hidden="true" />
                오프라인
              </span>
            )}
            <button aria-label="가져오기 닫기" disabled={busy} onClick={requestClose}>
              <X size={21} />
            </button>
          </div>
          {unkeptClosePrompt && (
            <UnkeptReviewPrompt
              busy={busy}
              canKeep={sourceImport.canKeepDraft}
              onKeepAndClose={() => void sourceImport.keepDraftAndClose(closeDialog)}
              onClose={closeDialog}
              onStay={() => {
                setUnkeptClosePrompt(false);
                dialogRef.current?.focus();
              }}
            />
          )}
          {view.type === 'entry' && !initialCapture && (
            <div className="entry-modes">
              <button
                disabled={busy}
                className={entryMode === 'source' ? 'active' : ''}
                aria-pressed={entryMode === 'source'}
                onClick={() => setEntryMode('source')}
              >
                <ClipboardPaste size={18} aria-hidden="true" />
                붙여넣기 · 파일
              </button>
              <button
                disabled={busy}
                className={entryMode === 'manual' ? 'active' : ''}
                aria-pressed={entryMode === 'manual'}
                onClick={openManualEntry}
              >
                <PenLine size={18} aria-hidden="true" />
                직접 기록
              </button>
            </div>
          )}
          {visibleError && (
            <p role="alert" className="error">
              {visibleError}
            </p>
          )}
          {entryMode === 'source' && <ReadFailureNotice sourceImport={sourceImport} />}
          <SourceImportProgress sourceImport={sourceImport} busy={busy} />
          {renderView(view)}
        </BackScope>
      </section>
    </div>
  );
}
