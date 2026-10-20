const retryAfterSecondsPattern = /^\d{1,5}$/;

const maximumRetryAfterSeconds = 24 * 60 * 60;

const secondsPerMinute = 60;

/** Korean retry hint for a Retry-After header in integer seconds, or the fallback message. */
export function rateLimitMessage(retryAfterHeader: unknown, fallbackMessage: string): string {
  // Malformed or unbounded upstream values must never become a user instruction or automatic retry.
  if (typeof retryAfterHeader !== 'string') return fallbackMessage;

  const trimmedHeader = retryAfterHeader.trim();
  if (!retryAfterSecondsPattern.test(trimmedHeader)) return fallbackMessage;

  const retryAfterSeconds = Number(trimmedHeader);
  if (retryAfterSeconds < 1 || retryAfterSeconds > maximumRetryAfterSeconds) return fallbackMessage;

  const waitText =
    retryAfterSeconds < secondsPerMinute
      ? `${retryAfterSeconds}초`
      : `${Math.ceil(retryAfterSeconds / secondsPerMinute)}분`;
  return `요청이 잠시 많아졌어요. ${waitText} 후 다시 시도해 주세요.`;
}
