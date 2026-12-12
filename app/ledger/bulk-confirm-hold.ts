/** How long 제안대로 모두 확인 waits for 실행 취소 before it saves. */
export const bulkConfirmUndoWindowMs = 5000;

/** Rows 제안대로 모두 확인 holds: shown as confirmed, sent only when the undo window ends. */
export type HeldConfirm = {
  /** The account and ledger the rows belong to; another scope drops the hold unsent. */
  scope: string;
  ids: ReadonlySet<string>;
  phase: 'waiting' | 'saving';
};

/** The hold that belongs to the ledger on screen, if any. */
export function activeHold(held: HeldConfirm | null, scope: string): HeldConfirm | null {
  return held?.scope === scope ? held : null;
}

/** Holds more rows; a hold still waiting keeps its rows, one already saving is left to finish. */
export function holdRows(
  current: HeldConfirm | null,
  { scope, ids }: { scope: string; ids: ReadonlySet<string> },
): HeldConfirm {
  const waiting = current?.phase === 'waiting' && current.scope === scope ? current.ids : [];
  return { scope, ids: new Set([...waiting, ...ids]), phase: 'waiting' };
}

/** 실행 취소: only a hold that has not started saving can be undone. */
export function undoHold(current: HeldConfirm | null): HeldConfirm | null {
  return current?.phase === 'waiting' ? null : current;
}

/** The hold to save now, or null when there is none waiting or another action is running. */
export function holdToSave(
  held: HeldConfirm | null,
  { scope, busy }: { scope: string; busy: boolean },
): HeldConfirm | null {
  const active = activeHold(held, scope);
  if (active?.phase !== 'waiting' || busy) return null;
  return { ...active, phase: 'saving' };
}

/** Clears the hold once its save settles, unless a newer one replaced it meanwhile. */
export function settleHold(current: HeldConfirm | null, saved: HeldConfirm): HeldConfirm | null {
  return current === saved ? null : current;
}
