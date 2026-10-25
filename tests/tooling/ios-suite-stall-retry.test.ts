import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decideStallRetry,
  describeSuiteStallRetries,
  keepStalledAttempt,
  runWithStallRetry,
  stallRetriedCases,
  type RetriedResult,
  type SuiteCaseAttempt,
  maxStallRetriedSuiteCases,
  suiteCaseAttempts,
} from '../../scripts/device/ios/ios-suite-stall-retry';
import {
  judgeAppTestAttempt,
  type AppTestVerdict,
} from '../../scripts/device/ios/xcode-test-verdict';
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

type FakeResult = { name: string; passed: boolean; failures: string[] };

function fakeAttempt(name: string, verdict: AppTestVerdict): SuiteCaseAttempt<FakeResult> {
  const failures = verdict.type === 'passed' ? [] : [verdict.reason];
  return { result: { name, passed: failures.length === 0, failures }, verdict };
}

/** Runs one case through the retry loop on scripted attempts, recording each step the loop took. */
async function runScripted(options: {
  name: string;
  verdicts: readonly AppTestVerdict[];
  retriedCases: number;
  /** The run is interrupted (SIGINT or SIGTERM) right after this step. */
  interruptAfter?: 'attempt' | 'restart';
}) {
  const steps: string[] = [];
  const remaining = [...options.verdicts];
  const interrupted = { value: false };
  const result = await runWithStallRetry({
    runAttempt: async () => {
      const verdict = remaining.shift();
      if (!verdict) throw new Error(`${options.name} ran more attempts than scripted`);
      steps.push('attempt');
      interrupted.value = interrupted.value || options.interruptAfter === 'attempt';
      return fakeAttempt(options.name, verdict);
    },
    keepStalledAttempt: async attempt => {
      steps.push(`keep ${String(attempt)}`);
      return `/run/${options.name}.stalled-attempt-${String(attempt)}`;
    },
    restartSimulator: async () => {
      steps.push('restart');
      interrupted.value = interrupted.value || options.interruptAfter === 'restart';
    },
    isInterrupted: () => interrupted.value,
    retriedCases: options.retriedCases,
  });
  return { result, steps };
}

const passed: AppTestVerdict = { type: 'passed' };

describe('iOS suite stall retry loop', () => {
  it('passes a case that hung once and then passed, keeping the stalled attempt', async () => {
    const { result, steps } = await runScripted({
      name: 'password',
      verdicts: [hung, passed],
      retriedCases: 0,
    });
    expect(steps).toEqual(['attempt', 'keep 1', 'restart', 'attempt']);
    expect(result.passed).toBe(true);
    expect(result.stalledAttempts).toEqual([
      {
        attempt: 1,
        reason: expect.stringContaining('exceeded execution time allowance'),
        evidenceDirectory: '/run/password.stalled-attempt-1',
      },
    ]);
  });

  it('fails a case that hung twice, after exactly one retry', async () => {
    const { result, steps } = await runScripted({
      name: 'password',
      verdicts: [hung, hung],
      retriedCases: 0,
    });
    expect(steps).toEqual(['attempt', 'keep 1', 'restart', 'attempt']);
    expect(result.passed).toBe(false);
    expect(result.failures.at(-1)).toContain('a case retries a stall at most once');
    expect(result.stalledAttempts).toHaveLength(1);
  });

  it('never retries an assertion failure', async () => {
    const asserted = failedRun(['XCTAssertTrue failed'], assertionLog());
    const { result, steps } = await runScripted({
      name: 'table-batch',
      verdicts: [asserted],
      retriedCases: 0,
    });
    expect(steps).toEqual(['attempt']);
    expect(result).toMatchObject({ passed: false, stalledAttempts: [] });
  });

  it('refuses the third hanging case of a run, and names the two retried cases', async () => {
    const results: RetriedResult<FakeResult>[] = [];
    for (const name of ['password', 'design-conflict', 'table-draft'])
      results.push(
        (
          await runScripted({
            name,
            verdicts: [hung, passed],
            retriedCases: stallRetriedCases(results).length,
          })
        ).result,
      );
    expect(results.map(result => result.passed)).toEqual([true, true, false]);
    expect(results[2]?.failures.at(-1)).toContain(
      `already retried a stall (at most ${String(maxStallRetriedSuiteCases)})`,
    );
    expect(stallRetriedCases(results)).toEqual(['password', 'design-conflict']);
  });

  it('stops after the restart when the run was interrupted, keeping the stall as the failure', async () => {
    const { result, steps } = await runScripted({
      name: 'password',
      verdicts: [hung, passed],
      retriedCases: 0,
      interruptAfter: 'restart',
    });
    expect(steps).toEqual(['attempt', 'keep 1', 'restart']);
    expect(result.passed).toBe(false);
    expect(result.stalledAttempts).toHaveLength(1);
  });

  it('neither keeps nor retries a stalled attempt when the run was interrupted during it', async () => {
    const { result, steps } = await runScripted({
      name: 'password',
      verdicts: [hung, passed],
      retriedCases: 0,
      interruptAfter: 'attempt',
    });
    expect(steps).toEqual(['attempt']);
    expect(result.passed).toBe(false);
    expect(result.failures).toEqual([expect.stringContaining('exceeded execution time allowance')]);
    expect(result.stalledAttempts).toEqual([]);
  });

  it('fails the case when the retry cannot start', async () => {
    const result = await runWithStallRetry({
      runAttempt: async () => fakeAttempt('password', hung),
      keepStalledAttempt: async () => '/run/password.stalled-attempt-1',
      restartSimulator: async () => {
        throw new Error('simctl boot failed');
      },
      isInterrupted: () => false,
      retriedCases: 0,
    });
    expect(result.passed).toBe(false);
    expect(result.failures.at(-1)).toBe('stall retry not started: simctl boot failed');
  });
});

