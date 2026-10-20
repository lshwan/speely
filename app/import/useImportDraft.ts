import { useEffect, useRef, useState } from 'react';
import {
  discardUnreadableImportDraft,
  loadImportDraft,
  saveImportDraft,
  type ImportDraft,
  type ImportDraftState,
} from '../offline/import-drafts';

export type ImportDraftStore = {
  /** The stored draft offered for restoring. */
  savedDraft: ImportDraft | null;
  ready: boolean;
  failed: boolean;
  storedDraft: () => ImportDraft | null;
  /** Resolves true when the stored draft could be read again. */
  reload: () => Promise<boolean>;
  discardUnreadable: () => Promise<void>;
  /** Stores the source and its review (or deletes them with null) and offers what was stored. */
  save: (payload: ImportDraft | null) => Promise<void>;
};

/** The pasted or file source and its review that this device keeps encrypted for the ledger. */
export function useImportDraft(userId: string, groupId: string): ImportDraftStore {
  const draftState = useRef<ImportDraftState>({ revision: 0, payload: null });
  const [savedDraft, setSavedDraft] = useState<ImportDraft | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void loadImportDraft(userId, groupId)
      .then(draft => {
        if (!active) return;

        draftState.current = draft;
        setSavedDraft(draft.payload);
        setReady(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
    };
  }, [userId, groupId]);

  async function reload(): Promise<boolean> {
    try {
      const draft = await loadImportDraft(userId, groupId);
      draftState.current = draft;
      setSavedDraft(draft.payload);
      setReady(true);
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      setReady(false);
      return false;
    }
  }

  async function discardUnreadable(): Promise<void> {
    draftState.current = await discardUnreadableImportDraft(userId, groupId);
    setSavedDraft(null);
    setReady(true);
    setFailed(false);
  }

  async function save(payload: ImportDraft | null): Promise<void> {
    draftState.current = await saveImportDraft(
      userId,
      groupId,
      draftState.current.revision,
      payload,
    );
    setSavedDraft(draftState.current.payload);
  }

  return {
    savedDraft,
    ready,
    failed,
    storedDraft: () => draftState.current.payload,
    reload,
    discardUnreadable,
    save,
  };
}
