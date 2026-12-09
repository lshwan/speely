import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { apiGet, apiSend, ApiClientError } from '../api';
import {
  groupCategorySchema,
  memberSchema,
  savedDashboardSchema,
  transactionSchema,
  type GroupCategory,
  type Member,
  type Transaction,
} from '../../domain/contracts';
import { failureMessage } from '../../domain/failure-message';
import { applySavedTransaction, keepUnsavedRows } from '../../domain/unsaved-rows';
import { useDiaryDesign } from '../design/useDiaryDesign';
import { useLiveRefresh } from './useLiveRefresh';

type TransactionSaveMode = 'confirm' | 'people';

export type TransactionConflict = {
  local: Transaction;
  latest: Transaction | null;
  mode: TransactionSaveMode;
};

/** What a ledger refresh does with the saved diary design: keep it, take the server's, or take it only while nothing is being edited. */
export type DesignRefresh = 'keep' | 'replace' | 'unless-edited';

type LedgerOptions = {
  ownerId: string | undefined;
  groupId: string;
  /** A user action is running; a poll waits for it. */
  busy: boolean;
  setNotice: (message: string) => void;
  clearFailure: () => void;
  /** A poll reached this account's ledger; the device may remember it. */
  onLiveRefresh: (ownerId: string, groupId: string) => void;
  /** A poll was refused this ledger; the session may have lost it. */
  onAccessLost: () => void;
};

type Ledger = {
  rows: Transaction[];
  members: Member[];
  groupCategories: GroupCategory[];
  /** The first load of the ledger on screen has not settled yet. */
  loading: boolean;
  /** The ledger on screen has loaded at least once. */
  loaded: boolean;
  /** The last refresh failed, so the totals on screen may be old. */
  refreshFailed: boolean;
  loadFailure: string;
  transactionConflict: TransactionConflict | null;
  diary: ReturnType<typeof useDiaryDesign>;
  /** Re-reads the ledger, keeping the diary design on screen. */
  refresh: () => Promise<void>;
  /** A user's reload; its failure becomes the load failure, which the next successful refresh clears. */
  reload: (design: DesignRefresh) => Promise<void>;
  failLoad: (message: string) => void;
  clearLoadFailure: () => void;
  editRow: (id: string, patch: Partial<Transaction>) => void;
  saveTransaction: (transaction: Transaction, mode: TransactionSaveMode) => Promise<void>;
  /** Only the recorder may; hiding a purchase also hides its linked refunds, so the list is re-read. */
  setTransactionHidden: (transaction: Transaction, hidden: boolean) => Promise<void>;
  readTransactionConflict: (conflict: TransactionConflict) => Promise<void>;
  acceptLatestTransaction: () => void;
  /** Drops the ledger on screen when the account leaves. */
  clear: () => void;
};

const ledgerReloadFailedMessage = '소비 내역을 다시 불러오지 못했어요. 잠시 후 다시 시도하세요.';

