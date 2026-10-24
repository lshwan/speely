import { execFile, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { z } from 'zod';

const exec = promisify(execFile);

const xcresultOutputBytes = 64 * 1024 * 1024;

const derivedDataPath = '.cache/ios-build';

/** About three times the slowest healthy case; a simulator that stops reaching idle fails the case instead. */
const defaultTestAllowanceSeconds = 900;

/** How long an aborted command gets to stop on SIGTERM before it is killed. */
const defaultKillGraceMs = 30_000;

/** How long output may stay open after the command exited, held by a process it left behind. */
const pipeDrainMs = 5_000;

/** Time for xcodebuild to install, launch and tear down the test runner, outside the method's allowance. */
const testRunnerOverheadSeconds = 600;

/** The longest one xcodebuild test run may take before it is stopped. */
export function testRunWallClockSeconds(allowanceSeconds: number): number {
  return allowanceSeconds + testRunnerOverheadSeconds;
}

/** xcodebuild ran past its wall clock and was stopped: the simulator stopped answering, not an assertion. */
export class TestRunPastWallClockError extends Error {}

export type XcodeScheme = 'SpeelyUITests' | 'SpeelyCryptoTests';

/** Simulator-only ad hoc signing; never device or release provisioning. */
const simulatorSigning = [
  'CODE_SIGNING_ALLOWED=YES',
  'CODE_SIGN_IDENTITY=-',
  'CODE_SIGN_STYLE=Manual',
] as const;

/**
 * Runs a command with its output in a log file; rejects with the log's path when it fails or is aborted.
 * An aborted command is waited for until it has exited, killed if SIGTERM does not stop it; a process it
 * started may outlive it, so its output is closed shortly after it exits.
 */
export async function runLogged(
  command: string,
  args: readonly string[],
  options: { logPath: string; signal: AbortSignal; env?: NodeJS.ProcessEnv; killGraceMs?: number },
): Promise<void> {
  const { logPath, signal, env, killGraceMs = defaultKillGraceMs } = options;
  const log = createWriteStream(logPath);
  await once(log, 'open');
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env, signal });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const timers: NodeJS.Timeout[] = [];
  const killAfterGrace = (): void => {
    timers.push(setTimeout(() => child.kill('SIGKILL'), killGraceMs));
  };
  signal.addEventListener('abort', killAfterGrace, { once: true });
  if (signal.aborted) killAfterGrace();
  child.once('exit', () => {
    timers.push(
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, pipeDrainMs),
    );
  });
  // The abort's 'error' comes before the process exits; only a spawn failure has no exit to wait for.
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', error => {
      if (child.pid === undefined) reject(error);
    });
  });
  try {
    const code = await closed;
    signal.throwIfAborted();
    if (code !== 0) throw new Error(`${command} exited ${code}; see ${logPath}`);
  } finally {
    for (const timer of timers) clearTimeout(timer);
    signal.removeEventListener('abort', killAfterGrace);
    log.end();
    await once(log, 'close');
  }
}

function destination(udid: string): string {
  return `platform=iOS Simulator,id=${udid}`;
}

/** Builds the app and a scheme's test bundle once, for every later test-without-building run. */
export async function buildForTesting(options: {
  scheme: XcodeScheme;
  udid: string;
  logPath: string;
  signal: AbortSignal;
}): Promise<void> {
  await runLogged(
    'xcodebuild',
    [
      '-workspace',
      'ios/App/App.xcworkspace',
      '-scheme',
      options.scheme,
      '-destination',
      destination(options.udid),
      '-configuration',
      'Debug',
      '-derivedDataPath',
      derivedDataPath,
      ...simulatorSigning,
      'build-for-testing',
    ],
    { logPath: options.logPath, signal: options.signal },
  );
}

/** The built app's bundle, whose web assets name the API origin it will call. */
export const builtAppPath = `${derivedDataPath}/Build/Products/Debug-iphonesimulator/App.app`;

// xcodebuild hands TEST_RUNNER_<name> to the test runner process as <name>.
const testRunnerPrefix = 'TEST_RUNNER_';

/** The environment xcodebuild needs so the test runner process sees exactly these variables. */
export function testRunnerEnvironment(
  runnerVariables: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(runnerVariables).map(([name, value]) => [`${testRunnerPrefix}${name}`, value]),
  );
}

