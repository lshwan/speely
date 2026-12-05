import { useRef, useState } from 'react';
import type { AccountSummary } from '../../domain/contracts';
import { listPendingImports } from './import-outbox';
import {
  forgetLastSession,
  readLastSession,
  rememberLastSession,
  startOfflineFromLastSession,
  type LastSession,
} from './last-session';

/** What a session check means for entries recorded during an offline start. */
export type OfflineStartCheck =
  { type: 'none' } | { type: 'same-ledger'; groupId: string; queued: boolean } | { type: 'held' };

type LastSessionControls = {
  offlineStart: LastSession | null;
  remember: (ownerId: string, groupId: string) => void;
  forget: () => Promise<void>;
  startOffline: () => Promise<OfflineStartCheck>;
  confirmSession: (me: AccountSummary) => Promise<OfflineStartCheck>;
  refuseSession: () => Promise<OfflineStartCheck>;
};

async function hasQueuedImports(session: LastSession): Promise<boolean> {
  try {
    return (await listPendingImports(session.ownerId, session.groupId)).length > 0;
  } catch {
    // An unreadable queue may still hold the entries: report them kept rather than gone.
    return true;
  }
}

async function heldCheck(session: LastSession): Promise<OfflineStartCheck> {
  return session.offlineStarted && (await hasQueuedImports(session))
    ? { type: 'held' }
    : { type: 'none' };
}

/** The ids that let the app start offline, and the check that hands an offline start back to the server. */
export function useLastSession(): LastSessionControls {
  const [offlineStart, setOfflineStart] = useState<LastSession | null>(null);
  const currentOfflineStart = useRef<LastSession | null>(null);
  // Once the server confirms a session in this run, a later network failure is a blip, not an offline start.
  const sessionConfirmed = useRef(false);
  // Serialized so a remember still in flight can never land after a sign-out's forget.
  const operations = useRef<Promise<unknown>>(Promise.resolve());

  function serialize<Outcome>(work: () => Promise<Outcome>): Promise<Outcome> {
    const next = operations.current.then(work, work);
    operations.current = next.catch(() => undefined);
    return next;
  }

  function enterOfflineStart(session: LastSession | null) {
    currentOfflineStart.current = session;
    setOfflineStart(session);
  }

  /** This run's offline start, or one an earlier run left unsettled because the app closed before reconnecting. */
  async function takeOfflineStart(): Promise<LastSession | undefined> {
    const inMemory = currentOfflineStart.current;
    enterOfflineStart(null);
    if (inMemory) return inMemory;

    const stored = await serialize(readLastSession).catch(
      // An unreadable store cannot name the ledger: its entries stay in that ledger's import dialog.
      () => undefined,
    );
    return stored?.offlineStarted ? stored : undefined;
  }

  function remember(ownerId: string, groupId: string) {
    const session = { ownerId, groupId, confirmedAt: Date.now(), offlineStarted: false };
    // Best effort: a failed write only means the next start cannot begin offline.
    void serialize(() => rememberLastSession(session)).catch(() => {});
  }

  function forget(): Promise<void> {
    sessionConfirmed.current = false;
    enterOfflineStart(null);
    return serialize(forgetLastSession);
  }

  async function startOffline(): Promise<OfflineStartCheck> {
    if (sessionConfirmed.current) return { type: 'none' };

    const attempt = await serialize(() => startOfflineFromLastSession(Date.now())).catch(
      // An unreadable store only means no offline start: the plain connection screen still shows.
      () => ({ type: 'none' as const }),
    );
    switch (attempt.type) {
      case 'started':
        enterOfflineStart(attempt.session);
        return { type: 'none' };
      case 'expired':
        enterOfflineStart(null);
        return heldCheck(attempt.session);
      case 'none':
        enterOfflineStart(null);
        return { type: 'none' };
      default: {
        const unhandled: never = attempt;
        return unhandled;
      }
    }
  }

  async function confirmSession(me: AccountSummary): Promise<OfflineStartCheck> {
    sessionConfirmed.current = true;
    const session = await takeOfflineStart();
    if (!session) return { type: 'none' };

    const sameLedger =
      me.user.id === session.ownerId && me.groups.some(group => group.id === session.groupId);
    if (!sameLedger) return heldCheck(session);

    return {
      type: 'same-ledger',
      groupId: session.groupId,
      queued: await hasQueuedImports(session),
    };
  }

  async function refuseSession(): Promise<OfflineStartCheck> {
    const session = await takeOfflineStart();
    // Left behind, the ids still expire in seven days, and an offline start on them can never send.
    await forget().catch(() => {});
    return session ? heldCheck(session) : { type: 'none' };
  }

  return { offlineStart, remember, forget, startOffline, confirmSession, refuseSession };
}
