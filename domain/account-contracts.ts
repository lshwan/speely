import { z } from 'zod';
import { memberSchema } from './contracts';

/** Sign-up, sign-in and a password change each start a new session with its own CSRF token. */
export const sessionCsrfSchema = z.object({ csrf: z.string() });

export const deletionResultSchema = z.object({ completed: z.boolean() });

const countSchema = z.number().int().nonnegative();

const deletionCountsSchema = z.object({
  ownedTransactions: countSchema,
  ownedSharedTransactions: countSchema,
  ownedGroupsWithOtherMembers: countSchema,
  ownedGroupsWithoutOtherMembers: countSchema,
  otherAuthorsLinkedRefunds: countSchema,
  otherAuthorsPeopleReferences: countSchema,
  personalDashboards: countSchema,
  patternContributions: countSchema,
});

export type AccountDeletionCounts = z.infer<typeof deletionCountsSchema>;

/** What deleting the account would remove, and who may take over each ledger it owns. */
export const deletionImpactSchema = deletionCountsSchema.extend({
  groups: z.array(
    z.object({ id: z.string(), name: z.string(), successors: z.array(memberSchema) }),
  ),
});

export type AccountDeletionImpact = z.infer<typeof deletionImpactSchema>;

export const emailVerificationStatusSchema = z.object({
  available: z.boolean(),
  verified: z.boolean(),
});

export const recoveryRequestReplySchema = z.object({ message: z.string() });
