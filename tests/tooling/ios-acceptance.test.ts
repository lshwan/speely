import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeSyntheticCardFile } from '../../scripts/device/ios/ios-file-fixture';
import {
  runLogged,
  testRunnerEnvironment,
  testRunWallClockSeconds,
  type TestOutcome,
} from '../../scripts/device/ios/xcode-tests';
import { acceptanceSimulator, suiteSimulators } from '../../scripts/device/ios/ios-simulator';
import { settleAbandonedAccount } from '../acceptance/helpers/ios-abandoned-attempt';
import { attachAttempt } from '../acceptance/helpers/ios-attempt-evidence';
import StallRetryReporter from '../acceptance/helpers/ios-stall-reporter';
import {
  describeStallRetries,
  isWithinStallBound,
  maxStallRetriedCases,
  stallRetryAnnotation,
  tallyStallRetries,
} from '../acceptance/helpers/ios-stall-retries';
import {
  expectedImportRows,
  importedRowProblems,
  type ExpectedImport,
} from '../acceptance/helpers/ios-imported-rows';
import {
  acceptanceSimulatorVariable,
  acceptanceTestAllowanceSeconds,
  admittedSimulator,
  appTestAttempts,
  caseRunnerVariables,
  iosCaseTimeoutMs,
  stallSummaryFileVariable,
} from '../acceptance/helpers/ios-settings';
import {
  abandonedIdleWaitsForStall,
  assertAppTestPassed,
  judgeAppTestAttempt,
  type AppTestAttempt,
} from '../../scripts/device/ios/xcode-test-verdict';

const account = {
  name: 'iOS Tester',
  email: 'delivered+acceptance-synthetic@resend.dev',
  password: 'synthetic-password',
};

describe('iOS acceptance case account', () => {
  it('reaches the XCUITest process as the case account, through the variables xcodebuild forwards', () => {
    expect(testRunnerEnvironment(caseRunnerVariables({ account }))).toEqual({
      TEST_RUNNER_SPEELY_ACCEPTANCE_EMAIL: account.email,
      TEST_RUNNER_SPEELY_ACCEPTANCE_PASSWORD: account.password,
    });
  });

  it('names only variables the XCUITests read', () => {
    const swiftTests = readFileSync('ios/App/SpeelyUITests/SpeelyUITests.swift', 'utf8');
    const names = Object.keys(caseRunnerVariables({ account, changedPassword: 'synthetic' }));
    expect(names.filter(name => !swiftTests.includes(`runnerEnvironment["${name}"]`))).toEqual([]);
  });

  it('carries the new password only to a case that changes it', () => {
    expect(caseRunnerVariables({ account, changedPassword: 'synthetic-new-password' })).toEqual({
      SPEELY_ACCEPTANCE_EMAIL: account.email,
      SPEELY_ACCEPTANCE_PASSWORD: account.password,
      SPEELY_ACCEPTANCE_CHANGED_PASSWORD: 'synthetic-new-password',
    });
  });
});

describe('iOS acceptance simulator', () => {
  const recorded = (name: string) => ({
    [acceptanceSimulatorVariable]: JSON.stringify({
      name,
      udid: 'SYNTHETIC-UDID',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-3',
    }),
  });

  it('is the one global setup prepared', () => {
    expect(admittedSimulator(recorded(acceptanceSimulator.name)).udid).toBe('SYNTHETIC-UDID');
  });

  it('refuses a run that skipped global setup', () => {
    expect(() => admittedSimulator({})).toThrow(/playwright\.acceptance-ios\.config\.ts/);
  });

  it('refuses any other simulator, the local suite one included', () => {
    expect(() => admittedSimulator(recorded(suiteSimulators.iphone.name))).toThrow(
      `The iOS acceptance cases run only on ${acceptanceSimulator.name}`,
    );
  });
});

