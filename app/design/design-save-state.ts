import type { SavedDashboard } from '../../domain/contracts';
import type { DesignDraft } from '../offline/design-drafts';

/**
 * Where saving the diary design stands: nothing outstanding; a save sent whose answer has not
 * settled it (still in flight, or lost); or a save the server refused because another device
 * saved first, with that device's design once read and any resend of the local edits.
 */
export type DesignSaveState =
  | { type: 'settled' }
  | { type: 'unconfirmed'; request: DesignDraft }
  | {
      type: 'conflict';
      rejected: DesignDraft;
      latest: SavedDashboard | null;
      resend: DesignDraft | null;
    };

export const settledDesignSave: DesignSaveState = Object.freeze({ type: 'settled' });

/** The save whose answer has not settled it yet, if any. */
export function unconfirmedRequest(state: DesignSaveState): DesignDraft | null {
  switch (state.type) {
    case 'settled':
      return null;
    case 'unconfirmed':
      return state.request;
    case 'conflict':
      return state.resend;
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

export function sendDesign(state: DesignSaveState, request: DesignDraft): DesignSaveState {
  return state.type === 'conflict'
    ? { ...state, resend: request }
    : { type: 'unconfirmed', request };
}

/** The server refused `request` as invalid: it settles nothing else, so only that request is dropped. */
export function dropDesignSend(state: DesignSaveState, request: DesignDraft): DesignSaveState {
  if (unconfirmedRequest(state) !== request) return state;
  return state.type === 'conflict' ? { ...state, resend: null } : settledDesignSave;
}

export function rejectDesignSend(request: DesignDraft): DesignSaveState {
  return { type: 'conflict', rejected: request, latest: null, resend: null };
}

export function showLatestDesign(state: DesignSaveState, latest: SavedDashboard): DesignSaveState {
  return state.type === 'conflict' && state.rejected.id === latest.id
    ? { ...state, latest }
    : state;
}

/** The conflict ended in the server's design; a resend still unanswered stays unconfirmed. */
export function acceptLatestDesign(state: DesignSaveState): DesignSaveState {
  const unconfirmed = unconfirmedRequest(state);
  return unconfirmed ? { type: 'unconfirmed', request: unconfirmed } : settledDesignSave;
}
