import { z } from 'zod';
import { transactionInputSchema } from '../../domain/contracts';
import { duplicateResolutionsSchema } from '../../domain/duplicates';
import { createSealedQueue, type QueuedRecord } from './sealed-queue';

const queuedImportSchema = z
  .object({
    transactions: z.array(transactionInputSchema).min(1).max(100),
    resolutions: duplicateResolutionsSchema,
    captureId: z.uuid().nullable(),
  })
  .strict();

export type PendingImport = QueuedRecord<z.infer<typeof queuedImportSchema>>;

export const {
  list: listPendingImports,
  save: savePendingImport,
  remove: removePendingImport,
} = createSealedQueue({
  databaseName: 'speely-import-outbox',
  payloadSchema: queuedImportSchema,
  additionalData: record => [record.id, record.ownerId, record.groupId, record.revision],
});
