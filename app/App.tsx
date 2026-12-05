import { EmailVerificationPanel } from './account/EmailVerificationPanel';
import { RecoveryPanel } from './account/RecoveryPanel';
import { Auth } from './account/Auth';
import { BrandMark } from './design/BrandMark';
import { CustomRangeInputs } from './design/CustomRangeInputs';
import { WidgetBody } from './design/WidgetBody';
import { Sharing } from './ledger/Sharing';
import { Chat } from './ledger/Chat';
import { useAccountLinks } from './account/useAccountLinks';
import { useDeviceErasure } from './account/useDeviceErasure';
import { selectedGroup, rememberSelectedGroup, forgetSelectedGroup } from './selected-group';
import { useCaptureSession } from './native/useCaptureSession';
import { AccountDeletionPanel } from './account/AccountDeletionPanel';
import { AccountErasureGate } from './account/AccountErasureGate';
import { useErasingOwner } from './account/useErasingOwner';
import { DesignSaveRecovery } from './design/DesignSaveRecovery';
import { OfflineEntry } from './offline/OfflineEntry';
import {
  useLastSession,
  type OfflineStartCheck,
  type SessionRefusal,
} from './offline/useLastSession';
import { useSessionRefusal } from './account/useSessionRefusal';
import {
  prepareDesignSave,
  finishDesignSave,
  loadDesignSaves,
  sameDesignRequest,
} from './offline/design-save-queue';
import type { DesignDraft } from './offline/design-drafts';
import { ConflictPanel } from './ledger/ConflictPanel';
import { DesignDraftPanel } from './design/DesignDraftPanel';
import { useDesignGenerator } from './design/useDesignGenerator';
import { CategorySelect, categoryLabel } from './ledger/CategorySelect';
import { PasswordPanel } from './account/PasswordPanel';
import { GroupCategoriesPanel } from './ledger/GroupCategoriesPanel';
import { PeopleFields } from './ledger/PeopleFields';
import { useCaptureReader } from './native/useCaptureReader';
import { useLiveRefresh } from './ledger/useLiveRefresh';
import { useAsyncAction } from './useAsyncAction';
import { failureMessage } from '../domain/failure-message';
import { keepUnsavedRows } from '../domain/unsaved-rows';
import React, {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCheck,
  ChevronDown,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Palette,
  Plus,
  Settings,
  Sparkles,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { apiGet, apiSend, ApiClientError, setCsrf } from './api';
import { z } from 'zod';
import {
  widgetSchema,
  periodSchema,
  accountSummarySchema,
  memberSchema,
  transactionSchema,
  savedDashboardSchema,
  groupCategorySchema,
  acknowledgementSchema,
  dashboardThemeSchema,
  dashboardFontSchema,
  widgetKindSchema,
  widgetWidthSchema,
  type AccountSummary as Me,
  type SavedDashboard as Saved,
  type Member,
  type Dashboard,
  type Transaction,
  type Widget,
  type GroupCategory,
} from '../domain/contracts';
import { newWidget, template } from '../domain/templates';
import { widgetInk } from '../domain/widget-ink';
import { seoulDate, withPeriod } from '../domain/ledger';
import { designDisclosure, designRequestLimit } from '../domain/jev-design-guard';
import { useCategoryAgreement } from './import/useCategoryAgreement';
import { ImportDialog } from './import/ImportDialog';
import { RulesPanel } from './ledger/RulesPanel';
import { CapturePanel } from './native/CapturePanel';
import { usePrivacyPolicyUrl } from './account/usePrivacyPolicyUrl';
import { capture, isAndroid, type CapturedRecord } from './native/capture';

type TransactionConflict = {
  local: Transaction;
  latest: Transaction | null;
  mode: 'confirm' | 'people';
};

type Page = 'dashboard' | 'transactions' | 'review' | 'share' | 'chat' | 'settings';

/** What a page puts in the main column, and the sheet it shows beside it. */
type PageView = { main: ReactNode; aside?: ReactNode };

const everydayRecordsHeading = {
  eyebrow: 'OUR EVERYDAY RECORDS',
  lead: '작은 기록이 모여 우리의 소비를 보여줘요.',
} as const;

const pageHeadings: Readonly<Record<Page, { eyebrow: string; title: string; lead: string }>> =
  Object.freeze({
    dashboard: {
      eyebrow: 'MY SPENDING DIARY',
      title: '나의 다이어리',
      lead: '취향을 담아 꾸미고, 우리의 일상을 차곡차곡.',
    },
    transactions: { ...everydayRecordsHeading, title: '소비 내역' },
    review: {
      ...everydayRecordsHeading,
      title: '분류 확인',
      lead: 'AI가 제안한 분류를 확인하면 다음 기록이 더 편해져요.',
    },
    share: { ...everydayRecordsHeading, title: '함께 쓰기' },
    chat: { ...everydayRecordsHeading, title: '소비 이야기' },
    settings: { ...everydayRecordsHeading, title: '설정' },
  });

const navPages = ['dashboard', 'transactions', 'review', 'share', 'chat'] as const;

const navIcons: Readonly<Record<(typeof navPages)[number], LucideIcon>> = Object.freeze({
  dashboard: LayoutDashboard,
  transactions: CreditCard,
  review: CheckCheck,
  share: Users,
  chat: MessageCircle,
});

/** What a ledger refresh does with the saved diary design: keep it, take the server's, or take it only while nothing is being edited. */
type DesignRefresh = 'keep' | 'replace' | 'unless-edited';

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;

const inspectorClearancePx = 16;

const offlineEntriesHeldMessage =
  '오프라인에서 기록한 소비는 보내지 않고 이 기기에 보관했어요. 기록한 계정으로 로그인해 그 가계부의 소비 가져오기에서 보낼 수 있어요.';

const sessionEndedMessage = '로그인이 끝나 로그아웃됐어요. 다시 로그인해 주세요.';

function refusedSessionNotice({ sessionEnded, offlineStart }: SessionRefusal): string {
  const notices = [
    sessionEnded ? sessionEndedMessage : '',
    offlineStart.type === 'held' ? offlineEntriesHeldMessage : '',
  ];
  return notices.filter(Boolean).join(' ');
}

const themeNames = {
  paper: '종이 위의 일상',
  peach: '복숭아 다이어리',
  sage: '초록의 여유',
  midnight: '조용한 밤',
};

const fontNames: Readonly<Record<Dashboard['font'], string>> = Object.freeze({
  sans: '단정하게',
  serif: '책처럼',
  hand: '손글씨 느낌',
});

const widgetKindLabels: Readonly<Record<Widget['kind'], string>> = Object.freeze({
  total: '합계',
  bars: '차트',
  calendar: '달력',
  receipt: '영수증',
  gauge: '예산',
  note: '메모',
  sticker: '스티커',
});

const ledgerReloadFailedMessage = '소비 내역을 다시 불러오지 못했어요. 잠시 후 다시 시도하세요.';

function App() {
  const privacyPolicyUrl = usePrivacyPolicyUrl();

  const [me, setMe] = useState<Me | null>(null);
  const agreeToCategories = useCategoryAgreement();
  const [loading, setLoading] = useState(true);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const lastSession = useLastSession();

  const { erasingOwner, setErasingOwner } = useErasingOwner(ownerId => {
    if (ownerId !== me?.user.id) return;
    // Forgotten before the erasure's refusals land, so they read as a deletion, not an ended session.
    void lastSession.forget().catch(() => {
      // The erasure forgets this account's stored ids itself; the run's flag is already cleared.
    });
  });
  const rememberConfirmedSession = useEffectEvent(lastSession.remember);
  const [sessionNotice, setSessionNotice] = useState('');
  const [offlineResend, setOfflineResend] = useState(false);
  const [page, setPage] = useState<Page>('dashboard');

  const [members, setMembers] = useState<Member[]>([]);
  const [groupCategories, setGroupCategories] = useState<GroupCategory[]>([]);
  const [settledLedgerScope, setSettledLedgerScope] = useState<string | null>(null);

  const [group, setGroup] = useState('');
  const [rows, setRows] = useState<Transaction[]>([]);
  const [saved, setSaved] = useState<Saved | null>(null);

  const [doc, setDoc] = useState<Dashboard>(() => template('paper'));
  const [dirty, setDirty] = useState(false);
  const ledgerAction = useAsyncAction();
  const error = ledgerAction.failure;
  const [loadFailure, setLoadFailure] = useState('');
  const [notice, setNotice] = useState('');

  const { verificationToken, recoveryToken, clearVerificationToken } = useAccountLinks(
    ledgerAction.fail,
  );
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [loadedLedgerScope, setLoadedLedgerScope] = useState<string | null>(null);
  const refreshVersion = useRef(0);
  const userRefreshes = useRef(0);
  const inspectorRef = useRef<HTMLElement>(null);
  const unsavedRowIds = useRef<ReadonlySet<string>>(new Set());
  const [pendingDesign, setPendingDesign] = useState<Dashboard | null>(null);

  const latestDoc = useRef(doc);
  latestDoc.current = doc;

  const designInUse = useRef(false);

  const unsavedDesignId = useRef(crypto.randomUUID());
  const [saveQueueVersion, setSaveQueueVersion] = useState(0);
  const rejectedSave = useRef<DesignDraft | null>(null);
  const pendingSave = useRef<{ id: string; revision: number; document: Dashboard } | null>(null);
  const [designConflict, setDesignConflict] = useState<{ id: string; latest: Saved | null } | null>(
    null,
  );
  const [transactionConflict, setTransactionConflict] = useState<TransactionConflict | null>(null);
  const [importCapture, setImportCapture] = useState<CapturedRecord | undefined>();

  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  // Opening the inspector or reordering widgets moves no focus, so no focus event re-checks it.
  useLayoutEffect(() => {
    if (document.activeElement instanceof HTMLElement)
      revealFromUnderInspector(document.activeElement);
  }, [selected, doc.widgets]);

  const [importOpen, setImportOpen] = useState(false);
  const [importRetained, setImportRetained] = useState(false);
  const [panelBusy, setPanelBusy] = useState(false);
  const busy = ledgerAction.running || panelBusy;

  const deviceErasureMessage = useDeviceErasure(
    me?.user.id,
    !!erasingOwner || loading || sessionUnavailable,
  );
  const captureSession = useCaptureSession(me?.user.id, erasingOwner);
  const captureMessage = useCaptureReader(
    erasingOwner || !captureSession.verified ? undefined : me?.user.id,
    importOpen,
  );

  const scope = useRef('');
  scope.current = `${me?.user.id ?? ''}:${group}`;
  const ledgerLoading = group !== '' && settledLedgerScope !== scope.current;
  const generateDesign = useDesignGenerator(scope.current);

  designInUse.current = dirty || editing || !!designConflict || !!pendingDesign;

  const sessionRequestPending = useRef(false);

  async function loadMe() {
    if (sessionRequestPending.current) return;
    sessionRequestPending.current = true;
    setSessionUnavailable(false);

    try {
      const data = await apiGet(accountSummarySchema, '/me');
      setCsrf(data.csrf);
      const offlineCheck = await lastSession.confirmSession(data);
      setSessionNotice('');
      setMe(data);
      setGroup(g =>
        offlineCheck.type === 'same-ledger'
          ? offlineCheck.groupId
          : selectedGroup(data.user.id, data.groups, g),
      );
      resumeAfterOfflineStart(offlineCheck);
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 401) await endRefusedSession();
      else {
        setSessionUnavailable(true);
        setLoadFailure(failureMessage(e));
        const offlineCheck = await lastSession.startOffline();
        setSessionNotice(offlineCheck.type === 'held' ? offlineEntriesHeldMessage : '');
      }
    } finally {
      sessionRequestPending.current = false;
      setLoading(false);
    }
  }

  async function endRefusedSession() {
    // The notice must arrive with the sign-in form: the form picks sign-in over sign-up when it mounts.
    const notice = refusedSessionNotice(await lastSession.refuseSession());
    leaveSignedInShell();
    ledgerAction.clear();
    setSessionNotice(notice);
  }

  // A refusal can be a late answer to a request of a session already left; the check asks about the current one.
  useSessionRefusal(() => {
    if (me) void loadMe();
  });

  function resumeAfterOfflineStart(offlineCheck: OfflineStartCheck) {
    switch (offlineCheck.type) {
      case 'none':
        return;
      case 'same-ledger':
        setOfflineResend(offlineCheck.queued);
        return;
      case 'held':
        setNotice(offlineEntriesHeldMessage);
        return;
      default: {
        const unhandled: never = offlineCheck;
        return unhandled;
      }
    }
  }

  const startSession = useEffectEvent(() => {
    if (!erasingOwner) void loadMe();
  });

  const reconnect = useEffectEvent(() => {
    setLoading(true);
    void loadMe();
  });

  useEffect(() => startSession(), []);

  useEffect(() => {
    if (me || loading || !sessionUnavailable || erasingOwner) return;

    const handleOnline = () => reconnect();
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [me, loading, sessionUnavailable, erasingOwner]);

  useEffect(() => {
    unsavedDesignId.current = crypto.randomUUID();
    setDesignConflict(null);
    setTransactionConflict(null);
  }, [group, me?.user.id]);

  useEffect(() => {
    if (page !== 'chat') return;
    const viewport = window.visualViewport;

    const resize = () => {
      const height = `${Math.round(viewport?.height ?? window.innerHeight)}px`;

      if (document.documentElement.style.getPropertyValue('--visible-height') !== height)
        document.documentElement.style.setProperty('--visible-height', height);
    };

    resize();
    viewport?.addEventListener('resize', resize);
    window.addEventListener('resize', resize);

    return () => {
      viewport?.removeEventListener('resize', resize);
      window.removeEventListener('resize', resize);
    };
  }, [page]);

  async function refresh(g = group, design: DesignRefresh = 'keep', signal?: AbortSignal) {
    if (!g || scope.current !== `${me?.user.id ?? ''}:${g}`) return;
    const startedScope = scope.current;
    const version = ++refreshVersion.current;
    const startedDoc = latestDoc.current;
    const isCurrent = () => scope.current === startedScope && refreshVersion.current === version;
    const isLive = design === 'unless-edited';
    if (!isLive) userRefreshes.current++;

    try {
      const [transactions, dashboards, groupMembers, categories] = await Promise.all([
        apiGet(z.array(transactionSchema), `/groups/${g}/transactions`, signal),
        design === 'keep'
          ? Promise.resolve(null)
          : apiGet(z.array(savedDashboardSchema), `/groups/${g}/dashboards`, signal),
        apiGet(z.array(memberSchema), `/groups/${g}/members`, signal),
        apiGet(z.array(groupCategorySchema), `/groups/${g}/categories`, signal),
      ]);
      if (!isCurrent()) return;
      setRefreshFailed(false);
      setLoadFailure('');
      setLoadedLedgerScope(startedScope);
      setRows(current => keepUnsavedRows(transactions, current, unsavedRowIds.current));
      setMembers(groupMembers);
      setGroupCategories(categories);

      // Unsaved or in-flight design edits win over another device's saved design until they are settled.
      const designUntouched =
        !designInUse.current && !pendingSave.current && latestDoc.current === startedDoc;

      if (dashboards && (design === 'replace' || designUntouched)) {
        setSaved(dashboards[0] ?? null);
        setDoc(dashboards[0]?.document ?? template('paper'));
        setDirty(false);
      }
    } catch (error) {
      if (!isCurrent() || signal?.aborted) return;
      setRefreshFailed(true);
      throw error;
    } finally {
      if (!isLive) userRefreshes.current--;
    }
  }

  /** A poll never supersedes a refresh or write the user started. */
  async function refreshLive(signal: AbortSignal) {
    if (busy || userRefreshes.current > 0) return;

    try {
      await refresh(group, 'unless-edited', signal);
      if (me && scope.current === `${me.user.id}:${group}`) lastSession.remember(me.user.id, group);
    } catch (error) {
      // The refusal handler already re-checks the session; ending it here too would race that check.
      if (error instanceof ApiClientError && error.status === 401) return;

      if (error instanceof ApiClientError && [403, 404].includes(error.status)) void loadMe();
      throw error;
    }
  }

  function editRow(id: string, patch: Partial<Transaction>) {
    unsavedRowIds.current = new Set([...unsavedRowIds.current, id]);
    setRows(current => current.map(row => (row.id === id ? { ...row, ...patch } : row)));
  }

  useLiveRefresh(me && group && !ledgerLoading ? scope.current : undefined, refreshLive);

  useEffect(() => {
    window.scrollTo(0, 0);
    setLoadedLedgerScope(null);
    setRefreshFailed(false);
    pendingSave.current = null;
    rejectedSave.current = null;
    setPendingDesign(null);
    unsavedRowIds.current = new Set();
    setRows([]);
    setMembers([]);
    setGroupCategories([]);
    setSaved(null);
    setDoc(template('paper'));
    setDirty(false);
    setSelected(null);
    setEditing(false);
    setImportRetained(false);
    setImportOpen(false);
    setImportCapture(undefined);
    const startedScope = scope.current;
    let isCurrentLoad = true;

    if (group)
      void refresh(group, 'replace')
        .catch((failure: unknown) => {
          if (isCurrentLoad) setLoadFailure(failureMessage(failure));
        })
        .finally(() => {
          if (isCurrentLoad) setSettledLedgerScope(startedScope);
        });

    return () => {
      isCurrentLoad = false;
      setSettledLedgerScope(current => (current === startedScope ? null : current));
    };
  }, [group, me?.user.id]);

  useEffect(() => {
    if (!me?.groups.some(g => g.id === group)) return;

    rememberSelectedGroup(me.user.id, group);
    rememberConfirmedSession(me.user.id, group);
  }, [group, me]);

  async function run(fn: () => Promise<void>) {
    setNotice('');
    await ledgerAction.run(fn);
  }

  /** A reload's failure is a load failure, so the next successful refresh clears it. */
  async function reloadLedger(design: DesignRefresh) {
    setLoadFailure('');
    setNotice('');

    await ledgerAction.run(async () => {
      try {
        await refresh(group, design);
      } catch (failure) {
        setLoadFailure(failureMessage(failure, ledgerReloadFailedMessage));
      }
    });
  }

  async function logout() {
    if (!me) return;
    if (isAndroid)
      await capture.configure({ ownerId: me.user.id, enabled: false, packages: [], senders: [] });
    await signOutOfServer();
    forgetSelectedGroup(me.user.id);
    await lastSession.forget();
    leaveSignedInShell();

    const { releaseLocalModels } = await import('./model/local-model');
    await releaseLocalModels();
  }

  async function signOutOfServer() {
    try {
      await apiSend(acknowledgementSchema, '/auth/logout', { method: 'POST' });
    } catch (error) {
      // A refused sign-out means the server had already ended this session.
      if (!(error instanceof ApiClientError && error.status === 401)) throw error;
    }
  }

  function leaveSignedInShell() {
    scope.current = '';
    setCsrf('');
    setLoadFailure('');
    setSessionUnavailable(false);
    setOfflineResend(false);
    setMe(null);
    setRows([]);
    setMembers([]);
    setGroup('');
    setPage('dashboard');
    setNotice('');
    setImportRetained(false);
    setImportOpen(false);
    setImportCapture(undefined);
  }

  function update(next: Dashboard) {
    latestDoc.current = next;
    setDoc(next);
    setDirty(true);
  }

  function revealFromUnderInspector(focused: HTMLElement) {
    const sheet = inspectorRef.current?.getBoundingClientRect();
    if (!sheet || !focused.closest('.widget-tools')) return;
    const box = focused.getBoundingClientRect();
    const isCovered =
      box.bottom > sheet.top &&
      box.top < sheet.bottom &&
      box.right > sheet.left &&
      box.left < sheet.right;
    // Focus never scrolls a control that is already inside the viewport, even under the sheet.
    if (isCovered) window.scrollBy({ top: box.bottom - sheet.top + inspectorClearancePx });
  }

  function updateWidget(id: string, patch: Partial<Widget>) {
    update({ ...doc, widgets: doc.widgets.map(w => (w.id === id ? { ...w, ...patch } : w)) });
  }

  function applyTransaction(value: Transaction) {
    unsavedRowIds.current = new Set([...unsavedRowIds.current].filter(id => id !== value.id));
    // Preserve unrelated edits while updating the original and its linked refunds.
    setRows(current =>
      current.map(row =>
        row.id === value.id
          ? value
          : row.refundOf === value.id
            ? {
                ...row,
                category: value.category,
                groupCategoryId: value.groupCategoryId,
                payerId: value.payerId,
                consumerId: value.consumerId,
              }
            : row,
      ),
    );
  }

  async function readTransactionConflict(conflict: TransactionConflict) {
    const startedScope = scope.current;
    const latest = (await apiGet(z.array(transactionSchema), `/groups/${group}/transactions`)).find(
      row => row.id === conflict.local.id,
    );
    if (scope.current !== startedScope) return;
    if (!latest) throw new Error('충돌한 내역을 찾지 못했어요. 입력한 내용은 유지됩니다.');
    setTransactionConflict({ ...conflict, latest });
  }

  async function saveTransaction(transaction: Transaction, mode: 'confirm' | 'people') {
    const startedScope = scope.current;
    ++refreshVersion.current;

    try {
      const people = {
        revision: transaction.revision,
        payerId: transaction.payerId ?? null,
        consumerId: transaction.consumerId ?? null,
      };

      const result = await apiSend(
        transactionSchema,
        `/groups/${group}/transactions/${transaction.id}${mode === 'people' ? '/people' : ''}`,
        mode === 'people'
          ? { method: 'PUT', body: people }
          : {
              method: 'PATCH',
              body: {
                ...people,
                category: transaction.category,
                groupCategoryId: transaction.groupCategoryId ?? null,
              },
            },
      );
      if (scope.current !== startedScope) return;

      ++refreshVersion.current;
      applyTransaction(result);
      setTransactionConflict(null);
      setNotice(mode === 'people' ? '사람 정보를 저장했어요.' : '분류를 확인했어요.');
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 409 &&
        scope.current === startedScope
      ) {
        const conflict: TransactionConflict = { local: transaction, latest: null, mode };
        setTransactionConflict(conflict);

        try {
          await readTransactionConflict(conflict);
        } catch {
          /* User can retry the read; keep the submitted values. */
        }

        throw new Error('다른 기기에서 바뀐 내역과 요청 값을 확인하고 사용할 내용을 선택하세요.');
      }

      throw error;
    }
  }

  async function readDesignConflict(id: string) {
    const startedScope = scope.current;
    const dashboards = await apiGet(z.array(savedDashboardSchema), `/groups/${group}/dashboards`);
    if (scope.current !== startedScope) return;
    const latest = dashboards.find(item => item.id === id);
    if (!latest) throw new Error('충돌한 디자인을 찾지 못했어요. 현재 편집은 유지됩니다.');
    setDesignConflict({ id, latest });
  }

  async function saveRecovered() {
    await save(undefined, true);
  }

  async function acceptLatestDesign() {
    if (!designConflict?.latest) return;

    const startedScope = scope.current,
      latest = designConflict.latest;

    const queued = (await loadDesignSaves(me!.user.id, group)).find(
      row => rejectedSave.current && sameDesignRequest(row.payload, rejectedSave.current),
    );

    if (queued) {
      if (!rejectedSave.current || !sameDesignRequest(queued.payload, rejectedSave.current))
        throw new Error('다른 창에서 저장 요청을 바꿨어요. 저장 요청을 다시 확인하세요.');

      await finishDesignSave(me!.user.id, group, queued);
    }

    if (scope.current !== startedScope) return;

    rejectedSave.current = null;
    setSaveQueueVersion(value => value + 1);
    latestDoc.current = latest.document;
    setDoc(latest.document);
    setSaved(latest);
    setDirty(false);
    setSelected(null);
    setDesignConflict(null);
    ledgerAction.clear();
    setNotice('서버의 최신 디자인을 불러왔어요.');
  }

  async function save(base?: Saved, recovering = false) {
    if (designConflict && !base && !recovering)
      throw new Error('다른 기기의 디자인과 현재 편집 중 사용할 내용을 선택하세요.');
    const startedScope = scope.current;

    const request = pendingSave.current ?? {
      id: base?.id ?? saved?.id ?? unsavedDesignId.current,
      revision: base?.revision ?? saved?.revision ?? 0,
      document: doc,
    };

    const ownerId = me!.user.id,
      groupId = group;

    const queued = await prepareDesignSave(
      ownerId,
      groupId,
      request,
      base ? (rejectedSave.current ?? undefined) : undefined,
    );
    if (scope.current !== startedScope) return;

    pendingSave.current = request;
    setSaveQueueVersion(value => value + 1);

    let result: Saved;

    try {
      result = await apiSend(savedDashboardSchema, `/groups/${group}/dashboards/${request.id}`, {
        method: 'PUT',
        body: { revision: request.revision, document: request.document },
      });
    } catch (error) {
      // Auth/rate-limit errors do not settle an earlier uncertain write.
      if (
        error instanceof ApiClientError &&
        [400, 422].includes(error.status) &&
        scope.current === startedScope &&
        pendingSave.current === request
      ) {
        await finishDesignSave(ownerId, groupId, queued);
        setSaveQueueVersion(value => value + 1);
        pendingSave.current = null;
      }

      if (
        error instanceof ApiClientError &&
        error.status === 409 &&
        scope.current === startedScope
      ) {
        pendingSave.current = null;
        rejectedSave.current = request;

        setDesignConflict({ id: request.id, latest: null });

        try {
          await readDesignConflict(request.id);
        } catch {
          /* Keep a visible retry without losing local edits. */
        }
      }

      throw error;
    }

    if (scope.current !== startedScope) return;

    ++refreshVersion.current;
    pendingSave.current = null;
    rejectedSave.current = null;
    setSaved(result);
    setDesignConflict(null);

    const changed = latestDoc.current !== request.document;

    setDirty(changed);
    setNotice(
      changed
        ? '이전 저장을 확인했어요. 새로 편집한 내용은 한 번 더 저장하세요.'
        : '다이어리를 저장했어요.',
    );

    try {
      await finishDesignSave(ownerId, groupId, queued);
    } catch {
      throw new Error(
        '서버 저장은 확인했지만 기기의 저장 요청 정리에 실패했어요. 저장 요청을 다시 확인해 주세요.',
      );
    } finally {
      if (scope.current === startedScope) setSaveQueueVersion(value => value + 1);
    }
  }

  if (erasingOwner)
    return (
      <AccountErasureGate
        ownerId={erasingOwner}
        onDone={() => {
          setErasingOwner(null);
          setLoading(true);
          void loadMe();
        }}
      />
    );

  if (recoveryToken !== undefined)
    return (
      <RecoveryPanel
        key={recoveryToken}
        token={recoveryToken}
        onClose={() => location.replace(location.pathname + '?login=1')}
      />
    );

  if (!me && lastSession.offlineStart && (loading || sessionUnavailable))
    return (
      <OfflineEntry
        key={`${lastSession.offlineStart.ownerId}:${lastSession.offlineStart.groupId}`}
        ownerId={lastSession.offlineStart.ownerId}
        groupId={lastSession.offlineStart.groupId}
        onRetry={() => {
          setLoadFailure('');
          setLoading(true);
          void loadMe();
        }}
      />
    );

  if (loading)
    return (
      <main className="loading">
        speely<span>우리의 기록을 펼치는 중…</span>
      </main>
    );

  if (!me && sessionUnavailable)
    return (
      <main className="loading">
        <strong>speely</strong>
        <span role="alert">서버에 연결하지 못해 로그인 상태를 확인할 수 없어요.</span>
        <span>연결을 확인한 뒤 다시 시도해 주세요.</span>
        {sessionNotice && <span role="status">{sessionNotice}</span>}
        <button
          className="secondary"
          onClick={() => {
            setLoadFailure('');
            setLoading(true);
            void loadMe();
          }}
        >
          연결 다시 시도
        </button>
      </main>
    );

  if (!me)
    return (
      <Auth
        key={verificationToken !== undefined ? 'verify-login' : 'auth'}
        verifyEmail={verificationToken !== undefined}
        notice={[sessionNotice, captureSession.stoppedMessage].filter(Boolean).join(' ')}
        onLogin={() => void loadMe()}
      />
    );

  if (verificationToken !== undefined)
    return (
      <main className="loading">
        <EmailVerificationPanel
          key={verificationToken}
          token={verificationToken}
          onClose={clearVerificationToken}
        />
      </main>
    );

  if (ledgerLoading)
    return (
      <main className="loading">
        speely<span>가계부를 불러오고 있어요…</span>
      </main>
    );

  if (loadedLedgerScope !== scope.current)
    return (
      <main className="loading ledger-unavailable">
        <strong>speely</strong>
        <span role="alert">
          가계부를 불러오지 못했어요. 아직 소비 내역과 합계를 확인할 수 없습니다.
        </span>
        <span>연결을 확인한 뒤 다시 시도하거나 다른 가계부를 선택하세요.</span>
        <label>
          가계부 선택
          <select
            aria-label="가계부 선택"
            disabled={busy}
            value={group}
            onChange={e => setGroup(e.target.value)}
          >
            {me.groups.map(g => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        {(loadFailure || error) && <span>{loadFailure || error}</span>}
        <button className="secondary" disabled={busy} onClick={() => void reloadLedger('replace')}>
          {busy ? '다시 불러오는 중…' : '소비 내역 다시 불러오기'}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            setLoadFailure('');
            void run(logout);
          }}
        >
          로그아웃
        </button>
      </main>
    );

  const pending = rows.filter(t => t.classification === 'suggested' && t.ownerId === me.user.id);
  const active = doc.widgets.find(w => w.id === selected);

  const openImport = (record?: CapturedRecord) => {
    setImportCapture(record);
    setImportRetained(true);
    setImportOpen(true);
  };

  const renderPageHeading = (title: string = pageHeadings[page].title, actions?: ReactNode) => {
    const heading = pageHeadings[page];

    return (
      <div className="page-heading">
        <div>
          <span className="eyebrow">{heading.eyebrow}</span>
          <h1>{title}</h1>
          <p>{heading.lead}</p>
        </div>
        <div className="heading-actions">
          <button className="secondary" onClick={() => openImport()}>
            <Plus size={17} />
            소비 가져오기
          </button>
          {actions}
        </div>
      </div>
    );
  };

  const renderDashboard = (): PageView => {
    return {
      main: (
        <>
          <DesignSaveRecovery
            key={`save:${me.user.id}:${group}`}
            ownerId={me.user.id}
            groupId={group}
            busy={busy}
            version={saveQueueVersion}
            onRecover={request => {
              pendingSave.current = request;
              rejectedSave.current = null;
              setDesignConflict(null);
              latestDoc.current = request.document;
              setDoc(request.document);
              setDirty(true);
              setEditing(true);
              setSelected(null);
              void run(() => saveRecovered());
            }}
          />
          <DesignDraftPanel
            key={`${me.user.id}:${group}`}
            ownerId={me.user.id}
            groupId={group}
            busy={busy || !!pendingSave.current}
            editing={editing}
            current={{
              id: saved?.id ?? unsavedDesignId.current,
              revision: saved?.revision ?? 0,
              document: doc,
            }}
            committed={saved}
            onRestore={draft => {
              pendingSave.current = null;
              setSaved(draft);
              setDesignConflict(null);
              setPendingDesign(null);
              update(draft.document);
              setSelected(null);
              setEditing(true);
            }}
          />
          {designConflict && (
            <ConflictPanel label="디자인 저장 충돌">
              <h2>다른 기기에서 디자인을 변경했어요</h2>
              <p>현재 편집은 유지됩니다. 최신 디자인을 확인한 뒤 사용할 내용을 선택하세요.</p>
              {designConflict.latest ? (
                <>
                  <details>
                    <summary>서버 최신 디자인 미리보기</summary>
                    <h3>{designConflict.latest.document.title}</h3>
                    <p>{themeNames[designConflict.latest.document.theme]}</p>
                    <div className={`diary-grid font-${designConflict.latest.document.font}`}>
                      {designConflict.latest.document.widgets.map(widget => (
                        <article
                          key={widget.id}
                          className={`preview-card ink-${widgetInk(widget.color)} ${widget.width === 'full' ? 'full' : ''}`}
                          style={{
                            backgroundColor: widget.color,
                            transform: `rotate(${widget.rotation}deg)`,
                          }}
                        >
                          <h2>{widget.title}</h2>
                          <WidgetBody
                            widget={widget}
                            rows={rows}
                            groupCategories={groupCategories}
                          />
                        </article>
                      ))}
                    </div>
                  </details>
                  <p>
                    최신 디자인을 사용하면 현재 편집이 바뀝니다. 현재 편집으로 저장하면 미리본 서버
                    디자인 전체를 대체합니다.
                  </p>
                  <button
                    disabled={busy || !!pendingSave.current}
                    onClick={() => void run(acceptLatestDesign)}
                  >
                    최신 디자인 사용
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void run(() => save(designConflict.latest!))}
                  >
                    현재 편집으로 다시 저장
                  </button>
                </>
              ) : (
                <>
                  <p>최신 디자인을 불러오지 못했어요. 연결 후 다시 확인하세요.</p>
                  <button
                    disabled={busy}
                    onClick={() => void run(() => readDesignConflict(designConflict.id))}
                  >
                    충돌 디자인 다시 확인
                  </button>
                </>
              )}
            </ConflictPanel>
          )}
          {renderPageHeading(
            doc.title,
            <button
              className="primary"
              disabled={busy}
              onClick={() => (editing ? void run(save) : setEditing(true))}
            >
              {editing ? <Check size={17} /> : <Palette size={17} />}{' '}
              {editing ? (dirty ? '변경 저장' : '저장하기') : '다이어리 꾸미기'}
            </button>,
          )}
          {pendingDesign && (
            <section className="panel generated-review" aria-label="생성 디자인 검토">
              <h2>생성 결과가 도착했어요</h2>
              <p>
                직접 편집한 화면을 유지하고 있어요. 생성 결과를 적용하면 현재 디자인 전체가 아래
                미리보기로 바뀝니다. 저장은 별도로 해야 해요.
              </p>
              <details>
                <summary>생성 디자인 미리보기</summary>
                <h3>{pendingDesign.title}</h3>
                <p>
                  {themeNames[pendingDesign.theme]} · {fontNames[pendingDesign.font]}
                </p>
                <div className={`diary-grid font-${pendingDesign.font}`}>
                  {pendingDesign.widgets.map(widget => (
                    <article
                      key={widget.id}
                      className={`preview-card ink-${widgetInk(widget.color)} ${widget.width === 'full' ? 'full' : ''}`}
                      style={{
                        backgroundColor: widget.color,
                        transform: `rotate(${widget.rotation}deg)`,
                      }}
                    >
                      <h2>{widget.title}</h2>
                      <WidgetBody widget={widget} rows={rows} groupCategories={groupCategories} />
                    </article>
                  ))}
                </div>
              </details>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setPendingDesign(null);
                  setNotice('직접 편집한 디자인을 유지했어요.');
                }}
              >
                현재 편집 유지
              </button>
              <button
                className="primary"
                disabled={busy}
                onClick={() => {
                  update(pendingDesign);
                  setPendingDesign(null);
                  setSelected(null);
                  setNotice('생성 결과를 적용했어요. 확인하고 저장하세요.');
                }}
              >
                생성 결과로 바꾸기
              </button>
            </section>
          )}
          <form
            className="prompt-bar"
            onSubmit={e => {
              e.preventDefault();
              if (busy || pendingDesign) return;
              const prompt = String(new FormData(e.currentTarget).get('prompt'));

              void run(async () => {
                const startedScope = scope.current;
                const base = latestDoc.current;
                const generated = await generateDesign({
                  group,
                  userId: me.user.id,
                  request: prompt,
                  document: base,
                  members,
                  groupCategories,
                  onProgress: message => {
                    if (scope.current === startedScope) setNotice(message);
                  },
                }).catch((error: unknown) => {
                  // A run superseded by a group or account switch was cancelled on purpose; it ends quietly.
                  if (scope.current !== startedScope) return undefined;
                  setNotice('');
                  throw error;
                });

                if (scope.current !== startedScope || !generated) return;

                if (latestDoc.current !== base) {
                  setPendingDesign(generated);
                  setNotice(
                    '생성 중 직접 편집한 내용이 있어요. 미리보기를 보고 적용 여부를 선택하세요.',
                  );
                } else {
                  update(generated);
                  setNotice('디자인을 만들었어요. 확인하고 저장하세요.');
                }
              });
            }}
          >
            <Sparkles size={20} />
            <input
              name="prompt"
              aria-label="원하는 다이어리 디자인"
              required
              maxLength={designRequestLimit}
              placeholder="“파스텔 다이어리처럼, 소비 달력과 카페 영수증을 넣어줘”"
            />
            <button aria-label="디자인 생성" disabled={busy || !!pendingDesign}>
              <ArrowRight size={19} />
            </button>
          </form>
          <p className="muted design-disclosure">{designDisclosure}</p>
          {editing && (
            <div className="design-toolbar">
              <label>
                테마
                <select
                  value={doc.theme}
                  onChange={e => {
                    const theme = dashboardThemeSchema.safeParse(e.target.value);
                    if (theme.success) update({ ...doc, theme: theme.data });
                  }}
                >
                  {Object.entries(themeNames).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                글꼴
                <select
                  value={doc.font}
                  onChange={e => {
                    const font = dashboardFontSchema.safeParse(e.target.value);
                    if (font.success) update({ ...doc, font: font.data });
                  }}
                >
                  {Object.entries(fontNames).map(([font, label]) => (
                    <option key={font} value={font}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                요소 추가
                <select
                  value=""
                  onChange={e => {
                    const kind = widgetKindSchema.safeParse(e.target.value);
                    if (kind.success && doc.widgets.length < 24)
                      update({
                        ...doc,
                        widgets: [...doc.widgets, newWidget(kind.data, '새로운 기록')],
                      });
                  }}
                >
                  <option value="">선택하세요</option>
                  {Object.entries(widgetKindLabels).map(([kind, label]) => (
                    <option key={kind} value={kind}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => {
                  setEditing(false);
                  setSelected(null);
                }}
              >
                편집 닫기
              </button>
            </div>
          )}
          <div
            className={`diary-grid font-${doc.font}`}
            onFocus={event => revealFromUnderInspector(event.target)}
          >
            {doc.widgets.map((w, index) => (
              <article
                key={w.id}
                className={`widget widget-${w.kind} ink-${widgetInk(w.color)} ${w.width === 'full' ? 'full' : ''} ${selected === w.id ? 'selected' : ''}`}
                style={{ backgroundColor: w.color, transform: `rotate(${w.rotation}deg)` }}
                onClick={() => editing && setSelected(w.id)}
              >
                {editing && (
                  <div className="widget-tools">
                    <button
                      aria-label={`${w.title} 편집`}
                      onClick={e => {
                        e.stopPropagation();
                        setSelected(w.id);
                      }}
                    >
                      <Palette size={15} />
                    </button>
                    <button
                      aria-label={`${w.title} 앞으로 이동`}
                      disabled={index === 0}
                      onClick={e => {
                        e.stopPropagation();
                        const widgets = [...doc.widgets];
                        [widgets[index - 1], widgets[index]] = [widgets[index], widgets[index - 1]];
                        update({ ...doc, widgets });
                      }}
                    >
                      <ArrowLeft size={15} />
                    </button>
                    <button
                      aria-label={`${w.title} 뒤로 이동`}
                      disabled={index === doc.widgets.length - 1}
                      onClick={e => {
                        e.stopPropagation();
                        const widgets = [...doc.widgets];
                        [widgets[index + 1], widgets[index]] = [widgets[index], widgets[index + 1]];
                        update({ ...doc, widgets });
                      }}
                    >
                      <ArrowRight size={15} />
                    </button>
                    <button
                      aria-label={`${w.title} 삭제`}
                      disabled={doc.widgets.length === 1}
                      onClick={e => {
                        e.stopPropagation();
                        update({ ...doc, widgets: doc.widgets.filter(x => x.id !== w.id) });
                      }}
                    >
                      <X size={15} />
                    </button>
                  </div>
                )}
                <h2>{w.title}</h2>
                <WidgetBody widget={w} rows={rows} groupCategories={groupCategories} />
              </article>
            ))}
          </div>
          <p className="page-footnote">
            MADE OF SMALL, EVERYDAY MOMENTS <BrandMark />
          </p>
        </>
      ),
      aside: editing && active && (
        <aside ref={inspectorRef} className="inspector" aria-label="위젯 편집">
          <div className="panel-heading">
            <h2>내 취향으로</h2>
            <button
              className="secondary"
              aria-label="꾸민 다이어리 저장"
              disabled={busy || !dirty}
              onClick={() => void run(save)}
            >
              <Check size={16} />
              저장
            </button>
            <button aria-label="요소 편집 닫기" onClick={() => setSelected(null)}>
              <X size={18} />
            </button>
          </div>
          <label>
            제목
            <input
              value={active.title}
              maxLength={60}
              onChange={e => updateWidget(active.id, { title: e.target.value })}
            />
          </label>
          <label>
            색감
            <input
              type="color"
              value={active.color}
              onChange={e => updateWidget(active.id, { color: e.target.value })}
            />
          </label>
          <label>
            크기
            <select
              value={active.width}
              onChange={e => {
                const width = widgetWidthSchema.safeParse(e.target.value);
                if (width.success) updateWidget(active.id, { width: width.data });
              }}
            >
              <option value="half">반 칸</option>
              <option value="full">한 칸 가득</option>
            </select>
          </label>
          <label>
            기울기
            <input
              type="range"
              min={-8}
              max={8}
              value={active.rotation}
              onChange={e => updateWidget(active.id, { rotation: Number(e.target.value) })}
            />
          </label>
          {['note', 'sticker'].includes(active.kind) && (
            <label>
              내용
              <textarea
                value={active.content}
                maxLength={500}
                onChange={e => updateWidget(active.id, { content: e.target.value })}
              />
            </label>
          )}
          <label>
            소비 기간
            <select
              value={active.query.period}
              onChange={e =>
                updateWidget(active.id, {
                  query: withPeriod(
                    active.query,
                    periodSchema.parse(e.target.value),
                    seoulDate(new Date()),
                  ),
                })
              }
            >
              <option value="this-month">이번 달</option>
              <option value="last-month">지난달</option>
              <option value="this-week">이번 주</option>
              <option value="all">전체</option>
              <option value="custom">직접 지정</option>
            </select>
          </label>
          {active.query.period === 'custom' && (
            <CustomRangeInputs
              query={active.query}
              onChange={query => updateWidget(active.id, { query })}
            />
          )}
          <label>
            가맹점에 포함된 말
            <input
              maxLength={120}
              value={active.query.merchant ?? ''}
              onChange={e =>
                updateWidget(active.id, {
                  query: { ...active.query, merchant: e.target.value || null },
                })
              }
            />
          </label>
          <label>
            기록한 사람
            <select
              value={active.query.ownerId ?? ''}
              onChange={e =>
                updateWidget(active.id, {
                  query: { ...active.query, ownerId: e.target.value || null },
                })
              }
            >
              <option value="">모두</option>
              {members.map(member => (
                <option key={member.id} value={member.id}>
                  {member.id === me.user.id ? '나' : member.name}
                </option>
              ))}
            </select>
          </label>
          <PeopleFields
            members={members}
            emptyLabel="전체"
            prefix="조회할 "
            value={active.query}
            onChange={people => updateWidget(active.id, { query: { ...active.query, ...people } })}
          />
          <label>
            카테고리
            <CategorySelect
              label="카테고리"
              groups={groupCategories}
              category={active.query.category}
              groupCategoryId={active.query.groupCategoryId}
              allowAll
              onChange={(category, id) =>
                updateWidget(active.id, {
                  query: { ...active.query, category, groupCategoryId: id },
                })
              }
            />
          </label>
          {active.kind === 'gauge' && (
            <label>
              예산
              <input
                type="number"
                min={1}
                max={1000000000}
                value={active.budget ?? 1000000}
                onChange={e => updateWidget(active.id, { budget: Number(e.target.value) })}
              />
            </label>
          )}
        </aside>
      ),
    };
  };

  const renderTransactionList = (view: 'transactions' | 'review'): PageView => {
    const reviewing = view === 'review';
    const listed = reviewing ? pending : rows;

    return {
      main: (
        <>
          {transactionConflict && (
            <ConflictPanel label="소비 내역 수정 충돌">
              <h2>{transactionConflict.local.merchant} 내역이 다른 기기에서 바뀌었어요</h2>
              <p>
                충돌한 요청의 값을 이 화면에 유지하고 있습니다. 최신 값을 확인한 뒤 선택하세요. 다른
                내역의 편집은 유지됩니다.
              </p>
              <dl>
                {[
                  { label: '충돌한 요청', value: transactionConflict.local },
                  { label: '서버 최신 내역', value: transactionConflict.latest },
                ].map(
                  ({ label, value }) =>
                    value && (
                      <React.Fragment key={label}>
                        <dt>{label}</dt>
                        <dd>
                          {categoryLabel(value, groupCategories)} · 카드:{' '}
                          {members.find(member => member.id === value.payerId)?.name ?? '미확인'} ·
                          소비:{' '}
                          {members.find(member => member.id === value.consumerId)?.name ?? '미확인'}
                        </dd>
                      </React.Fragment>
                    ),
                )}
              </dl>
              {transactionConflict.latest ? (
                <>
                  <p>
                    최신 값을 사용하면 이 내역의 현재 입력을 바꿉니다. 요청 값으로 저장하면{' '}
                    {transactionConflict.mode === 'people'
                      ? '카드 소유자와 소비자'
                      : '분류·카드 소유자·소비자'}
                    를 대체합니다.
                    {transactionConflict.latest.refundOf
                      ? ' 연결된 환불은 원 결제의 최신 분류와 사람 정보를 따릅니다.'
                      : ''}
                  </p>
                  <button
                    disabled={busy}
                    onClick={() => {
                      applyTransaction(transactionConflict.latest!);
                      setTransactionConflict(null);
                      ledgerAction.clear();
                      setNotice('서버의 최신 내역을 불러왔어요.');
                    }}
                  >
                    최신 내역 사용
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        saveTransaction(
                          {
                            ...transactionConflict.local,
                            ...(transactionConflict.latest!.refundOf
                              ? {
                                  category: transactionConflict.latest!.category,
                                  groupCategoryId: transactionConflict.latest!.groupCategoryId,
                                  payerId: transactionConflict.latest!.payerId,
                                  consumerId: transactionConflict.latest!.consumerId,
                                }
                              : {}),
                            revision: transactionConflict.latest!.revision,
                          },
                          transactionConflict.mode,
                        ),
                      )
                    }
                  >
                    요청 값으로 다시 저장
                  </button>
                </>
              ) : (
                <>
                  <p>최신 내역을 불러오지 못했어요. 연결 후 다시 확인하세요.</p>
                  <button
                    disabled={busy}
                    onClick={() => void run(() => readTransactionConflict(transactionConflict))}
                  >
                    충돌 내역 다시 확인
                  </button>
                </>
              )}
            </ConflictPanel>
          )}
          {renderPageHeading()}
          <section className="panel">
            <div className="panel-heading">
              <h2>
                {reviewing ? `확인할 내역 ${pending.length}건` : `모든 소비 ${rows.length}건`}
              </h2>
              {reviewing && pending.length > 0 && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      for (const t of pending) await saveTransaction(t, 'confirm');
                      setNotice('분류를 모두 확인했어요.');
                    })
                  }
                >
                  <CheckCheck size={16} />
                  제안대로 모두 확인
                </button>
              )}
            </div>
            <div className="transaction-list">
              {listed.map(t => (
                <div className="transaction" key={t.id}>
                  <span className={`category-icon cat-${t.category}`}>
                    {t.kind === 'refund'
                      ? '↩'
                      : t.category === '카페'
                        ? '☕'
                        : t.category === '식비'
                          ? '◒'
                          : '✦'}
                  </span>
                  <div className="transaction-detail">
                    <strong>{t.merchant}</strong>
                    <small>
                      {t.date} {t.time} · {t.issuer} ·{' '}
                      {t.ownerId === me.user.id
                        ? '나'
                        : (members.find(m => m.id === t.ownerId)?.name ?? '공유 멤버')}{' '}
                      기록 · 카드: {members.find(m => m.id === t.payerId)?.name ?? '미확인'} · 소비:{' '}
                      {members.find(m => m.id === t.consumerId)?.name ?? '미확인'}
                    </small>
                    {t.ownerId === me.user.id && !t.refundOf && (
                      <details
                        onToggle={event => {
                          if (
                            event.currentTarget.open &&
                            window.matchMedia('(max-width:700px)').matches
                          )
                            event.currentTarget.scrollIntoView({ block: 'center' });
                        }}
                      >
                        <summary aria-label={`${t.merchant} 사람 정보 수정`}>
                          사람 정보 수정
                        </summary>
                        <PeopleFields
                          members={members}
                          disabled={busy}
                          prefix={`${t.merchant} `}
                          value={t}
                          onChange={people => editRow(t.id, people)}
                        />
                        {!reviewing && (
                          <button
                            className="secondary people-save"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await saveTransaction(t, 'people');
                              })
                            }
                          >
                            사람 정보 저장
                          </button>
                        )}
                      </details>
                    )}
                    {reviewing && t.patternSuggestion && (
                      <>
                        <small>
                          비슷한 금액·시간대의 공통 패턴 제안: {t.patternSuggestion.category}.
                          가맹점·구매 품목을 확인한 결과는 아니에요.
                        </small>
                        <button
                          className="text-button"
                          onClick={() =>
                            editRow(t.id, {
                              category: t.patternSuggestion!.category,
                              patternSuggestion: undefined,
                            })
                          }
                        >
                          {t.patternSuggestion.category} 제안 선택
                        </button>
                      </>
                    )}
                  </div>
                  {reviewing ? (
                    <CategorySelect
                      label={`${t.merchant} 분류`}
                      groups={groupCategories}
                      category={t.category}
                      groupCategoryId={t.groupCategoryId}
                      disabled={busy || !!t.refundOf}
                      onChange={(category, id) => {
                        if (category) editRow(t.id, { category, groupCategoryId: id });
                      }}
                    />
                  ) : (
                    <span className="category-tag">
                      {categoryLabel(t, groupCategories)}
                      {t.classification === 'suggested' ? ' · 확인 전' : ''}
                    </span>
                  )}
                  <strong className="transaction-amount">
                    {t.kind === 'refund' ? '-' : ''}
                    {won(t.amount)}
                  </strong>
                  {reviewing && (
                    <button
                      aria-label={`${t.merchant} 확인`}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await saveTransaction(t, 'confirm');
                        })
                      }
                    >
                      <Check size={18} />
                    </button>
                  )}
                </div>
              ))}
              {listed.length === 0 && (
                <div className="empty-state">
                  <span>✳</span>
                  <h3>{reviewing ? '모두 확인했어요' : '아직 비어 있는 첫 페이지'}</h3>
                  <p>
                    {reviewing
                      ? '새로운 소비가 도착하면 여기에서 만나요.'
                      : '카드 내역을 가져와 우리의 이야기를 시작해요.'}
                  </p>
                  <button
                    className="secondary"
                    onClick={() => {
                      setImportCapture(undefined);
                      setImportRetained(true);
                      setImportOpen(true);
                    }}
                  >
                    소비 가져오기
                  </button>
                </div>
              )}
            </div>
          </section>
        </>
      ),
    };
  };

  const renderSettings = (): PageView => {
    return {
      main: (
        <>
          {renderPageHeading()}
          <section className="panel settings-panel">
            <h2>내 계정</h2>
            <p>{me.user.name}님으로 로그인했어요.</p>
            <button className="secondary" disabled={busy} onClick={() => void run(logout)}>
              <LogOut size={17} />이 계정에서 로그아웃
            </button>
            <a className="policy-link" href={privacyPolicyUrl}>
              개인정보 처리방침
            </a>
          </section>
          {deviceErasureMessage && <p role="status">{deviceErasureMessage}</p>}
          <AccountDeletionPanel
            ownerId={me.user.id}
            onBusyChange={setPanelBusy}
            onDeleted={() => {
              const owner = me.user.id;
              scope.current = '';
              setCsrf('');
              setMe(null);
              setRows([]);
              setMembers([]);
              setGroup('');
              setPage('dashboard');
              setErasingOwner(owner);
              // A session the user deleted is not one the server ended: the sign-in form stays silent.
              void lastSession.forget().catch(
                // The run's flag is already cleared, and erasure forgets the stored ids again.
                () => {},
              );
            }}
          />
          <EmailVerificationPanel key={'email-' + me.user.id} />
          <PasswordPanel onBusyChange={setPanelBusy} onSessionRefresh={loadMe} />
          <CapturePanel
            key={me.user.id}
            userId={me.user.id}
            onReview={record => {
              setImportCapture(record);
              setImportRetained(true);
              setImportOpen(true);
            }}
          />
          <GroupCategoriesPanel
            key={`categories:${group}`}
            group={group}
            categories={groupCategories}
            onChange={() => refresh()}
          />
          <RulesPanel
            key={group}
            group={group}
            userId={me.user.id}
            groupCategories={groupCategories}
          />
          <section className="panel settings-panel">
            <h2>소비 패턴 개선 참여</h2>
            <p>
              확정한 분류의 금액 구간과 시간대 등을 사용해 모호한 소비의 분류를 개선합니다. 이름,
              정확한 거래 시각과 가맹점은 공통 패턴에 포함하지 않아요. 참여하지 않아도 가계부를
              사용할 수 있어요.
            </p>
            <label className="toggle-row">
              <span>선택적으로 참여하기</span>
              <input
                type="checkbox"
                checked={me.consent.enabled}
                disabled={busy}
                onChange={e => {
                  const enabled = e.target.checked;

                  void run(async () => {
                    await apiSend(acknowledgementSchema, '/consent', {
                      method: 'PUT',
                      body: { enabled, version: 'patterns-v1' },
                    });
                    setMe({ ...me, consent: { ...me.consent, enabled } });
                    setNotice(
                      enabled
                        ? '지금부터 확인하는 분류가 개선에 기여해요.'
                        : '참여를 철회하고 기존 기여 데이터를 삭제했어요.',
                    );
                  });
                }}
              />
            </label>
            <small>다른 사업 활용이나 외부 판매는 이 동의에 포함되지 않습니다.</small>
          </section>
        </>
      ),
    };
  };

  const renderPage = (): PageView => {
    switch (page) {
      case 'dashboard':
        return renderDashboard();
      case 'transactions':
      case 'review':
        return renderTransactionList(page);
      case 'share':
        return {
          main: (
            <>
              {renderPageHeading()}
              <Sharing
                key={group}
                group={group}
                me={me}
                busy={busy}
                onChange={loadMe}
                onError={ledgerAction.fail}
                run={run}
                setNotice={setNotice}
              />
            </>
          ),
        };
      case 'chat':
        return {
          main: (
            <>
              {renderPageHeading()}
              <Chat
                key={group}
                group={group}
                canAdd={doc.widgets.length < 24}
                onWidget={w => {
                  if (doc.widgets.length >= 24) {
                    ledgerAction.fail('다이어리에는 요소를 24개까지 담을 수 있어요.');
                    return;
                  }

                  const widget = { ...widgetSchema.parse(w), id: crypto.randomUUID() };
                  update({ ...doc, widgets: [...doc.widgets, widget] });
                  setPage('dashboard');
                  setEditing(true);
                  setSelected(widget.id);
                  setNotice(
                    '질문의 조회 조건을 다이어리에 담았어요. 확인하고 변경 저장을 눌러 주세요.',
                  );
                }}
              />
            </>
          ),
        };
      case 'settings':
        return renderSettings();
      default: {
        const unhandled: never = page;
        return unhandled;
      }
    }
  };

  const pageView = renderPage();

  return (
    <div className={`app theme-${doc.theme} page-${page}`}>
      <aside className="sidebar" aria-label="가계부 메뉴">
        <a
          className="brand"
          href="#"
          onClick={e => {
            e.preventDefault();
            setPage('dashboard');
          }}
        >
          speely
          <BrandMark />
        </a>
        <div className="workspace-label">OUR LITTLE SPACE</div>
        <label className="group-select">
          <Users size={16} />
          <select
            aria-label="가계부 선택"
            disabled={busy}
            value={group}
            onChange={e => {
              if (!dirty || confirm('저장하지 않은 디자인 변경을 버리고 이동할까요?'))
                setGroup(e.target.value);
            }}
          >
            {me.groups.map(g => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
        <nav>
          {navPages.map(key => {
            const NavIcon = navIcons[key];

            return (
              <button
                key={key}
                onClick={() => setPage(key)}
                className={page === key ? 'active' : ''}
                aria-current={page === key ? 'page' : undefined}
              >
                <NavIcon size={19} />
                <span>{pageHeadings[key].title}</span>
                {key === 'review' && pending.length > 0 && <b>{pending.length}</b>}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <p>
            소비는 가볍게,
            <br />
            일상은 다정하게.
          </p>
          <button onClick={() => setPage('settings')}>
            <Settings size={17} />
            설정
          </button>
          <button disabled={busy} onClick={() => void run(logout)}>
            <LogOut size={17} />
            로그아웃
          </button>
          <div className="user">
            <span>{me.user.name.slice(0, 1)}</span>
            <div>
              {me.user.name}
              <small>나만의 기록 공간</small>
            </div>
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <span>
            {new Intl.DateTimeFormat('ko-KR', {
              month: 'long',
              day: 'numeric',
              weekday: 'long',
            }).format(new Date())}
          </span>
          <div className="mobile-actions">
            <select
              aria-label="모바일 가계부 선택"
              disabled={busy}
              value={group}
              onChange={e => {
                if (!dirty || confirm('저장하지 않은 변경을 버릴까요?')) setGroup(e.target.value);
              }}
            >
              {me.groups.map(g => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button aria-label="설정 열기" onClick={() => setPage('settings')}>
              <Settings size={17} />
            </button>
          </div>
          <span className="pill desktop-status">
            <span className="green-dot" />
            우리만의 가계부
          </span>
        </header>
        {error && (
          <div className="banner error" role="alert">
            {error}
            <button aria-label="오류 닫기" onClick={ledgerAction.clear}>
              <X size={16} />
            </button>
          </div>
        )}
        {loadFailure && (
          <div className="banner error" role="alert">
            {loadFailure}
            <button aria-label="오류 닫기" onClick={() => setLoadFailure('')}>
              <X size={16} />
            </button>
          </div>
        )}
        {refreshFailed && (
          <div className="banner error" role="alert">
            최신 소비 내역을 읽지 못했어요. 표시된 합계가 이전 값일 수 있습니다.
            <button
              disabled={busy}
              onClick={() => void reloadLedger(!saved && !dirty ? 'replace' : 'keep')}
            >
              소비 내역 다시 불러오기
            </button>
          </div>
        )}
        {notice && (
          <div className="banner success" role="status">
            {notice}
            <button aria-label="알림 닫기" onClick={() => setNotice('')}>
              <X size={16} />
            </button>
          </div>
        )}
        {captureSession.message && (
          <p role="status" className="muted">
            {captureSession.message}
          </p>
        )}
        {captureMessage && (
          <p role="status" className="muted">
            {captureMessage}
          </p>
        )}
        {pageView.main}
      </main>
      {pageView.aside}
      {(importOpen || importRetained || offlineResend) && (
        <ImportDialog
          key={`${me.user.id}:${group}:${importCapture?.id ?? 'manual-paste'}`}
          open={importOpen || offlineResend}
          resendQueued={offlineResend}
          groupCategories={groupCategories}
          members={members}
          rows={rows}
          userId={me.user.id}
          categoryConsent={
            me.categoriesAgreed
              ? { status: 'agreed' }
              : {
                  status: 'asking',
                  onAgree: async () => {
                    await agreeToCategories();
                    setMe(current => current && { ...current, categoriesAgreed: true });
                  },
                }
          }
          initialCapture={importCapture}
          group={group}
          onClose={() => {
            setImportOpen(false);
            setOfflineResend(false);
          }}
          onDone={result => {
            setOfflineResend(false);
            if (result.captureId && isAndroid)
              void capture
                .acknowledge({ ownerId: me.user.id, id: result.captureId })
                .catch((failure: unknown) => ledgerAction.fail(failureMessage(failure)));

            setImportCapture(undefined);
            setImportRetained(false);
            setImportOpen(false);
            void refresh().catch(() => {});
            setNotice(
              result.duplicates
                ? `새 소비 ${result.inserted}건을 등록하고 중복 ${result.duplicates}건은 기존 기록에 연결했어요.`
                : '소비를 가져왔어요. 분류 확인함에서 확인하세요.',
            );
          }}
        />
      )}
    </div>
  );
}

export default App;