function ran(methodResult: string, failureTexts: string[] = [], logText = ''): AppTestAttempt {
  const outcome: TestOutcome = {
    summary: {
      passedTests: methodResult === 'Passed' ? 1 : 0,
      failedTests: methodResult === 'Passed' ? 0 : 1,
      skippedTests: 0,
      testFailures: failureTexts.map(failureText => ({ failureText })),
    },
    testNodes: [],
    methodResult,
  };
  return { type: 'ran', method: 'testSynthetic', outcome, logText };
}

function stalledLog(abandonedWaits: number): string {
  return Array.from(
    { length: abandonedWaits },
    (_, i) =>
      `    t = ${String(60 * (i + 1))}.04s App animations complete notification not received, will attempt to continue.`,
  ).join('\n');
}

const idleStalls = stalledLog(abandonedIdleWaitsForStall);

describe('iOS acceptance test verdict', () => {
  it('passes only a Passed method', () => {
    expect(() => assertAppTestPassed(judgeAppTestAttempt(ran('Passed')))).not.toThrow();
  });

  it('fails a failed assertion without a retry', () => {
    const verdict = judgeAppTestAttempt(ran('Failed', ['XCTAssertTrue failed']));
    expect(verdict.type).toBe('failed');
    expect(() => assertAppTestPassed(verdict)).toThrow(/testSynthetic Failed, not Passed/);
  });

  it('fails a skipped or missing method', () => {
    for (const result of ['Skipped', 'Missing'])
      expect(() => assertAppTestPassed(judgeAppTestAttempt(ran(result)))).toThrow(
        `testSynthetic ${result}, not Passed`,
      );
  });

  it('fails an unreadable result bundle without a retry', () => {
    const verdict = judgeAppTestAttempt({
      type: 'unreadable',
      method: 'testSynthetic',
      reason: 'xcresulttool exited 1',
    });
    expect(verdict.type).toBe('failed');
    expect(() => assertAppTestPassed(verdict)).toThrow(/no readable test result/);
  });

  it('calls the XCTest allowance running out on an app that stopped going idle a stall, in the result or only in the log', () => {
    const allowance = 'Test exceeded execution time allowance of 11 minutes';
    expect(judgeAppTestAttempt(ran('Failed', [allowance], idleStalls)).type).toBe('stalled');
    expect(judgeAppTestAttempt(ran('Failed', [], `${idleStalls}\n${allowance}`)).type).toBe(
      'stalled',
    );
  });

  it('fails an allowance overrun without the idle stalls, or with an assertion failure, without a retry', () => {
    const allowance = 'Test exceeded execution time allowance of 11 minutes';
    const fewStalls = stalledLog(abandonedIdleWaitsForStall - 1);
    expect(judgeAppTestAttempt(ran('Failed', [allowance], fewStalls)).type).toBe('failed');
    expect(
      judgeAppTestAttempt(ran('Failed', [allowance, 'XCTAssertTrue failed'], idleStalls)).type,
    ).toBe('failed');
  });

  it('calls a run stopped at its wall clock a stall, and a stall still fails when not retried', () => {
    const verdict = judgeAppTestAttempt({
      type: 'past-wall-clock',
      method: 'testSynthetic',
      reason: 'xcodebuild ran past 21 minutes and was stopped',
    });
    expect(verdict.type).toBe('stalled');
    expect(() => assertAppTestPassed(verdict)).toThrow('xcodebuild ran past 21 minutes');
  });
});

describe('iOS acceptance case timeout', () => {
  it('covers every attempt at the lowered allowance, with room for the API checks', () => {
    const attemptsMs =
      appTestAttempts * testRunWallClockSeconds(acceptanceTestAllowanceSeconds) * 1000;
    expect(acceptanceTestAllowanceSeconds).toBeLessThan(900);
    expect(iosCaseTimeoutMs).toBeGreaterThan(attemptsMs);
  });
});