/**
 * Runs one test method from the built products. A failing test still leaves its result bundle, so its
 * nonzero exit is not an error here; readTestOutcome reports it. A run past the wall-clock limit is
 * stopped and fails, since XCTest's allowance covers only the method itself.
 */
export async function runTestMethod(options: {
  scheme: XcodeScheme;
  method: string;
  udid: string;
  resultPath: string;
  logPath: string;
  signal: AbortSignal;
  /** Variables the test methods read from their own process, such as the case's account. */
  runnerVariables?: Readonly<Record<string, string>>;
  /** XCTest's limit for the method itself. */
  allowanceSeconds?: number;
}): Promise<void> {
  const allowanceSeconds = options.allowanceSeconds ?? defaultTestAllowanceSeconds;
  const wallClockSeconds = testRunWallClockSeconds(allowanceSeconds);
  const runDeadline = AbortSignal.timeout(wallClockSeconds * 1000);
  try {
    await runLogged(
      'xcodebuild',
      [
        '-workspace',
        'ios/App/App.xcworkspace',
        '-scheme',
        options.scheme,
        '-destination',
        destination(options.udid),
        '-configuration',
        'Debug',
        `-only-testing:${options.scheme}/${options.scheme}/${options.method}`,
        '-parallel-testing-enabled',
        'NO',
        '-test-timeouts-enabled',
        'YES',
        '-default-test-execution-time-allowance',
        String(allowanceSeconds),
        '-derivedDataPath',
        derivedDataPath,
        '-resultBundlePath',
        options.resultPath,
        ...simulatorSigning,
        'test-without-building',
      ],
      {
        logPath: options.logPath,
        signal: AbortSignal.any([options.signal, runDeadline]),
        env: { ...process.env, ...testRunnerEnvironment(options.runnerVariables ?? {}) },
      },
    );
  } catch (error) {
    if (options.signal.aborted) throw error;
    if (runDeadline.aborted)
      throw new TestRunPastWallClockError(
        `xcodebuild ran past ${wallClockSeconds / 60} minutes and was stopped; see ${options.logPath}`,
      );
  }
}

const summarySchema = z.object({
  passedTests: z.number(),
  failedTests: z.number(),
  skippedTests: z.number(),
  expectedFailures: z.number().optional(),
  testFailures: z
    .array(z.object({ testIdentifierString: z.string().optional(), failureText: z.string() }))
    .optional(),
});

type TestSummary = z.infer<typeof summarySchema>;

type TestNode = { nodeIdentifier?: string; result?: string; children?: TestNode[] };

const testNodeSchema: z.ZodType<TestNode> = z.lazy(() =>
  z.object({
    nodeIdentifier: z.string().optional(),
    result: z.string().optional(),
    children: z.array(testNodeSchema).optional(),
  }),
);

const testTreeSchema = z.object({ testNodes: z.array(testNodeSchema) });

function flattenNodes(nodes: readonly TestNode[]): TestNode[] {
  return nodes.flatMap(node => [node, ...flattenNodes(node.children ?? [])]);
}

async function xcresult(resultPath: string, kind: 'summary' | 'tests'): Promise<unknown> {
  const { stdout } = await exec(
    'xcrun',
    ['xcresulttool', 'get', 'test-results', kind, '--path', resultPath],
    { maxBuffer: xcresultOutputBytes },
  );
  return JSON.parse(stdout);
}

export type TestOutcome = {
  summary: TestSummary;
  testNodes: readonly TestNode[];
  /** The method's own result: only 'Passed' counts; a skip, an earlier result or a missing node does not. */
  methodResult: string;
};

/** Reads the result bundle for exactly this run's method. */
export async function readTestOutcome(options: {
  resultPath: string;
  scheme: XcodeScheme;
  method: string;
}): Promise<TestOutcome> {
  const summary = summarySchema.parse(await xcresult(options.resultPath, 'summary'));
  const { testNodes } = testTreeSchema.parse(await xcresult(options.resultPath, 'tests'));
  const methodNode = flattenNodes(testNodes).find(
    node => node.nodeIdentifier === `${options.scheme}/${options.method}()`,
  );
  return { summary, testNodes, methodResult: methodNode?.result ?? 'Missing' };
}
