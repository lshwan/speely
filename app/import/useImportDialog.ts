import { useState } from 'react';
import {
  closeImportDialog,
  closedImportDialog,
  discardImportDialog,
  importDialogCapture,
  isImportDialogMounted,
  isImportDialogShown,
  openImportDialog,
  queueImportResend,
} from './import-dialog-state';
import type { CapturedRecord } from '../native/capture';

export type ImportDialogControls = {
  mounted: boolean;
  shown: boolean;
  /** Opened by the user, as opposed to shown only to resend a held request. */
  openedByUser: boolean;
  resendQueued: boolean;
  capture: CapturedRecord | undefined;
  open: (capture?: CapturedRecord) => void;
  close: () => void;
  discard: () => void;
  /** Done importing, or signed out: nothing is kept. */
  end: () => void;
  queueResend: (queued: boolean) => void;
};

export function useImportDialog(): ImportDialogControls {
  const [state, setState] = useState(closedImportDialog);

  return {
    mounted: isImportDialogMounted(state),
    shown: isImportDialogShown(state),
    openedByUser: state.view.type === 'open',
    resendQueued: state.resendQueued,
    capture: importDialogCapture(state),
    open: capture => setState(current => openImportDialog(current, capture)),
    close: () => setState(closeImportDialog),
    discard: () => setState(discardImportDialog),
    end: () => setState(closedImportDialog),
    queueResend: queued => setState(current => queueImportResend(current, queued)),
  };
}
