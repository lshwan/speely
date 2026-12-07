import { z } from 'zod';
import { categorySchema } from './contracts';

export const categoryBatchSize = 10;

/** `batchId` is minted by the client for this one request and links its suggestions to the final categories in the anonymous categorization log only. */
export const categoryRequestSchema = z
  .object({
    merchants: z.array(z.string().trim().min(1).max(120)).min(1).max(categoryBatchSize),
    batchId: z.uuid().optional(),
  })
  .strict();

/** The category the user kept for each suggested merchant, by its position in the request. */
export const categoryFeedbackSchema = z
  .object({
    batchId: z.uuid(),
    choices: z
      .array(
        z
          .object({
            position: z
              .number()
              .int()
              .min(0)
              .max(categoryBatchSize - 1),
            suggested: categorySchema,
            final: categorySchema,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

export type CategoryFeedback = z.infer<typeof categoryFeedbackSchema>;

const categoryResultSchema = z
  .object({ category: categorySchema, confidence: z.number().min(0).max(1) })
  .strict();

export const categoryResponseSchema = z
  .object({ model: z.string().min(1), categories: z.array(categoryResultSchema).min(1).max(10) })
  .strict();

/** The version of the categorization agreement an account gives at sign-up, or once in the app. */
export const categoryConsentVersion = 'categories-v1';

export const categoryConsentSchema = z
  .object({ version: z.literal(categoryConsentVersion) })
  .strict();

/** What the account agrees to: the sign-up checkbox and the one-time prompt say the same thing. */
export const categoryAgreement =
  '가맹점 이름을 Jev로 보내 분류 제안을 받고, 익명 기록으로 90일 보관하는 데 동의해요';

export const categoryDisclosure =
  '가맹점 이름만 Jev로 보내 분류를 제안받아요. 익명 기록으로 최대 90일 보관해요.';

/** The one line of `categoryDisclosure` that stays visible: what leaves the device. */
export const categoryDisclosureLine = '가맹점 이름만 Jev로 보내요';
