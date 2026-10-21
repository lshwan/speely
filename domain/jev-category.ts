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

export type CategoryRequest = z.infer<typeof categoryRequestSchema>;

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

export const categoryDisclosure =
  'Jev 분류를 사용하면 가맹점 이름을 Speely 서버와 외부 TypeSafe API로 전송합니다. 분류 요청에는 원문·카드번호·금액·날짜를 넣지 않습니다. 분류 정확도를 높이려고 가맹점 이름과 제안·최종 분류를 계정과 연결하지 않은 익명 기록으로 최대 90일 보관합니다. 제안은 확인 후 수정할 수 있어요. 가맹점 이름에 개인정보가 있다면 먼저 지워 주세요.';
