import { z } from 'zod';

/** Session-derived; not a route param, so it carries no UUID check of its own. */
export const accountIdSchema = z.string().min(1).brand<'AccountId'>();

export const ledgerIdSchema = z.uuid().brand<'LedgerId'>();

export const transactionIdSchema = z.uuid().brand<'TransactionId'>();

export const ruleIdSchema = z.uuid().brand<'RuleId'>();

export type AccountId = z.output<typeof accountIdSchema>;

export type LedgerId = z.output<typeof ledgerIdSchema>;

export type TransactionId = z.output<typeof transactionIdSchema>;

export type RuleId = z.output<typeof ruleIdSchema>;

/** Sessions carry the account id as a plain string (Fastify's request decoration cannot be branded). */
export function requestAccountId(request: { userId: string }): AccountId {
  return accountIdSchema.parse(request.userId);
}
