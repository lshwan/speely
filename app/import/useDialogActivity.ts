import { useState } from 'react';

/** The import dialog's one busy flag and one top error, shared by its manual and source entry. */
export type DialogActivity = {
  busy: boolean;
  error: string;
  setBusy: (busy: boolean) => void;
  setError: (message: string) => void;
  /** Runs a task while busy; a failure becomes the dialog's error. */
  runBusy: (task: () => Promise<void>, describeError?: (error: unknown) => string) => Promise<void>;
};

export function errorMessage(error: unknown, fallback = ''): string {
  return error instanceof Error ? error.message : fallback;
}

export function useDialogActivity(): DialogActivity {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function runBusy(
    task: () => Promise<void>,
    describeError: (error: unknown) => string = errorMessage,
  ): Promise<void> {
    setBusy(true);
    try {
      await task();
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, setBusy, setError, runBusy };
}
