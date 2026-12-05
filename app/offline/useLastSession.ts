import { useRef, useState } from 'react';
import type { AccountSummary } from '../../domain/contracts';
import { listPendingImports } from './import-outbox';
import {
  forgetLastSession,
  loadLastSession,
  rememberLastSession,
  startOfflineFromLastSession,
  type LastSession,
} from './last-session';

/** What a server-confirmed session means for entries recorded during an offline start. */
export type OfflineStartCheck =
  { type: 'none' } | { type: 'same-ledger'; groupId: string; queued: boolean } | { type: 'held' };

type LastSessionControls = {
  offlineStart: LastSession | null;
  remember: (ownerId: string, groupId: string) => void;
  forget: () => Promise<void>;
  startOffline: () => Promise<void>;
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

/** The ids that let the app start offline, and the check that hands an offline start back to the server. */
export function useLastSession(): LastSessionControls {
  const [offlineStart, setOfflineStart] = useState<LastSession | null>(null);
  const currentOfflineStart = useRef<LastSession | null>(null);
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

    const stored = await serialize(() => loadLastSession(Date.now())).catch(() => undefined);
    return stored?.offlineStarted ? stored : undefined;
  }

  function remember(ownerId: string, groupId: string) {
    const session = { ownerId, groupId, confirmedAt: Date.now(), offlineStarted: false };
    // Best effort: a failed write only means the next start cannot begin offline.
    void serialize(() => rememberLastSession(session)).catch(() => {});
  }

  function forget(): Promise<void> {
    return serialize(forgetLastSession);
  }

  async function startOffline(): Promise<void> {
    const session = await serialize(() => startOfflineFromLastSession(Date.now())).catch(
      // An unreadable store only means no offline start: the plain connection screen still shows.
      () => undefined,
    );
    enterOfflineStart(session ?? null);
  }

  async function confirmSession(me: AccountSummary): Promise<OfflineStartCheck> {
    const session = await takeOfflineStart();
    if (!session) return { type: 'none' };

    const queued = await hasQueuedImports(session);
    const sameLedger =
      me.user.id === session.ownerId && me.groups.some(group => group.id === session.groupId);
    if (sameLedger) return { type: 'same-ledger', groupId: session.groupId, queued };

    return queued ? { type: 'held' } : { type: 'none' };
  }

  async function refuseSession(): Promise<OfflineStartCheck> {
    const session = await takeOfflineStart();
    // Left behind, the ids still expire in seven days, and an offline start on them can never send.
    await forget().catch(() => {});
    if (!session) return { type: 'none' };

    return (await hasQueuedImports(session)) ? { type: 'held' } : { type: 'none' };
  }

  return { offlineStart, remember, forget, startOffline, confirmSession, refuseSession };
}
