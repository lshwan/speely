import { useEffect, useEffectEvent, useState } from 'react';

/** How long 제안대로 모두 확인 waits for 실행 취소 before it saves. */
export const bulkConfirmUndoWindowMs = 5000;

type HeldConfirm = {
  /** The account and ledger the rows belong to; another scope drops the hold unsaved. */
  scope: string;
  ids: ReadonlySet<string>;
  phase: 'waiting' | 'saving';
};

type BulkConfirmOptions = {
  scope: string;
  /** Another user action is running; the save waits for it, since one action runs at a time. */
  busy: boolean;
  /** Saves the held rows; it reads the ledger as it is when the window closes. */
  onCommit: (ids: ReadonlySet<string>) => Promise<void>;
};

export type BulkConfirm = {
  /** Rows the screen shows as confirmed while nothing has been saved yet, or while they save. */
  heldIds: ReadonlySet<string>;
  phase: HeldConfirm['phase'] | null;
  hold: (ids: ReadonlySet<string>) => void;
  undo: () => void;
  /** Ends the undo window now, as leaving the review page does; while another action runs, the window's own end saves. */
  commitNow: () => void;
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

  const active = held?.scope === scope ? held : null;

  function commit() {
    if (active?.phase !== 'waiting' || busy) return;
    const saving: HeldConfirm = { ...active, phase: 'saving' };
    setHeld(saving);
    void onCommit(active.ids).finally(() =>
      setHeld(current => (current === saving ? null : current)),
    );
  }

  const commitWhenWindowCloses = useEffectEvent(commit);

  useEffect(() => {
    if (active?.phase !== 'waiting' || busy) return;
    const timer = setTimeout(() => commitWhenWindowCloses(), bulkConfirmUndoWindowMs);
    return () => clearTimeout(timer);
  }, [active, busy]);

  return {
    heldIds: active?.ids ?? noHeldIds,
    phase: active?.phase ?? null,
    hold: ids =>
      setHeld(current => ({
        scope,
        ids: new Set([...(current?.phase === 'waiting' ? current.ids : []), ...ids]),
        phase: 'waiting',
      })),
    undo: () => setHeld(current => (current?.phase === 'waiting' ? null : current)),
    commitNow: commit,
  };
}
