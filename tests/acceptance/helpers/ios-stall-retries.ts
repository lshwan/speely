/** The annotation a case records each time it ran its XCUITest again after a stall. */
export const stallRetryAnnotation = 'ios-stall-retry';

/** More retried cases than this fail the run: a release that stalls that often is investigated, not passed. */
export const maxStallRetriedCases = 2;

export type FinishedCase = { title: string; annotations: readonly { type: string }[] };

export type StallRetryTally = { cases: number; retried: readonly string[] };

export function tallyStallRetries(cases: readonly FinishedCase[]): StallRetryTally {
  return {
    cases: cases.length,
    retried: cases
      .filter(finished => finished.annotations.some(({ type }) => type === stallRetryAnnotation))
      .map(finished => finished.title),
  };
}

export function isWithinStallBound(tally: StallRetryTally): boolean {
  return tally.retried.length <= maxStallRetriedCases;
}

/** One line for the end of the run, naming every case that retried. */
export function describeStallRetries(tally: StallRetryTally): string {
  const counted = `${tally.retried.length} of ${tally.cases} iOS cases retried a stall (at most ${maxStallRetriedCases} allowed)`;
  return tally.retried.length === 0 ? counted : `${counted}: ${tally.retried.join('; ')}`;
}