describe('iOS imported rows', () => {
  const ownerId = 'synthetic-owner';
  const cases: readonly {
    file: Parameters<typeof writeSyntheticCardFile>[1];
    expected: ExpectedImport;
  }[] = [
    {
      file: { type: 'text', encoding: 'utf8' },
      expected: { layout: { type: 'text' }, restaurantWon: 9100 },
    },
    {
      file: { type: 'xlsx', rows: 'purchases-only' },
      expected: {
        layout: { type: 'table', issuers: ['하나카드', '우리카드'], firstPurchaseRow: 2 },
        restaurantWon: 9000,
      },
    },
  ];

  async function writtenRaw(file: Parameters<typeof writeSyntheticCardFile>[1]): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'speely-ios-rows-'));
    try {
      return (await writeSyntheticCardFile(directory, file)).raw;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  for (const { file, expected } of cases)
    it(`accepts exactly the expected rows of a ${expected.layout.type} import and names every broken field`, async () => {
      const raw = await writtenRaw(file);
      const rows = expectedImportRows(expected, { raw, ownerId });
      expect(rows).toHaveLength(2);
      expect(importedRowProblems(rows, rows)).toEqual([]);

      for (const field of Object.keys(rows[0] ?? {})) {
        if (field === 'merchant') continue;
        const broken = [{ ...rows[0], [field]: 'broken-synthetic-value' }, rows[1] ?? {}];
        expect(importedRowProblems(broken, rows).join('\n')).toContain(`.${field}:`);
      }
      for (const field of ['raw', 'sourceExcerpt'])
        expect(
          importedRowProblems([{ ...rows[0], [field]: 'synthetic text' }, rows[1] ?? {}], rows),
        ).toEqual([`테스트식당.${field} was stored`]);
      expect(importedRowProblems(rows.slice(0, 1), rows)).toContain('1 rows saved, 2 expected');
      expect(importedRowProblems([...rows, rows[0] ?? {}], rows)).toContain(
        '테스트식당: 2 rows saved, 1 expected',
      );
    });

  it('checks the categories Jev suggested on a table import, and leaves them out of a text one', async () => {
    const [table] = expectedImportRows(cases[1]?.expected ?? cases[0].expected, {
      raw: await writtenRaw({ type: 'xlsx', rows: 'purchases-only' }),
      ownerId,
    });
    expect(table).toMatchObject({
      category: '식비',
      classification: 'suggested',
      issuer: '하나카드',
      time: null,
    });
    const [text] = expectedImportRows(cases[0].expected, {
      raw: await writtenRaw({ type: 'text', encoding: 'utf8' }),
      ownerId,
    });
    expect(text).toMatchObject({ issuer: '삼성카드', time: '12:30', amount: 9100 });
    expect(text).not.toHaveProperty('category');
  });
});

describe('iOS stalled attempt accounts', () => {
  const account = {
    name: 'iOS Synthetic',
    email: 'ios-synthetic@example.test',
    password: 'first-password',
  };

  async function settled(options: {
    changedPassword?: string;
    accepted: readonly string[];
  }): Promise<string[]> {
    const deleted: string[] = [];
    await settleAbandonedAccount(
      { account, changedPassword: options.changedPassword },
      {
        accounts: { deleted: forgotten => deleted.push(forgotten.email) },
        signInStatus: async ({ password }) => (options.accepted.includes(password) ? 200 : 401),
      },
    );
    return deleted;
  }

  it('forgets an account the stalled test never signed up, so the passing retry cleans up', async () => {
    expect(await settled({ accepted: [] })).toEqual([account.email]);
    expect(await settled({ changedPassword: 'second-password', accepted: [] })).toEqual([
      account.email,
    ]);
  });

  it('keeps an account the deployment still signs in to, under either password, for cleanup to delete', async () => {
    expect(await settled({ accepted: ['first-password'] })).toEqual([]);
    expect(
      await settled({ changedPassword: 'second-password', accepted: ['second-password'] }),
    ).toEqual([]);
  });

  it('keeps it when the deployment answers anything but a refusal', async () => {
    const deleted: string[] = [];
    await settleAbandonedAccount(
      { account },
      {
        accounts: { deleted: forgotten => deleted.push(forgotten.email) },
        signInStatus: async () => 429,
      },
    );
    expect(deleted).toEqual([]);
  });
});

