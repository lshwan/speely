import { useEffect, useRef, useState } from 'react';
import {
  discardUnreadableManualDraft,
  loadManualDraft,
  saveManualDraft,
  type DraftState,
  type ManualDraft,
} from '../offline/manual-drafts';

export type ManualDraftStore = {
  /** The stored draft offered for restoring, or null once restored, kept or deleted. */
  savedDraft: ManualDraft | null;
  ready: boolean;
  failed: boolean;
  storedDraft: () => ManualDraft | null;
  /** Resolves true when the stored draft could be read again. */
  reload: () => Promise<boolean>;
  discardUnreadable: () => Promise<void>;
  /** Stores the form as the draft (or deletes it with null); the form already shows it. */
  save: (payload: ManualDraft | null) => Promise<void>;
  dismissSaved: () => void;
};

/** The manual-entry draft this device keeps encrypted for the user's ledger. */
export function useManualDraft(userId: string, groupId: string): ManualDraftStore {
  const draftState = useRef<DraftState>({ revision: 0, payload: null });
  const [savedDraft, setSavedDraft] = useState<ManualDraft | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void loadManualDraft(userId, groupId)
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
      const draft = await loadManualDraft(userId, groupId);
      draftState.current = draft;
      setSavedDraft(draft.payload);
      setReady(true);
      setFailed(false);
      return true;
    } catch {
      setReady(false);
      setFailed(true);
      return false;
    }
  }

  async function discardUnreadable(): Promise<void> {
    draftState.current = await discardUnreadableManualDraft(userId, groupId);
    setSavedDraft(null);
    setReady(true);
    setFailed(false);
  }

  async function save(payload: ManualDraft | null): Promise<void> {
    draftState.current = await saveManualDraft(
      userId,
      groupId,
      draftState.current.revision,
      payload,
    );
    setSavedDraft(null);
  }

  return {
    savedDraft,
    ready,
    failed,
    storedDraft: () => draftState.current.payload,
    reload,
    discardUnreadable,
    save,
    dismissSaved: () => setSavedDraft(null),
  };
}
