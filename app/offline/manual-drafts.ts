import { z } from 'zod';
import { categorySchema } from '../../domain/contracts';
import {
  createEncryptedDraftStore,
  draftLifetime,
  type EncryptedDraftState,
} from './encrypted-drafts';

const manualDraftSchema = z
  .object({
    clientId: z.uuid(),
    merchant: z.string().max(120),
    issuer: z.string().max(40),
    amount: z.string().max(32),
    date: z.string().max(10),
    time: z.string().max(5),
    installments: z.string().max(2),
    kind: z.enum(['purchase', 'refund']),
    category: categorySchema,
    groupCategoryId: z.uuid().nullable(),
    refundOf: z.uuid().nullable(),
    /** Whether the person picked refundOf; drafts kept before the form suggested a link lack it. */
    refundLink: z.enum(['suggested', 'chosen']).optional(),
    payerId: z.uuid().nullable(),
    consumerId: z.uuid().nullable(),
  })
  .strict();

export type ManualDraft = z.infer<typeof manualDraftSchema>;

export const manualDraftLifetime = draftLifetime;

export type DraftState = EncryptedDraftState<ManualDraft>;

export const {
  save: saveManualDraft,
  load: loadManualDraft,
  discardUnreadable: discardUnreadableManualDraft,
} = createEncryptedDraftStore({
  payloadSchema: manualDraftSchema,
  databaseName: 'speely-manual-drafts',
  domain: 'speely-manual-draft-v1',
});
