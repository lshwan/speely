import { z } from 'zod';
import {
  createSealedRecordStore,
  sealedRecordMetadataSchema,
  type SealedRecordMetadata,
} from './sealed-records';

export const draftLifetime = 7 * 86400_000;

export type EncryptedDraftState<Payload> = { revision: number; payload: Payload | null };

const draftMetadataSchema = sealedRecordMetadataSchema.extend({ savedAt: z.number() });

const repairableRevisionSchema = z
  .number()
  .int()
  .min(1)
  .max(Number.MAX_SAFE_INTEGER - 1);

type EncryptedDraftStoreDefinition<Payload> = {
  payloadSchema: z.ZodType<Payload>;
  databaseName: string;
  domain: string;
};

export function createEncryptedDraftStore<Payload>({
  payloadSchema,
  databaseName,
  domain,
}: EncryptedDraftStoreDefinition<Payload>) {
  type DraftState = EncryptedDraftState<Payload>;

  const store = createSealedRecordStore({
    databaseName,
    recordStoreName: 'drafts',
    metadataSchema: draftMetadataSchema,
    payloadSchema: payloadSchema.nullable(),
    additionalData: metadata => [
      domain,
      metadata.id,
      metadata.ownerId,
      metadata.groupId,
      metadata.revision,
      metadata.savedAt,
    ],
    blockedMessage: '다른 창의 초안을 닫고 다시 시도하세요.',
    abortedMessage: '초안 저장이 취소됐어요.',
  });

  function draftId(ownerId: string, groupId: string) {
    z.uuid().parse(ownerId);
    z.uuid().parse(groupId);
    return `${ownerId}:${groupId}`;
  }

  function assertDraftOwner(metadata: SealedRecordMetadata, ownerId: string, groupId: string) {
    if (metadata.ownerId !== ownerId || metadata.groupId !== groupId)
      throw new Error('초안의 계정 정보를 확인할 수 없어요.');
  }

  async function saveManualDraft(
    ownerId: string,
    groupId: string,
    revision: number,
    payload: Payload | null,
  ): Promise<DraftState> {
    const id = draftId(ownerId, groupId);
    z.number().int().min(0).parse(revision);

    // Encrypted null is a tombstone: old writers cannot resurrect a deleted draft.
    const written = await store.write({
      current: { id, ownerId, groupId, revision, savedAt: Date.now() },
      payload,
      staleMessage: '다른 창에서 초안을 바꿨어요. 창을 닫고 새로고침한 뒤 다시 확인하세요.',
    });
    return { revision: written.metadata.revision, payload: written.payload };
  }

  async function loadManualDraft(ownerId: string, groupId: string): Promise<DraftState> {
    const draft = await store.read(ownerId, draftId(ownerId, groupId));
    if (!draft) return { revision: 0, payload: null };

    assertDraftOwner(draft.metadata, ownerId, groupId);
    if (draft.type === 'unreadable') throw draft.error;

    const { revision, savedAt } = draft.metadata;
    if (draft.payload === null || Date.now() - savedAt < draftLifetime)
      return { revision, payload: draft.payload };
    return saveManualDraft(ownerId, groupId, revision, null);
  }

  // A readable draft is never discarded by the repair path, including one saved by another tab.
  async function discardUnreadableManualDraft(
    ownerId: string,
    groupId: string,
  ): Promise<DraftState> {
    const draft = await store.read(ownerId, draftId(ownerId, groupId));
    if (!draft) throw new Error('초안 상태가 바뀌었어요. 초안 다시 확인을 눌러 주세요.');

    assertDraftOwner(draft.metadata, ownerId, groupId);
    const revision = repairableRevisionSchema.parse(draft.metadata.revision);
    if (draft.type === 'readable')
      throw new Error(
        '지금은 초안을 읽을 수 있어요. 삭제하지 않았어요. 초안 다시 확인을 눌러 주세요.',
      );

    return saveManualDraft(ownerId, groupId, revision, null);
  }

  return {
    save: saveManualDraft,
    load: loadManualDraft,
    discardUnreadable: discardUnreadableManualDraft,
  };
}
