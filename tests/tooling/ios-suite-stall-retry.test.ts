import { describe, expect, it } from 'vitest';
import {
  decideStallRetry,
  describeSuiteStallRetries,
  maxStallRetriedSuiteCases,
  suiteCaseAttempts,
} from '../../scripts/device/ios/ios-suite-stall-retry';
import { judgeAppTestAttempt } from '../../scripts/device/ios/xcode-test-verdict';
import type { TestOutcome } from '../../scripts/device/ios/xcode-tests';

const method = 'testSynthetic';

const allowanceFailure =
  'Test exceeded execution time allowance of 15 minutes (see `-[XCTestCase executionTimeAllowance]`)';

function hungLog(): string {
  const idleWaits = Array.from({ length: 14 }, (_, i) =>
    [
      `    t = ${String(60 * i + 4)}.22s     Wait for app.speely.diary to idle`,
      `    t = ${String(60 * i + 64)}.26s App animations complete notification not received, will attempt to continue.`,
      `    t = ${String(60 * i + 65)}.36s     Synthesize event`,
    ].join('\n'),
  );
  return [
    `Test Case '-[SpeelyUITests.SpeelyUITests ${method}]' started.`,
    ...idleWaits,
    `Test Case '-[SpeelyUITests.SpeelyUITests ${method}]' exceeded execution time allowance of 15분. The test may have hung.`,
    '** TEST EXECUTE FAILED **',
  ].join('\n');
}

function assertionLog(): string {
  return [
    `Test Case '-[SpeelyUITests.SpeelyUITests ${method}]' started.`,
    '    t =     4.22s     Wait for app.speely.diary to idle',
    `/synthetic/SpeelyUITests.swift:1305: error: -[SpeelyUITests.SpeelyUITests ${method}] : XCTAssertTrue failed`,
    '** TEST EXECUTE FAILED **',
  ].join('\n');
}

function failedRun(failureTexts: readonly string[], logText: string) {
  const outcome: TestOutcome = {
    summary: {
      passedTests: 0,
      failedTests: 1,
      skippedTests: 0,
      testFailures: failureTexts.map(failureText => ({ failureText })),
    },
    testNodes: [],
    methodResult: 'Failed',
  };
  return judgeAppTestAttempt({ type: 'ran', method, outcome, logText });
}

const hung = failedRun([allowanceFailure], hungLog());

describe('iOS suite stall retry', () => {
  it('retries a case whose xcodebuild log shows the simulator hung', () => {
    expect(decideStallRetry({ verdict: hung, attempt: 1, retriedCases: 0 })).toEqual({
      type: 'retry',
      reason: expect.stringContaining('exceeded execution time allowance'),
    });
  });

  it('never retries a failed assertion: the failure stands', () => {
    const asserted = failedRun(['XCTAssertTrue failed'], assertionLog());
    expect(decideStallRetry({ verdict: asserted, attempt: 1, retriedCases: 0 })).toEqual({
      type: 'keep',
    });
  });

  it('never retries an allowance overrun that also failed an assertion', () => {
    const asserted = failedRun([allowanceFailure, 'XCTAssertTrue failed'], hungLog());
    expect(decideStallRetry({ verdict: asserted, attempt: 1, retriedCases: 0 }).type).toBe('keep');
  });

  it('fails a second hang of the same case', () => {
    const decision = decideStallRetry({
      verdict: hung,
      attempt: suiteCaseAttempts,
      retriedCases: 1,
    });
    expect(decision).toEqual({
      type: 'refuse',
      reason: expect.stringContaining('a case retries a stall at most once'),
    });
  });

  it('fails a hang once the run has retried its bound of cases', () => {
    expect(
      decideStallRetry({ verdict: hung, attempt: 1, retriedCases: maxStallRetriedSuiteCases - 1 })
        .type,
    ).toBe('retry');
    expect(
      decideStallRetry({ verdict: hung, attempt: 1, retriedCases: maxStallRetriedSuiteCases }),
    ).toEqual({
      type: 'refuse',
      reason: expect.stringContaining(`at most ${String(maxStallRetriedSuiteCases)}`),
    });
  });

  it('keeps a pass', () => {
    expect(decideStallRetry({ verdict: { type: 'passed' }, attempt: 2, retriedCases: 2 })).toEqual({
      type: 'keep',
    });
  });

  it('names the retried cases at the end of the run', () => {
    expect(describeSuiteStallRetries({ retried: [], ranCount: 31 })).toBe(
      '0 of 31 iOS suite cases retried a stall (at most 2 allowed)',
    );
    expect(describeSuiteStallRetries({ retried: ['password', 'table-draft'], ranCount: 31 })).toBe(
      '2 of 31 iOS suite cases retried a stall (at most 2 allowed): password, table-draft',
    );
  });
});
