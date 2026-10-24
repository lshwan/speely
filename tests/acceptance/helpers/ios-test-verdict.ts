import type { TestOutcome } from '../../../scripts/device/ios/xcode-tests';

/** What one xcodebuild run of a case's XCUITest left behind. */
export type AppTestAttempt =
  | { type: 'ran'; method: string; outcome: TestOutcome; logText: string }
  | { type: 'unreadable'; method: string; reason: string }
  | { type: 'past-wall-clock'; method: string; reason: string };

/** A stall is the simulator no longer reaching idle; it alone may be retried, never a failed assertion. */
export type AppTestVerdict =
  { type: 'passed' } | { type: 'stalled'; reason: string } | { type: 'failed'; reason: string };

// XCTest's words, in the result and the xcodebuild log, when a method outlives its allowance.
const allowanceExceeded = 'exceeded execution time allowance';

export function judgeAppTestAttempt(attempt: AppTestAttempt): AppTestVerdict {
  switch (attempt.type) {
    case 'past-wall-clock':
      return { type: 'stalled', reason: attempt.reason };
    case 'unreadable':
      return {
        type: 'failed',
        reason: `${attempt.method}: no readable test result (${attempt.reason})`,
      };
    case 'ran': {
      const { outcome, logText, method } = attempt;
      if (outcome.methodResult === 'Passed') return { type: 'passed' };
      const failures = (outcome.summary.testFailures ?? []).map(failure => failure.failureText);
      const reason = [`${method} ${outcome.methodResult}, not Passed`, ...failures].join('\n');
      const stalled =
        failures.some(failure => failure.includes(allowanceExceeded)) ||
        logText.includes(allowanceExceeded);
      return stalled ? { type: 'stalled', reason } : { type: 'failed', reason };
    }
    default: {
      const unhandled: never = attempt;
      throw new Error(`Unknown test attempt ${JSON.stringify(unhandled)}`);
    }
  }
}

/** Throws unless the verdict is a pass: a stall that may not be retried again fails the case too. */
export function assertAppTestPassed(verdict: AppTestVerdict): void {
  if (verdict.type !== 'passed') throw new Error(verdict.reason);
}