describe('iOS stall retries in one run', () => {
  const retried = (title: string) => ({ title, annotations: [{ type: stallRetryAnnotation }] });
  const clean = (title: string) => ({ title, annotations: [{ type: 'xcresult' }] });

  it('names every case that retried, and counts each case once however it ended', () => {
    const tally = tallyStallRetries([clean('[I01] a'), retried('[I05] b'), clean('[I06] c')]);
    expect(describeStallRetries(tally)).toBe(
      `1 of 3 iOS cases retried a stall (at most ${maxStallRetriedCases} allowed): [I05] b`,
    );
    expect(describeStallRetries(tallyStallRetries([clean('[I01] a')]))).toBe(
      `0 of 1 iOS cases retried a stall (at most ${maxStallRetriedCases} allowed)`,
    );
  });

  it('passes the bound at two retried cases and fails it at three', () => {
    const cases = ['[I01]', '[I02]', '[I03]'].map(retried);
    expect(isWithinStallBound(tallyStallRetries(cases.slice(0, 2)))).toBe(true);
    expect(isWithinStallBound(tallyStallRetries(cases))).toBe(false);
  });
});

describe('iOS stall-retry reporter', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    for (const directory of temporaryDirectories.splice(0))
      await rm(directory, { recursive: true, force: true });
  });

  async function summaryFile(): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'speely-stall-summary-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'ios-stall-retries');
    vi.stubEnv(stallSummaryFileVariable, path);
    return path;
  }

  function reporterAfter(retriedCases: number): StallRetryReporter {
    const reporter = new StallRetryReporter();
    for (let i = 0; i < retriedCases; i++)
      reporter.onTestEnd(
        { id: `case-${i}`, title: `[I0${i + 1}] retried` },
        { annotations: [{ type: stallRetryAnnotation, description: 'stalled' }] },
      );
    reporter.onTestEnd({ id: 'clean', title: '[I09] clean' }, { annotations: [] });
    return reporter;
  }

  it('fails a passing run in which three cases retried a stall, and writes the line for staging', async () => {
    const path = await summaryFile();
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await reporterAfter(3).onEnd({ status: 'passed' })).toEqual({ status: 'failed' });
    expect(await readFile(path, 'utf8')).toBe(
      `3 of 4 iOS cases retried a stall (at most ${maxStallRetriedCases} allowed): [I01] retried; [I02] retried; [I03] retried\n`,
    );
  });

  it('leaves a run in which two cases retried as it was', async () => {
    const path = await summaryFile();
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await reporterAfter(2).onEnd({ status: 'passed' })).toBeUndefined();
    expect(await readFile(path, 'utf8')).toContain('2 of 3 iOS cases retried a stall');
  });

  it('is one of the iOS config reporters', async () => {
    vi.stubEnv('SPEELY_ACCEPTANCE_BASE_URL', 'https://staging.speely.app');
    const { default: config } = await import('../../playwright.acceptance-ios.config');
    const reporterNames = (Array.isArray(config.reporter) ? config.reporter : []).map(
      ([name]) => name,
    );
    expect(reporterNames).toContain('./tests/acceptance/helpers/ios-stall-reporter.ts');
    expect(existsSync(join(__dirname, '../acceptance/helpers/ios-stall-reporter.ts'))).toBe(true);
  });
});

