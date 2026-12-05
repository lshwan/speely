import { useEffect, useRef, useState } from 'react';
import type { DuplicateResolution } from '../../domain/duplicates';
import { transactionSaveLimit, type TransactionInput } from '../../domain/contracts';
import {
  listPendingImports,
  removePendingImport,
  savePendingImport,
  type PendingImport,
} from '../offline/import-outbox';

type StagedImport = {
  transactions: TransactionInput[];
  resolutions: DuplicateResolution[];
  captureId: string | null;
};

type ImportOutbox = {
  ready: boolean;
  recovered: PendingImport | null;
  stage: (staged: StagedImport) => Promise<PendingImport>;
  hold: (staged: StagedImport) => Promise<PendingImport>;
  hasQueued: () => boolean;
  removeQueued: () => Promise<void>;
  forget: (pending: PendingImport) => Promise<void>;
  showQueued: () => void;
  hideRecovered: () => void;
  showQueuedIfResumed: () => void;
};

const heldRequestFullMessage = `오프라인 기록은 한 번에 ${transactionSaveLimit}건까지 보관할 수 있어요. 다시 연결되어 보낸 뒤 이어서 기록하세요.`;

const outboxUnreadableMessage =
  '기기의 등록 대기함을 열지 못했어요. 새로고침한 뒤 다시 시도하세요.';

/**
 * The device's encrypted queue of import requests whose server result is not yet known.
 * `onLoadError` must keep one identity across renders (a state setter), or the queue reloads.
 */
export function useImportOutbox(
  userId: string,
  groupId: string,
  onLoadError: (message: string) => void,
): ImportOutbox {
  const queued = useRef<PendingImport | null>(null);
  const resumed = useRef(false);
  const [ready, setReady] = useState(false);
  const [recovered, setRecovered] = useState<PendingImport | null>(null);

  useEffect(() => {
    let active = true;
    void listPendingImports(userId, groupId)
      .then(pendingImports => {
        if (!active) return;

        const [firstPending] = pendingImports;
        if (firstPending) {
          queued.current = firstPending;
          resumed.current = true;
          setRecovered(firstPending);
        }
        setReady(true);
      })
      .catch(() => {
        if (active) onLoadError(outboxUnreadableMessage);
      });

    return () => {
      active = false;
    };
  }, [userId, groupId, onLoadError]);

  async function stage({
    transactions,
    resolutions,
    captureId,
  }: StagedImport): Promise<PendingImport> {
    const previous = queued.current ?? {
      id: crypto.randomUUID(),
      ownerId: userId,
      groupId,
      revision: 0,
      createdAt: Date.now(),
      payload: { transactions, resolutions, captureId },
    };
    const saved = await savePendingImport({
      ...previous,
      payload: { ...previous.payload, transactions, resolutions },
    });
    queued.current = saved;
    return saved;
  }

  /** Adds rows to the request held for a later session check, replacing a held row with the same id; none of it has been sent, so one resend covers all. */
  async function hold({
    transactions,
    resolutions,
    captureId,
  }: StagedImport): Promise<PendingImport> {
    const incomingIds = new Set(transactions.map(row => row.clientId));
    const heldTransactions = (queued.current?.payload.transactions ?? []).filter(
      row => !incomingIds.has(row.clientId),
    );
    const heldResolutions = queued.current?.payload.resolutions ?? [];
    const combinedTransactions = [...heldTransactions, ...transactions];
    if (combinedTransactions.length > transactionSaveLimit) throw new Error(heldRequestFullMessage);

    return stage({
      transactions: combinedTransactions,
      resolutions: [...heldResolutions, ...resolutions],
      captureId,
    });
  }

  async function removeQueued(): Promise<void> {
    const pending = queued.current;
    if (!pending) return;

    await removePendingImport(pending);
    queued.current = null;
  }

  async function forget(pending: PendingImport): Promise<void> {
    await removePendingImport(pending);
    queued.current = null;
    resumed.current = false;
    setRecovered(null);
  }

  return {
    ready,
    recovered,
    stage,
    hold,
    hasQueued: () => queued.current !== null,
    removeQueued,
    forget,
    showQueued: () => setRecovered(queued.current),
    hideRecovered: () => setRecovered(null),
    showQueuedIfResumed: () => {
      if (resumed.current && queued.current) setRecovered(queued.current);
    },
  };
}
