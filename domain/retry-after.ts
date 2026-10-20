// The API emits Retry-After as integer seconds. Do not turn malformed or
// unbounded upstream values into a user instruction or automatic retry.
export function rateLimitMessage(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !/^\d{1,5}$/.test(value.trim())) return fallback;
  const seconds = Number(value.trim());
  if (seconds < 1 || seconds > 86400) return fallback;
  const wait = seconds < 60 ? `${seconds}초` : `${Math.ceil(seconds / 60)}분`;
  return `요청이 잠시 많아졌어요. ${wait} 후 다시 시도해 주세요.`;
}
