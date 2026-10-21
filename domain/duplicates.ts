import { z } from 'zod';
import { transactionInputSchema, type TransactionInput } from './contracts';

const duplicateTargetSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('existing'), id: z.uuid() }).strict(),
  z.object({ type: z.literal('incoming'), id: z.uuid() }).strict(),
]);

const duplicateResolutionSchema = z.discriminatedUnion('action', [
  z.object({ clientId: z.uuid(), action: z.literal('separate') }).strict(),
  z
    .object({ clientId: z.uuid(), action: z.literal('same'), target: duplicateTargetSchema })
    .strict(),
]);

export const duplicateResolutionsSchema = z.array(duplicateResolutionSchema).max(100);

export const duplicateReviewsSchema = z
  .array(
    z
      .object({
        clientId: z.uuid(),
        candidates: z.array(
          z
            .object({
              target: duplicateTargetSchema,
              transaction: transactionInputSchema.pick({
                merchant: true,
                issuer: true,
                amount: true,
                currency: true,
                date: true,
                time: true,
                kind: true,
                source: true,
              }),
            })
            .strict(),
        ),
      })
      .strict(),
  )
  .max(100);

export type DuplicateResolution = z.infer<typeof duplicateResolutionSchema>;

export type DuplicateReview = z.infer<typeof duplicateReviewsSchema>[number];

// These are candidates, never a claim that two purchases are identical. Merchant,
// issuer spelling and timestamps may differ between card exports and notifications.
export function possibleDuplicate(a: TransactionInput, b: TransactionInput) {
  return (
    a.date === b.date && a.amount === b.amount && a.currency === b.currency && a.kind === b.kind
  );
}

const immutableFields = [
  'merchant',
  'issuer',
  'amount',
  'currency',
  'date',
  'time',
  'kind',
  'installments',
  'refundOf',
  'source',
  'sourceKey',
] as const;

export function immutableInput(t: TransactionInput) {
  return JSON.stringify(immutableFields.map(field => t[field]));
}
