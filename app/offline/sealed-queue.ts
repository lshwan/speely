import { z } from 'zod';
import { createSealedRecordStore, sealedRecordMetadataSchema } from './sealed-records';

const queuedMetadataSchema = sealedRecordMetadataSchema.extend({ createdAt: z.number() });

type QueuedMetadata = z.infer<typeof queuedMetadataSchema>;

export type QueuedRecord<Payload> = QueuedMetadata & { payload: Payload };

type SealedQueueDefinition<Payload> = {
  databaseName: string;
  payloadSchema: z.ZodType<Payload>;
  additionalData: (metadata: QueuedMetadata) => readonly unknown[];
};

type SealedQueue<Payload> = {
  list: (ownerId: string, groupId: string) => Promise<QueuedRecord<Payload>[]>;
  save: (record: QueuedRecord<Payload>) => Promise<QueuedRecord<Payload>>;
  remove: (record: QueuedRecord<Payload>) => Promise<void>;
};

/** Requests waiting to reach the server, sealed per owner and listed oldest first. */
export function createSealedQueue<Payload>(
  definition: SealedQueueDefinition<Payload>,
): SealedQueue<Payload> {
  const store = createSealedRecordStore({
    databaseName: definition.databaseName,
    recordStoreName: 'requests',
    metadataSchema: queuedMetadataSchema,
    payloadSchema: definition.payloadSchema,
    additionalData: definition.additionalData,
    blockedMessage: '다른 창의 대기함을 닫고 다시 시도하세요.',
    abortedMessage: '대기함 저장이 취소됐어요.',
  });

  async function list(ownerId: string, groupId: string): Promise<QueuedRecord<Payload>[]> {
    const opened = await store.listGroup(ownerId, groupId);
    return opened
      .map(({ metadata, payload }) => ({ ...metadata, payload }))
      .sort((first, second) => first.createdAt - second.createdAt);
  }

  async function save(record: QueuedRecord<Payload>): Promise<QueuedRecord<Payload>> {
    const { payload, ...current } = record;
    const written = await store.write({
      current,
      payload,
      staleMessage: '다른 창에서 대기 내역을 변경했어요. 닫았다가 다시 확인하세요.',
    });
    return { ...written.metadata, payload: written.payload };
  }

  function remove(record: QueuedRecord<Payload>): Promise<void> {
    return store.remove({
      current: record,
      staleMessage: '다른 창에서 대기 내역을 변경했어요. 다시 확인하세요.',
    });
  }

  return { list, save, remove };
}
