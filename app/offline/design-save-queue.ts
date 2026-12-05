import { designDraftSchema, type DesignDraft } from './design-drafts';
import { sameDesignContent } from '../../domain/design-equality';
import { createSealedQueue, type QueuedRecord } from './sealed-queue';

export type DesignSaveState = QueuedRecord<DesignDraft>;

const designSaveQueue = createSealedQueue({
  databaseName: 'speely-design-save-requests',
  payloadSchema: designDraftSchema,
  additionalData: record => [
    'speely-design-save-v1',
    record.id,
    record.ownerId,
    record.groupId,
    record.revision,
  ],
});

export const { list: loadDesignSaves, save: savePendingDesign } = designSaveQueue;

export function sameDesignRequest(a: DesignDraft, b: DesignDraft) {
  return a.id === b.id && a.revision === b.revision && sameDesignContent(a.document, b.document);
}

export async function prepareDesignSave(
  ownerId: string,
  groupId: string,
  request: DesignDraft,
  replace?: DesignDraft,
): Promise<DesignSaveState> {
  const pending = await loadDesignSaves(ownerId, groupId);
  const matching = pending.find(row => sameDesignRequest(row.payload, request));
  if (matching) return matching;
  const old = replace ? pending.find(row => sameDesignRequest(row.payload, replace)) : undefined;
  if (replace && !old)
    throw new Error('다른 창에서 저장 요청을 변경했어요. 저장 요청을 다시 확인하세요.');
  return savePendingDesign(
    old
      ? { ...old, payload: request }
      : {
          id: crypto.randomUUID(),
          ownerId,
          groupId,
          revision: 0,
          createdAt: Date.now(),
          payload: request,
        },
  );
}

export async function finishDesignSave(ownerId: string, groupId: string, state: DesignSaveState) {
  if (state.ownerId !== ownerId || state.groupId !== groupId)
    throw new Error('저장 요청의 계정과 가계부를 확인하세요.');
  await designSaveQueue.remove(state);
}
