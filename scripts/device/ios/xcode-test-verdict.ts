import type { TestOutcome } from './xcode-tests';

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

// XCTest's words in the xcodebuild log each time it gives up waiting (60 s) for the app to go idle.
const idleWaitAbandoned = 'App animations complete notification not received';

/** Idle waits XCTest must have abandoned before an allowance overrun counts as a hang, not a slow test. */
export const abandonedIdleWaitsForStall = 3;

function occurrences(text: string, phrase: string): number {
  return text.split(phrase).length - 1;
}

/**
 * A hang: the method overran its allowance, that overrun is its only recorded failure, and the log shows
 * XCTest abandoning the wait for idle at least abandonedIdleWaitsForStall times.
 */
function isStalledRun(failures: readonly string[], logText: string): boolean {
  const overran =
    failures.some(failure => failure.includes(allowanceExceeded)) ||
    logText.includes(allowanceExceeded);
  const onlyOverran = failures.every(failure => failure.includes(allowanceExceeded));
  return (
    overran && onlyOverran && occurrences(logText, idleWaitAbandoned) >= abandonedIdleWaitsForStall
  );
}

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
      return isStalledRun(failures, logText)
        ? { type: 'stalled', reason }
        : { type: 'failed', reason };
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
