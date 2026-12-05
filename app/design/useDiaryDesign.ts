import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { z } from 'zod';
import { apiGet, apiSend, ApiClientError } from '../api';
import {
  savedDashboardSchema,
  type Dashboard,
  type GroupCategory,
  type Member,
  type SavedDashboard,
  type Widget,
} from '../../domain/contracts';
import { template } from '../../domain/templates';
import type { DesignDraft } from '../offline/design-drafts';
import {
  finishDesignSave,
  loadDesignSaves,
  prepareDesignSave,
  sameDesignRequest,
} from '../offline/design-save-queue';
import {
  acceptLatestDesign,
  dropDesignSend,
  rejectDesignSend,
  sendDesign,
  settledDesignSave,
  showLatestDesign,
  unconfirmedRequest,
  type DesignSaveState,
} from './design-save-state';
import { useDesignGenerator } from './useDesignGenerator';

type DiaryDesignOptions = {
  ownerId: string | undefined;
  groupId: string;
  /** The account and ledger on screen now; a result that finds it changed is dropped. */
  scope: RefObject<string>;
  setNotice: (message: string) => void;
  clearFailure: () => void;
  /** A write the server answered makes any refresh started before it stale. */
  supersedeRefreshes: () => void;
};

const signedOutMessage = '로그인 정보를 확인하지 못했어요. 다시 로그인한 뒤 시도하세요.';

/** How a ledger refresh treats the server's saved design. */
type ServerDesignAdoption = 'replace' | 'unless-edited';

export type DesignConflict = { id: string; latest: SavedDashboard | null };

type DiaryDesign = {
  doc: Dashboard;
  dirty: boolean;
  saved: SavedDashboard | null;
  editing: boolean;
  selected: string | null;
  /** A generated design that arrived after the user had edited by hand, awaiting their choice. */
  pendingDesign: Dashboard | null;
  conflict: DesignConflict | null;
  hasUnconfirmedSave: boolean;
  /** Changes whenever the device's queue of unconfirmed saves may have changed. */
  queueVersion: number;
  /** The save the diary on screen would make. */
  current: DesignDraft;
  setEditing: (editing: boolean) => void;
  setSelected: (widgetId: string | null) => void;
  update: (next: Dashboard) => void;
  updateWidget: (id: string, patch: Partial<Widget>) => void;
  save: () => Promise<void>;
  /** Saves the edits over the server design the conflict showed. */
  saveOver: (base: SavedDashboard) => Promise<void>;
  saveRecovered: () => Promise<void>;
  readConflict: (id: string) => Promise<void>;
  acceptLatest: () => Promise<void>;
  recover: (request: DesignDraft) => void;
  restore: (draft: DesignDraft) => void;
  generate: (
    prompt: string,
    context: { members: Member[]; groupCategories: GroupCategory[] },
  ) => Promise<void>;
  keepEdits: () => void;
  applyGenerated: () => void;
  documentNow: () => Dashboard;
  adoptSaved: (
    dashboards: SavedDashboard[],
    adoption: { mode: ServerDesignAdoption; startedDocument: Dashboard },
  ) => void;
  /** Starts over for another account or ledger. */
  reset: () => void;
};