describe('keeping a stalled attempt', () => {
  const directories: string[] = [];

  afterEach(async () => {
    for (const directory of directories.splice(0))
      await rm(directory, { recursive: true, force: true });
  });

  it('moves the case records aside and points the kept report at the moved files', async () => {
    const runDirectory = await mkdtemp(join(tmpdir(), 'speely-ios-stall-'));
    directories.push(runDirectory);
    const caseDirectory = join(runDirectory, 'password');
    await mkdir(caseDirectory);
    await writeFile(join(caseDirectory, 'xcodebuild.log'), hungLog());
    await writeFile(
      join(caseDirectory, 'report.json'),
      JSON.stringify({
        suite: 'password',
        resultPath: join(caseDirectory, 'test.xcresult'),
        dbPath: join(caseDirectory, 'speely.sqlite'),
        serverLogPath: join(caseDirectory, 'server.log'),
        fileFixture: '/simulator/Speely Synthetic/card.csv',
      }),
    );

    const evidenceDirectory = await keepStalledAttempt(caseDirectory, 1);

    expect(evidenceDirectory).toBe(`${caseDirectory}.stalled-attempt-1`);
    expect(existsSync(caseDirectory)).toBe(false);
    expect(await readFile(join(evidenceDirectory, 'xcodebuild.log'), 'utf8')).toBe(hungLog());
    expect(JSON.parse(await readFile(join(evidenceDirectory, 'report.json'), 'utf8'))).toEqual({
      suite: 'password',
      resultPath: join(evidenceDirectory, 'test.xcresult'),
      dbPath: join(evidenceDirectory, 'speely.sqlite'),
      serverLogPath: join(evidenceDirectory, 'server.log'),
      fileFixture: '/simulator/Speely Synthetic/card.csv',
    });
  });

  it('keeps an attempt that wrote no report', async () => {
    const runDirectory = await mkdtemp(join(tmpdir(), 'speely-ios-stall-'));
    directories.push(runDirectory);
    const caseDirectory = join(runDirectory, 'password');
    await mkdir(caseDirectory);
    await writeFile(join(caseDirectory, 'xcodebuild.log'), hungLog());
    const evidenceDirectory = await keepStalledAttempt(caseDirectory, 1);
    expect(existsSync(join(evidenceDirectory, 'xcodebuild.log'))).toBe(true);
  });
});