/** The ledger on screen: its rows, members, categories and diary, loaded and kept in step with the server. */
export function useLedger({
  ownerId,
  groupId,
  busy,
  setNotice,
  clearFailure,
  onLiveRefresh,
  onAccessLost,
}: LedgerOptions): Ledger {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [groupCategories, setGroupCategories] = useState<GroupCategory[]>([]);
  const [settledLedgerScope, setSettledLedgerScope] = useState<string | null>(null);
  const [loadedLedgerScope, setLoadedLedgerScope] = useState<string | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [loadFailure, setLoadFailure] = useState('');
  const [transactionConflict, setTransactionConflict] = useState<TransactionConflict | null>(null);

  // Async refreshes and saves read these between renders.
  const refreshVersion = useRef(0);
  const userRefreshes = useRef(0);
  const unsavedRowIds = useRef<ReadonlySet<string>>(new Set());
  const scope = useRef('');
  const scopeKey = `${ownerId ?? ''}:${groupId}`;
  const loading = groupId !== '' && settledLedgerScope !== scopeKey;

  useLayoutEffect(() => {
    scope.current = scopeKey;
  });

  const diary = useDiaryDesign({
    ownerId,
    groupId,
    scope,
    setNotice,
    clearFailure,
    supersedeRefreshes: () => {
      ++refreshVersion.current;
    },
  });

  async function refreshAs(design: DesignRefresh, signal?: AbortSignal) {
    if (!groupId || scope.current !== `${ownerId ?? ''}:${groupId}`) return;
    const startedScope = scope.current;
    const version = ++refreshVersion.current;
    const startedDocument = diary.documentNow();
    const isCurrent = () => scope.current === startedScope && refreshVersion.current === version;
    const isLive = design === 'unless-edited';
    if (!isLive) userRefreshes.current++;

    try {
      const [transactions, dashboards, groupMembers, categories] = await Promise.all([
        apiGet(z.array(transactionSchema), `/groups/${groupId}/transactions`, signal),
        design === 'keep'
          ? Promise.resolve(null)
          : apiGet(z.array(savedDashboardSchema), `/groups/${groupId}/dashboards`, signal),
        apiGet(z.array(memberSchema), `/groups/${groupId}/members`, signal),
        apiGet(z.array(groupCategorySchema), `/groups/${groupId}/categories`, signal),
      ]);
      if (!isCurrent()) return;
      setRefreshFailed(false);
      setLoadFailure('');
      setLoadedLedgerScope(startedScope);
      setRows(current => keepUnsavedRows(transactions, current, unsavedRowIds.current));
      setMembers(groupMembers);
      setGroupCategories(categories);

      if (dashboards && design !== 'keep')
        diary.adoptSaved(dashboards, { mode: design, startedDocument });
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
      await refreshAs('unless-edited', signal);
      if (ownerId && scope.current === `${ownerId}:${groupId}`) onLiveRefresh(ownerId, groupId);
    } catch (error) {
      // The refusal handler already re-checks the session; ending it here too would race that check.
      if (error instanceof ApiClientError && error.status === 401) return;

      if (error instanceof ApiClientError && [403, 404].includes(error.status)) onAccessLost();
      throw error;
    }
  }

  useLiveRefresh(ownerId && groupId && !loading ? scopeKey : undefined, refreshLive);

  const loadLedger = useEffectEvent(() => {
    setTransactionConflict(null);
    setLoadedLedgerScope(null);
    setRefreshFailed(false);
    diary.reset();
    unsavedRowIds.current = new Set();
    setRows([]);
    setMembers([]);
    setGroupCategories([]);
    const startedScope = scope.current;
    let isCurrentLoad = true;

    if (groupId)
      void refreshAs('replace')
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
  });

  useEffect(() => loadLedger(), [groupId, ownerId]);

  async function reload(design: DesignRefresh) {
    try {
      await refreshAs(design);
    } catch (failure) {
      setLoadFailure(failureMessage(failure, ledgerReloadFailedMessage));
    }
  }

  function editRow(id: string, patch: Partial<Transaction>) {
    unsavedRowIds.current = new Set([...unsavedRowIds.current, id]);
    setRows(current => current.map(row => (row.id === id ? { ...row, ...patch } : row)));
  }

  function applyTransaction(value: Transaction) {
    unsavedRowIds.current = new Set([...unsavedRowIds.current].filter(id => id !== value.id));
    setRows(current => applySavedTransaction(current, value));
  }

  async function readTransactionConflict(conflict: TransactionConflict) {
    const startedScope = scope.current;
    const latest = (
      await apiGet(z.array(transactionSchema), `/groups/${groupId}/transactions`)
    ).find(row => row.id === conflict.local.id);
    if (scope.current !== startedScope) return;
    if (!latest) throw new Error('충돌한 내역을 찾지 못했어요. 입력한 내용은 유지됩니다.');
    setTransactionConflict({ ...conflict, latest });
  }

  async function saveTransaction(transaction: Transaction, mode: TransactionSaveMode) {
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
        `/groups/${groupId}/transactions/${transaction.id}${mode === 'people' ? '/people' : ''}`,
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

  async function setTransactionHidden(transaction: Transaction, hidden: boolean) {
    const startedScope = scope.current;
    ++refreshVersion.current;
    const result = await apiSend(
      transactionSchema,
      `/groups/${groupId}/transactions/${transaction.id}/hidden`,
      { method: 'PUT', body: { hidden } },
    );
    if (scope.current !== startedScope) return;

    ++refreshVersion.current;
    setRows(current =>
      current.map(row => (row.id === result.id ? { ...row, hidden: result.hidden } : row)),
    );
    setNotice(hidden ? '나만 보도록 숨겼어요.' : '다시 모두에게 보여요.');
    await refreshAs('keep').catch(() => {
      /* The change is saved; a failed re-read already marks the list as stale. */
    });
  }

  function acceptLatestTransaction() {
    if (!transactionConflict?.latest) return;
    applyTransaction(transactionConflict.latest);
    setTransactionConflict(null);
  }

  function clear() {
    scope.current = '';
    setRows([]);
    setMembers([]);
  }

  return {
    rows,
    members,
    groupCategories,
    loading,
    loaded: loadedLedgerScope === scopeKey,
    refreshFailed,
    loadFailure,
    transactionConflict,
    diary,
    refresh: () => refreshAs('keep'),
    reload,
    failLoad: setLoadFailure,
    clearLoadFailure: () => setLoadFailure(''),
    editRow,
    saveTransaction,
    setTransactionHidden,
    readTransactionConflict,
    acceptLatestTransaction,
    clear,
  };
}
