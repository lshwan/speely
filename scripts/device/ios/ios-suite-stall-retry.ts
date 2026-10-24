import type { AppTestVerdict } from './xcode-test-verdict';

/** A case runs its XCUITest at most twice: once, and once more only after a stall. */
export const suiteCaseAttempts = 2;

/** At most this many cases of one run may retry a stall; a stall past it fails its case. */
export const maxStallRetriedSuiteCases = 2;

/** After one attempt: keep its result (a pass, or a failure that is not a stall), retry it, or fail a stall past a bound. */
export type StallRetryDecision =
  { type: 'keep' } | { type: 'retry'; reason: string } | { type: 'refuse'; reason: string };

export function decideStallRetry(options: {
  verdict: AppTestVerdict;
  attempt: number;
  /** Cases of this run that already retried a stall, not counting this one. */
  retriedCases: number;
}): StallRetryDecision {
  const { verdict, attempt, retriedCases } = options;
  if (verdict.type !== 'stalled') return { type: 'keep' };
  if (attempt >= suiteCaseAttempts)
    return {
      type: 'refuse',
      reason: `stalled on attempt ${String(attempt)} of ${String(suiteCaseAttempts)}: a case retries a stall at most once`,
    };
  if (retriedCases >= maxStallRetriedSuiteCases)
    return {
      type: 'refuse',
      reason: `stalled, not retried: ${String(retriedCases)} cases of this run already retried a stall (at most ${String(maxStallRetriedSuiteCases)})`,
    };
  return { type: 'retry', reason: verdict.reason };
}

/** One line for the end of the run, naming every case that needed a stall retry. */
export function describeSuiteStallRetries(options: {
  retried: readonly string[];
  ranCount: number;
}): string {
  const counted = `${String(options.retried.length)} of ${String(options.ranCount)} iOS suite cases retried a stall (at most ${String(maxStallRetriedSuiteCases)} allowed)`;
  return options.retried.length === 0 ? counted : `${counted}: ${options.retried.join(', ')}`;
}
