import { useRef, useState } from 'react';
import type { AccountSummary } from '../../domain/contracts';
import { listPendingImports } from './import-outbox';
import {
  forgetLastSession,
  loadLastSession,
  rememberLastSession,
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

  function takeOfflineStart(): LastSession | null {
    const session = currentOfflineStart.current;
    enterOfflineStart(null);
    return session;
  }

  function remember(ownerId: string, groupId: string) {
    const confirmedAt = Date.now();
    // Best effort: a failed write only means the next start cannot begin offline.
    void serialize(() => rememberLastSession({ ownerId, groupId, confirmedAt })).catch(() => {});
  }

  function forget(): Promise<void> {
    return serialize(forgetLastSession);
  }

  async function startOffline(): Promise<void> {
    const session = await serialize(() => loadLastSession(Date.now())).catch(() => undefined);
    enterOfflineStart(session ?? null);
  }

  async function confirmSession(me: AccountSummary): Promise<OfflineStartCheck> {
    const session = takeOfflineStart();
    if (!session) return { type: 'none' };

    const queued = await hasQueuedImports(session);
    const sameLedger =
      me.user.id === session.ownerId && me.groups.some(group => group.id === session.groupId);
    if (sameLedger) return { type: 'same-ledger', groupId: session.groupId, queued };

    return queued ? { type: 'held' } : { type: 'none' };
  }

  async function refuseSession(): Promise<OfflineStartCheck> {
    const session = takeOfflineStart();
    await forget().catch(() => {});
    if (!session) return { type: 'none' };

    return (await hasQueuedImports(session)) ? { type: 'held' } : { type: 'none' };
  }

  return { offlineStart, remember, forget, startOffline, confirmSession, refuseSession };
}
