import { z } from 'zod';
import { dashboardSchema } from '../../domain/contracts';
import { createEncryptedDraftStore } from './encrypted-drafts';

export const designDraftSchema = z
  .object({
    id: z.uuid(),
    revision: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER - 1),
    document: dashboardSchema,
  })
  .strict();

export type DesignDraft = z.infer<typeof designDraftSchema>;

export const {
  save: saveDesignDraft,
  load: loadDesignDraft,
  discardUnreadable: discardUnreadableDesignDraft,
} = createEncryptedDraftStore({
  payloadSchema: designDraftSchema,
  databaseName: 'speely-design-drafts',
  domain: 'speely-design-draft-v1',
});
