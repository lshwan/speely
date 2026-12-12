import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { apiGet, apiSend, ApiClientError, setCsrf } from '../api';
import {
  accountSummarySchema,
  acknowledgementSchema,
  type AccountSummary,
} from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';
import { capture, isAndroid } from '../native/capture';
import { watchAppVisibility } from '../native/app-visibility';
import type { LastSession } from '../offline/last-session';
import {
  useLastSession,
  type OfflineStartCheck,
  type SessionRefusal,
} from '../offline/useLastSession';
import { forgetSelectedGroup, rememberSelectedGroup, selectedGroup } from '../selected-group';
import { sessionRecheckDelaysMs } from './session-recheck';
import { useErasingOwner } from './useErasingOwner';
import { useSessionRefusal } from './useSessionRefusal';

/** Whether the server has answered this device's session check, is being asked, or could not be reached. */
type SessionCheck = 'checking' | 'answered' | 'unreachable';

type SessionState = { check: SessionCheck; account: AccountSummary | null; notice: string };

/** What a confirmed session resumes from an offline start. */
export type OfflineResume =
  { type: 'none' } | { type: 'resend'; queued: boolean } | { type: 'notice'; message: string };

type ConfirmedSession = {
  /** The ledger to show, given the one shown now. */
  pickGroup: (currentGroupId: string) => string;
  resume: OfflineResume;
};

type AccountSessionOptions = {
  /** The ledger on screen; remembered for this account and an offline start once the account holds it. */
  selectedGroupId: string;
  onConfirmed: (session: ConfirmedSession) => void;
  onUnreachable: (message: string) => void;
  /** Clears what the signed-in shell showed. */
  onLeave: () => void;
};

type AccountSessionControls = {
  account: AccountSummary | null;
  check: SessionCheck;
  /** Why the device is signed out, shown on the sign-in and unreachable screens. */
  notice: string;
  erasingOwner: string | null;
  offlineStart: LastSession | null;
  remember: (ownerId: string, groupId: string) => void;
  confirmSession: () => Promise<void>;
  retry: () => void;
  logout: () => Promise<void>;
  handOffToErasure: () => void;
  finishErasure: () => void;
  updateAccount: (change: (current: AccountSummary) => AccountSummary) => void;
};

const offlineEntriesHeldMessage =
  '오프라인에서 기록한 소비는 보내지 않고 이 기기에 보관했어요. 기록한 계정으로 로그인해 그 가계부의 소비 가져오기에서 보낼 수 있어요.';

const sessionEndedMessage = '로그인이 끝나 로그아웃됐어요. 다시 로그인해 주세요.';

const firstSessionState: SessionState = Object.freeze({
  check: 'checking',
  account: null,
  notice: '',
});

function refusedSessionNotice({ sessionEnded, offlineStart }: SessionRefusal): string {
  const notices = [
    sessionEnded ? sessionEndedMessage : '',
    offlineStart.type === 'held' ? offlineEntriesHeldMessage : '',
  ];
  return notices.filter(Boolean).join(' ');
}

async function signOutOfServer() {
  try {
    await apiSend(acknowledgementSchema, '/auth/logout', { method: 'POST' });
  } catch (error) {
    // A refused sign-out means the server had already ended this session.
    if (!(error instanceof ApiClientError && error.status === 401)) throw error;
  }
}

function answeredUnlessChecking(check: SessionCheck): SessionCheck {
  return check === 'unreachable' ? 'answered' : check;
}

