import { useEffect, useEffectEvent, useState } from 'react';
import {
  activeHold,
  holdRows,
  holdToSave,
  settleHold,
  undoHold,
  type HeldConfirm,
} from './bulk-confirm-hold';

/** How long 제안대로 모두 확인 waits for 실행 취소 before it saves. */
export const bulkConfirmUndoWindowMs = 5000;

type BulkConfirmOptions = {
  scope: string;
  /** Another user action is running; the save waits for it, since one action runs at a time. */
  busy: boolean;
  /** Saves the held rows, reading the ledger as it is when the window closes; true when every row saved. */
  onCommit: (ids: ReadonlySet<string>) => Promise<boolean>;
};

export type BulkConfirm = {
  /** Rows the screen shows as confirmed while nothing has been saved yet, or while they save. */
  heldIds: ReadonlySet<string>;
  phase: HeldConfirm['phase'] | null;
  hold: (ids: ReadonlySet<string>) => void;
  undo: () => void;
  /**
   * Ends the undo window now, as leaving the review page or the ledger does; true once every held
   * row saved. While another action runs it saves nothing and the window's own end saves.
   */
  commitNow: () => Promise<boolean>;
};

const noHeldIds: ReadonlySet<string> = new Set();

/**
 * Bulk confirm is deferred, not reversed: nothing reaches the server until the undo window closes,
 * so 실행 취소 never needs a server call and the server never holds a confirm the screen undid.
 */
export function useBulkConfirm({ scope, busy, onCommit }: BulkConfirmOptions): BulkConfirm {
  const [held, setHeld] = useState<HeldConfirm | null>(null);
  const [heldScope, setHeldScope] = useState(scope);

  if (heldScope !== scope) {
    setHeldScope(scope);
    setHeld(null);
  }

  const active = activeHold(held, scope);

  async function commit(): Promise<boolean> {
    const saving = holdToSave(held, { scope, busy });
    if (!saving) return false;
    setHeld(saving);

    try {
      return await onCommit(saving.ids);
    } finally {
      setHeld(current => settleHold(current, saving));
    }
  }

  const commitWhenWindowCloses = useEffectEvent(commit);

  useEffect(() => {
    if (active?.phase !== 'waiting' || busy) return;
    const timer = setTimeout(() => void commitWhenWindowCloses(), bulkConfirmUndoWindowMs);
    return () => clearTimeout(timer);
  }, [active, busy]);

  return {
    heldIds: active?.ids ?? noHeldIds,
    phase: active?.phase ?? null,
    hold: ids => setHeld(current => holdRows(current, { scope, ids })),
    undo: () => setHeld(undoHold),
    commitNow: commit,
  };
}
