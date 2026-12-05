import { z } from 'zod';

export const genericFailureMessage = '처리하지 못했어요. 잠시 후 다시 시도하세요.';

/** What a failed action shows: an error's own message, or the fallback for anything else and for validation internals. */
export function failureMessage(error: unknown, fallback = genericFailureMessage): string {
  if (!(error instanceof Error) || error instanceof z.ZodError || !error.message) return fallback;
  return error.message;
}