/** The signed-in account as the server last confirmed it, and every way this device's session starts and ends. */
export function useAccountSession({
  selectedGroupId,
  onConfirmed,
  onUnreachable,
  onLeave,
}: AccountSessionOptions): AccountSessionControls {
  const lastSession = useLastSession();
  const [session, setSession] = useState<SessionState>(firstSessionState);
  const { account } = session;
  const requestPending = useRef(false);

  const { erasingOwner, setErasingOwner } = useErasingOwner(ownerId => {
    if (ownerId !== account?.user.id) return;
    // Forgotten before the erasure's refusals land, so they read as a deletion, not an ended session.
    void lastSession.forget().catch(() => {
      // The erasure forgets this account's stored ids itself; the run's flag is already cleared.
    });
  });

  function leaveSignedInShell() {
    setCsrf('');
    setSession(current => ({
      ...current,
      check: answeredUnlessChecking(current.check),
      account: null,
    }));
    onLeave();
  }

  async function endRefusedSession() {
    // The notice must arrive with the sign-in form: the form picks sign-in over sign-up when it mounts.
    const notice = refusedSessionNotice(await lastSession.refuseSession());
    leaveSignedInShell();
    setSession(current => ({ ...current, notice }));
  }

  async function confirmSession() {
    if (requestPending.current) return;
    setSession(current => ({ ...current, check: answeredUnlessChecking(current.check) }));
    await askServerForSession();
  }

  /** Checks the session again while the connection error stays on screen. */
  async function recheckSession() {
    if (requestPending.current) return;
    await askServerForSession();
  }

  async function askServerForSession() {
    requestPending.current = true;
    let reachedServer = true;

    try {
      const confirmed = await apiGet(accountSummarySchema, '/me');
      setCsrf(confirmed.csrf);
      const offlineCheck = await lastSession.confirmSession(confirmed);
      setSession(current => ({ ...current, account: confirmed, notice: '' }));
      onConfirmed({
        pickGroup: currentGroupId =>
          offlineCheck.type === 'same-ledger'
            ? offlineCheck.groupId
            : selectedGroup(confirmed.user.id, confirmed.groups, currentGroupId),
        resume: resumeFrom(offlineCheck),
      });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) await endRefusedSession();
      else {
        reachedServer = false;
        // A check the user is waiting on keeps its loading screen until the offline start is read.
        setSession(current => ({
          ...current,
          check: current.check === 'checking' ? 'checking' : 'unreachable',
        }));
        onUnreachable(failureMessage(error));
        const offlineCheck = await lastSession.startOffline();
        setSession(current => ({
          ...current,
          notice: offlineCheck.type === 'held' ? offlineEntriesHeldMessage : '',
        }));
      }
    } finally {
      requestPending.current = false;
      const settledCheck: SessionCheck = reachedServer ? 'answered' : 'unreachable';
      setSession(current => ({
        ...current,
        check: current.check === 'answered' ? current.check : settledCheck,
      }));
    }
  }

  function retry() {
    setSession(current => ({ ...current, check: 'checking' }));
    void confirmSession();
  }

  // A refusal can be a late answer to a request of a session already left; the check asks about the current one.
  useSessionRefusal(() => {
    if (account) void confirmSession();
  });

  const startSession = useEffectEvent(() => {
    if (!erasingOwner) void confirmSession();
  });

  const recheckInBackground = useEffectEvent(recheckSession);

  useEffect(() => startSession(), []);

  const waitsForConnection = !account && session.check === 'unreachable' && !erasingOwner;

  useEffect(() => {
    if (!waitsForConnection) return;

    let waiting = true;
    let rechecksMade = 0;
    let asking = false;
    let timer: number | undefined;
    let foreground: AppForeground = 'unknown';

    const scheduleRecheck = () => {
      window.clearTimeout(timer);
      if (!navigator.onLine || rechecksMade >= sessionRecheckDelaysMs.length) return;
      timer = window.setTimeout(() => {
        rechecksMade++;
        recheckNow();
      }, sessionRecheckDelaysMs[rechecksMade]);
    };
    const recheckNow = () => {
      if (asking) return;
      asking = true;
      window.clearTimeout(timer);
      void recheckInBackground().then(() => {
        asking = false;
        if (waiting) scheduleRecheck();
      });
    };
    const restartRechecks = () => {
      rechecksMade = 0;
      recheckNow();
    };

    const stopWatchingVisibility = watchAppVisibility(visible => {
      if (visible && foreground === 'left') restartRechecks();
      foreground = nextForeground(foreground, visible);
    });
    window.addEventListener('online', restartRechecks);
    scheduleRecheck();

    return () => {
      waiting = false;
      window.clearTimeout(timer);
      stopWatchingVisibility();
      window.removeEventListener('online', restartRechecks);
    };
  }, [waitsForConnection]);

  const rememberConfirmedSession = useEffectEvent(lastSession.remember);

  useEffect(() => {
    if (!account?.groups.some(group => group.id === selectedGroupId)) return;

    rememberSelectedGroup(account.user.id, selectedGroupId);
    rememberConfirmedSession(account.user.id, selectedGroupId);
  }, [selectedGroupId, account]);

  async function logout() {
    if (!account) return;
    if (isAndroid)
      await capture.configure({
        ownerId: account.user.id,
        enabled: false,
        packages: [],
        senders: [],
      });
    await signOutOfServer();
    forgetSelectedGroup(account.user.id);
    await lastSession.forget();
    leaveSignedInShell();

    const { releaseLocalModels } = await import('../model/local-model');
    await releaseLocalModels();
  }

  function handOffToErasure() {
    if (!account) return;
    setCsrf('');
    setSession(current => ({ ...current, account: null }));
    setErasingOwner(account.user.id);
    // A session the user deleted is not one the server ended: the sign-in form stays silent.
    void lastSession.forget().catch(
      // The run's flag is already cleared, and erasure forgets the stored ids again.
      () => {},
    );
  }

  function finishErasure() {
    setErasingOwner(null);
    retry();
  }

  function updateAccount(change: (current: AccountSummary) => AccountSummary) {
    setSession(current =>
      current.account ? { ...current, account: change(current.account) } : current,
    );
  }

  return {
    account,
    check: session.check,
    notice: session.notice,
    erasingOwner,
    offlineStart: lastSession.offlineStart,
    remember: lastSession.remember,
    confirmSession,
    retry,
    logout,
    handOffToErasure,
    finishErasure,
    updateAccount,
  };
}

/** Whether the app has been seen in the foreground, and has left it since; the native shell first reports itself hidden. */
type AppForeground = 'unknown' | 'shown' | 'left';

function nextForeground(current: AppForeground, visible: boolean): AppForeground {
  if (visible) return 'shown';
  return current === 'unknown' ? 'unknown' : 'left';
}

function resumeFrom(offlineCheck: OfflineStartCheck): OfflineResume {
  switch (offlineCheck.type) {
    case 'none':
      return { type: 'none' };
    case 'same-ledger':
      return { type: 'resend', queued: offlineCheck.queued };
    case 'held':
      return { type: 'notice', message: offlineEntriesHeldMessage };
    default: {
      const unhandled: never = offlineCheck;
      return unhandled;
    }
  }
}
