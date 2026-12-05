import type { CapturedRecord } from '../native/capture';

/** Where the user left the import dialog; a kept dialog is hidden but holds its draft. */
export type ImportDialogView =
  | { readonly type: 'closed' }
  | { readonly type: 'open'; readonly capture: CapturedRecord | undefined }
  | { readonly type: 'kept'; readonly capture: CapturedRecord | undefined };

/** The user's view, and whether an offline start left a held request for the dialog to resend. */
export type ImportDialogState = {
  readonly view: ImportDialogView;
  readonly resendQueued: boolean;
};

export const closedImportDialog: ImportDialogState = Object.freeze({
  view: Object.freeze({ type: 'closed' }),
  resendQueued: false,
});

export function openImportDialog(
  state: ImportDialogState,
  capture: CapturedRecord | undefined,
): ImportDialogState {
  return { ...state, view: { type: 'open', capture } };
}

/** The user closed it: the draft stays mounted, and a resend is not offered again. */
export function closeImportDialog(state: ImportDialogState): ImportDialogState {
  const view: ImportDialogView =
    state.view.type === 'open' ? { type: 'kept', capture: state.view.capture } : state.view;
  return { view, resendQueued: false };
}

/** The ledger changed: drop the dialog and its draft, but keep a resend the new session queued. */
export function discardImportDialog(state: ImportDialogState): ImportDialogState {
  return { ...state, view: closedImportDialog.view };
}

export function queueImportResend(state: ImportDialogState, queued: boolean): ImportDialogState {
  return { ...state, resendQueued: queued };
}

export function isImportDialogMounted(state: ImportDialogState): boolean {
  return state.view.type !== 'closed' || state.resendQueued;
}

export function isImportDialogShown(state: ImportDialogState): boolean {
  return state.view.type === 'open' || state.resendQueued;
}

export function importDialogCapture(state: ImportDialogState): CapturedRecord | undefined {
  return state.view.type === 'closed' ? undefined : state.view.capture;
}