/** The diary design on screen, its edits, and saving it against other devices' saves. */
export function useDiaryDesign({
  ownerId,
  groupId,
  scope,
  setNotice,
  clearFailure,
  supersedeRefreshes,
}: DiaryDesignOptions): DiaryDesign {
  const [saved, setSaved] = useState<SavedDashboard | null>(null);
  const [doc, setDoc] = useState<Dashboard>(() => template('paper'));
  const [dirty, setDirty] = useState(false);
  const [pendingDesign, setPendingDesign] = useState<Dashboard | null>(null);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [queueVersion, setQueueVersion] = useState(0);
  const [saveState, setSaveState] = useState<DesignSaveState>(settledDesignSave);
  const generateDesign = useDesignGenerator(`${ownerId ?? ''}:${groupId}`);

  const [unsavedDesignId, setUnsavedDesignId] = useState(() => crypto.randomUUID());

  // Async saves and refreshes read these between renders.
  const saveStateNow = useRef(saveState);
  const latestDoc = useRef(doc);
  const designInUse = useRef(false);

  const conflict: DesignConflict | null =
    saveState.type === 'conflict' ? { id: saveState.rejected.id, latest: saveState.latest } : null;
  const inUse = dirty || editing || saveState.type === 'conflict' || !!pendingDesign;

  useLayoutEffect(() => {
    designInUse.current = inUse;
  }, [inUse]);

  // Every caller runs behind the signed-in shell, so a missing owner is a bug to surface, not skip.
  function signedInOwner(): string {
    if (!ownerId) throw new Error(signedOutMessage);
    return ownerId;
  }

  function moveSave(change: (state: DesignSaveState) => DesignSaveState) {
    saveStateNow.current = change(saveStateNow.current);
    setSaveState(saveStateNow.current);
  }

  function bumpQueueVersion() {
    setQueueVersion(version => version + 1);
  }

  function showDocument(next: Dashboard) {
    latestDoc.current = next;
    setDoc(next);
  }

  function update(next: Dashboard) {
    showDocument(next);
    setDirty(true);
  }

  function updateWidget(id: string, patch: Partial<Widget>) {
    update({
      ...doc,
      widgets: doc.widgets.map(widget => (widget.id === id ? { ...widget, ...patch } : widget)),
    });
  }

  async function readConflict(id: string) {
    const startedScope = scope.current;
    const dashboards = await apiGet(z.array(savedDashboardSchema), `/groups/${groupId}/dashboards`);
    if (scope.current !== startedScope) return;
    const latest = dashboards.find(item => item.id === id);
    if (!latest) throw new Error('충돌한 디자인을 찾지 못했어요. 현재 편집은 유지됩니다.');
    moveSave(state => showLatestDesign(state, latest));
  }

  async function acceptLatest() {
    const state = saveStateNow.current;
    if (state.type !== 'conflict' || !state.latest) return;
    const owner = signedInOwner();

    const startedScope = scope.current;
    const { latest, rejected } = state;
    const queued = (await loadDesignSaves(owner, groupId)).find(row =>
      sameDesignRequest(row.payload, rejected),
    );
    if (scope.current !== startedScope) return;

    if (queued) {
      const now = saveStateNow.current;
      if (now.type !== 'conflict' || !sameDesignRequest(queued.payload, now.rejected))
        throw new Error('다른 창에서 저장 요청을 바꿨어요. 저장 요청을 다시 확인하세요.');

      await finishDesignSave(owner, groupId, queued);
    }

    if (scope.current !== startedScope) return;

    moveSave(acceptLatestDesign);
    bumpQueueVersion();
    showDocument(latest.document);
    setSaved(latest);
    setDirty(false);
    setSelected(null);
    clearFailure();
    setNotice('서버의 최신 디자인을 불러왔어요.');
  }

  async function send({ base, recovering }: { base?: SavedDashboard; recovering: boolean }) {
    const before = saveStateNow.current;
    if (before.type === 'conflict' && !base && !recovering)
      throw new Error('다른 기기의 디자인과 현재 편집 중 사용할 내용을 선택하세요.');
    const owner = signedInOwner();
    const startedScope = scope.current;

    const request = unconfirmedRequest(before) ?? {
      id: base?.id ?? saved?.id ?? unsavedDesignId,
      revision: base?.revision ?? saved?.revision ?? 0,
      document: doc,
    };

    const queued = await prepareDesignSave(
      owner,
      groupId,
      request,
      base && before.type === 'conflict' ? before.rejected : undefined,
    );
    if (scope.current !== startedScope) return;

    moveSave(state => sendDesign(state, request));
    bumpQueueVersion();

    let result: SavedDashboard;

    try {
      result = await apiSend(savedDashboardSchema, `/groups/${groupId}/dashboards/${request.id}`, {
        method: 'PUT',
        body: { revision: request.revision, document: request.document },
      });
    } catch (error) {
      // Auth/rate-limit errors do not settle an earlier uncertain write.
      if (
        error instanceof ApiClientError &&
        [400, 422].includes(error.status) &&
        scope.current === startedScope &&
        unconfirmedRequest(saveStateNow.current) === request
      ) {
        await finishDesignSave(owner, groupId, queued);
        bumpQueueVersion();
        moveSave(state => dropDesignSend(state, request));
      }

      if (
        error instanceof ApiClientError &&
        error.status === 409 &&
        scope.current === startedScope
      ) {
        moveSave(() => rejectDesignSend(request));

        try {
          await readConflict(request.id);
        } catch {
          /* Keep a visible retry without losing local edits. */
        }
      }

      throw error;
    }

    if (scope.current !== startedScope) return;

    supersedeRefreshes();
    moveSave(() => settledDesignSave);
    setSaved(result);

    const changed = latestDoc.current !== request.document;

    setDirty(changed);
    setNotice(
      changed
        ? '이전 저장을 확인했어요. 새로 편집한 내용은 한 번 더 저장하세요.'
        : '다이어리를 저장했어요.',
    );

    try {
      await finishDesignSave(owner, groupId, queued);
    } catch {
      throw new Error(
        '서버 저장은 확인했지만 기기의 저장 요청 정리에 실패했어요. 저장 요청을 다시 확인해 주세요.',
      );
    } finally {
      if (scope.current === startedScope) bumpQueueVersion();
    }
  }

  function recover(request: DesignDraft) {
    moveSave(() => ({ type: 'unconfirmed', request }));
    showDocument(request.document);
    setDirty(true);
    setEditing(true);
    setSelected(null);
  }

  function restore(draft: DesignDraft) {
    moveSave(() => settledDesignSave);
    setSaved(draft);
    setPendingDesign(null);
    update(draft.document);
    setSelected(null);
    setEditing(true);
  }

  async function generate(
    prompt: string,
    { members, groupCategories }: { members: Member[]; groupCategories: GroupCategory[] },
  ) {
    const owner = signedInOwner();
    const startedScope = scope.current;
    const base = latestDoc.current;
    const generated = await generateDesign({
      group: groupId,
      userId: owner,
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
      setNotice('생성 중 직접 편집한 내용이 있어요. 미리보기를 보고 적용 여부를 선택하세요.');
    } else {
      update(generated);
      setNotice('디자인을 만들었어요. 확인하고 저장하세요.');
    }
  }

  function keepEdits() {
    setPendingDesign(null);
    setNotice('직접 편집한 디자인을 유지했어요.');
  }

  function applyGenerated() {
    if (!pendingDesign) return;
    update(pendingDesign);
    setPendingDesign(null);
    setSelected(null);
    setNotice('생성 결과를 적용했어요. 확인하고 저장하세요.');
  }

  function adoptSaved(
    dashboards: SavedDashboard[],
    { mode, startedDocument }: { mode: ServerDesignAdoption; startedDocument: Dashboard },
  ) {
    // Unsaved or in-flight design edits win over another device's saved design until they are settled.
    const untouched =
      !designInUse.current &&
      !unconfirmedRequest(saveStateNow.current) &&
      latestDoc.current === startedDocument;
    if (mode !== 'replace' && !untouched) return;

    setSaved(dashboards[0] ?? null);
    showDocument(dashboards[0]?.document ?? template('paper'));
    setDirty(false);
  }

  function reset() {
    setUnsavedDesignId(crypto.randomUUID());
    moveSave(() => settledDesignSave);
    setPendingDesign(null);
    setSaved(null);
    showDocument(template('paper'));
    setDirty(false);
    setSelected(null);
    setEditing(false);
  }

  return {
    doc,
    dirty,
    saved,
    editing,
    selected,
    pendingDesign,
    conflict,
    hasUnconfirmedSave: unconfirmedRequest(saveState) !== null,
    queueVersion,
    current: {
      id: saved?.id ?? unsavedDesignId,
      revision: saved?.revision ?? 0,
      document: doc,
    },
    setEditing,
    setSelected,
    update,
    updateWidget,
    save: () => send({ recovering: false }),
    saveOver: base => send({ base, recovering: false }),
    saveRecovered: () => send({ recovering: true }),
    readConflict,
    acceptLatest,
    recover,
    restore,
    generate,
    keepEdits,
    applyGenerated,
    documentNow: () => latestDoc.current,
    adoptSaved,
    reset,
  };
}
