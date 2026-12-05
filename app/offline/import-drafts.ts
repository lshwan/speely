import { z } from 'zod';
import { extractedTransactionSchema } from '../../domain/contracts';
import { importTextLimit } from '../../domain/extraction/import-limits';
import {
  createEncryptedDraftStore,
  draftLifetime,
  type EncryptedDraftState,
} from './encrypted-drafts';

const person = z.uuid().nullable();

const importReviewRowSchema = extractedTransactionSchema
  .extend({
    payerId: person.optional(),
    consumerId: person.optional(),
    groupCategoryId: person.optional(),
    refundOf: person,
    sourceExcerpt: z.string().max(importTextLimit),
    sectionIndex: z.number().int().min(1).max(5000),
    sectionCount: z.number().int().min(1).max(5000),
    clientId: z.uuid(),
    sourceKey: z.string().regex(/^[a-f0-9]{64}$/),
    issues: z.array(z.string().max(1000)).max(50),
  })
  .strict();

const importDraftSchema = z
  .object({
    raw: z.string().max(importTextLimit),
    source: z.enum(['paste', 'file']),
    drafts: z.array(importReviewRowSchema).max(100),
    tableReview: z.boolean().optional(),
  })
  .strict();

export type ImportDraft = z.infer<typeof importDraftSchema>;

export type ImportDraftState = EncryptedDraftState<ImportDraft>;

export const importDraftLifetime = draftLifetime;

export const {
  save: saveImportDraft,
  load: loadImportDraft,
  discardUnreadable: discardUnreadableImportDraft,
} = createEncryptedDraftStore({
  payloadSchema: importDraftSchema,
  databaseName: 'speely-import-drafts',
  domain: 'speely-import-draft-v1',
});
