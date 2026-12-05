import { expect, test } from 'vitest';
import {
  closeImportDialog,
  closedImportDialog,
  discardImportDialog,
  importDialogCapture,
  isImportDialogMounted,
  isImportDialogShown,
  openImportDialog,
  queueImportResend,
  type ImportDialogState,
} from '../../app/import/import-dialog-state';
import type { CapturedRecord } from '../../app/native/capture';

const capturedCard: CapturedRecord = {
  id: 'capture-1',
  source: 'sms',
  sourceId: 'source-1',
  raw: '합성 카드 문자',
  receivedAt: 0,
};

function visibility(state: ImportDialogState) {
  return {
    mounted: isImportDialogMounted(state),
    shown: isImportDialogShown(state),
    capture: importDialogCapture(state)?.id,
  };
}

test('closing keeps the draft mounted with its capture until the ledger changes', () => {
  const kept = closeImportDialog(openImportDialog(closedImportDialog, capturedCard));
  expect(visibility(kept)).toEqual({ mounted: true, shown: false, capture: 'capture-1' });

  const reopened = openImportDialog(kept, undefined);
  expect(visibility(reopened)).toEqual({ mounted: true, shown: true, capture: undefined });

  expect(visibility(discardImportDialog(kept))).toEqual({
    mounted: false,
    shown: false,
    capture: undefined,
  });
});

test('a queued resend shows the dialog by itself, and closing it unmounts it', () => {
  const resending = queueImportResend(closedImportDialog, true);
  expect(visibility(resending)).toEqual({ mounted: true, shown: true, capture: undefined });
  expect(visibility(closeImportDialog(resending))).toEqual({
    mounted: false,
    shown: false,
    capture: undefined,
  });
});

test('closing a resend over a kept draft keeps the draft but drops the resend', () => {
  const kept = closeImportDialog(openImportDialog(closedImportDialog, capturedCard));
  const closed = closeImportDialog(queueImportResend(kept, true));
  expect(closed.resendQueued).toBe(false);
  expect(visibility(closed)).toEqual({ mounted: true, shown: false, capture: 'capture-1' });
});

test('a ledger change drops the draft but keeps a resend the new session queued', () => {
  const queued = queueImportResend(openImportDialog(closedImportDialog, capturedCard), true);
  const discarded = discardImportDialog(queued);
  expect(discarded.resendQueued).toBe(true);
  expect(visibility(discarded)).toEqual({ mounted: true, shown: true, capture: undefined });
});