describe('iOS acceptance runs in one tree', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("keeps each labelled run's attachments and report apart, so the upgrade rehearsal's later run cannot empty the seed's", async () => {
    vi.stubEnv('SPEELY_ACCEPTANCE_BASE_URL', 'https://staging.speely.app');
    vi.stubEnv('SPEELY_ACCEPTANCE_RUN_LABEL', 'previous-release-ios-seed');
    vi.resetModules();
    const { default: seedConfig } = await import('../../playwright.acceptance-ios.config');
    vi.stubEnv('SPEELY_ACCEPTANCE_RUN_LABEL', 'previous-ios-app');
    vi.resetModules();
    const { default: previousAppConfig } = await import('../../playwright.acceptance-ios.config');

    expect(seedConfig.outputDir).toBe('test-results/acceptance-ios-previous-release-ios-seed');
    expect(previousAppConfig.outputDir).toBe('test-results/acceptance-ios-previous-ios-app');
    expect(JSON.stringify(previousAppConfig.reporter)).toContain(
      'reports/acceptance-ios-results-previous-ios-app.json',
    );
  });

  it('writes an unlabelled run where the ios step always has', async () => {
    vi.stubEnv('SPEELY_ACCEPTANCE_BASE_URL', 'https://staging.speely.app');
    vi.stubEnv('SPEELY_ACCEPTANCE_RUN_LABEL', '');
    vi.resetModules();
    const { default: config } = await import('../../playwright.acceptance-ios.config');
    expect(config.outputDir).toBe('test-results');
  });
});

describe('iOS attempt evidence', () => {
  // ditto ships only with macOS, where xcodebuild writes the bundles this helper zips.
  it.runIf(process.platform === 'darwin')(
    "attaches a stalled attempt's xcodebuild log and its result bundle zipped",
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'speely-attempt-evidence-'));
      try {
        const attached: {
          name: string;
          path: string | undefined;
          contentType: string | undefined;
        }[] = [];
        const testInfo = {
          outputPath: (...segments: string[]) => join(directory, ...segments),
          attach: async (name: string, options: { path?: string; contentType?: string } = {}) => {
            attached.push({ name, path: options.path, contentType: options.contentType });
          },
        };
        await writeFile(join(directory, 'testSignUp-attempt-1.log'), 'xcodebuild stalled\n');
        await mkdir(join(directory, 'testSignUp-attempt-1.xcresult'));
        await writeFile(join(directory, 'testSignUp-attempt-1.xcresult', 'Info.plist'), 'plist\n');
        await attachAttempt(testInfo, 'testSignUp', 1);
        expect(attached).toEqual([
          {
            name: 'testSignUp-attempt-1-log',
            path: join(directory, 'testSignUp-attempt-1.log'),
            contentType: 'text/plain',
          },
          {
            name: 'testSignUp-attempt-1-xcresult',
            path: join(directory, 'testSignUp-attempt-1.xcresult.zip'),
            contentType: 'application/zip',
          },
        ]);
        expect(existsSync(join(directory, 'testSignUp-attempt-1.xcresult.zip'))).toBe(true);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
});

describe('iOS logged commands', () => {
  // The command writes 'started' after setting its TERM trap, so the abort never races the trap.
  async function waitForLogLine(logPath: string, line: string): Promise<void> {
    for (let i = 0; i < 100; i++) {
      if (existsSync(logPath) && readFileSync(logPath, 'utf8').includes(line)) return;
      await new Promise(resolvePoll => setTimeout(resolvePoll, 50));
    }
    throw new Error(`the command never logged "${line}"`);
  }

  it('waits for an aborted command to exit before it rejects', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'speely-run-logged-'));
    try {
      const logPath = join(directory, 'command.log');
      const aborted = new AbortController();
      // The shell takes half a second to exit after TERM, as xcodebuild takes time to stop.
      const running = runLogged(
        '/bin/sh',
        [
          '-c',
          "trap 'sleep 0.5; echo stopped; exit 0' TERM; echo started; while :; do sleep 0.05; done",
        ],
        { logPath, signal: aborted.signal },
      );
      await waitForLogLine(logPath, 'started');
      aborted.abort();
      await expect(running).rejects.toThrow();
      expect(readFileSync(logPath, 'utf8')).toContain('stopped');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('kills an aborted command that ignores SIGTERM once its grace has passed', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'speely-run-logged-'));
    try {
      const logPath = join(directory, 'command.log');
      const aborted = new AbortController();
      const running = runLogged(
        '/bin/sh',
        ['-c', "trap '' TERM; echo started; while :; do sleep 0.05; done"],
        { logPath, signal: aborted.signal, killGraceMs: 200 },
      );
      await waitForLogLine(logPath, 'started');
      aborted.abort();
      await expect(running).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 10_000);
});
