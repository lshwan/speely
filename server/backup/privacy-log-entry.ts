import { z } from 'zod';

const userIdSchema = z.string().min(1).max(64);

// Account and group ids with a time only: never emails, names or ledger rows.
export const privacyLogEntrySchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('accountDeletion'),
      id: z.uuid(),
      userId: userIdSchema,
      at: z.iso.datetime(),
      successors: z.record(userIdSchema, userIdSchema),
    })
    .strict(),
  z
    .object({
      type: z.literal('consentWithdrawal'),
      id: z.uuid(),
      userId: userIdSchema,
      at: z.iso.datetime(),
    })
    .strict(),
]);

export type PrivacyLogEntry = z.infer<typeof privacyLogEntrySchema>;
