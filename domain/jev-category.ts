import { z } from 'zod';
import { categorySchema } from './contracts';

export const categoryRequestSchema = z
  .object({ merchants: z.array(z.string().trim().min(1).max(120)).min(1).max(10) })
  .strict();

const categoryResultSchema = z
  .object({ category: categorySchema, confidence: z.number().min(0).max(1) })
  .strict();

export const categoryResponseSchema = z
  .object({ model: z.string().min(1), categories: z.array(categoryResultSchema).min(1).max(10) })
  .strict();

export const categoryDisclosure =
  'Jev 분류를 사용하면 가맹점 이름을 Speely 서버와 외부 TypeSafe API로 전송합니다. 분류 요청에는 원문·카드번호·금액·날짜를 넣지 않습니다. 제안은 확인 후 수정할 수 있어요. 가맹점 이름에 개인정보가 있다면 먼저 지워 주세요.';
