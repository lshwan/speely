import type {
  FullConfig,
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import {
  describeSuiteRunRecording,
  readSuiteCheckout,
  recordSuiteRun,
  type SuiteCheckout,
  type SuiteRunRecording,
} from '../../../scripts/device/suite-runs';
import { verifyRecordedWebBuildEvidence } from '../../../scripts/build/web-build-evidence';
import { readInstalledWebBuildEvidence } from '../../../scripts/device/android/installed-app-origin';
import type { RunAdb } from '../../../scripts/device/android/physical-device';
import { admittedDeviceAdb } from './adb';
import { deviceRunSettings } from './device-settings';

const configFlags: ReadonlySet<string> = new Set(['-c', '--config']);

/** The arguments past `playwright test` that narrow or change the run; only the config may be named. */
export function narrowingArguments(argv: readonly string[]): string[] {
  const testIndex = argv.indexOf('test');
  if (testIndex === -1) return ['(not run by playwright test)'];
  const narrowing: string[] = [];
  const rest = argv.slice(testIndex + 1);
  for (let i = 0; i < rest.length; i++) {
    const argument = rest[i];
    if (configFlags.has(argument)) i++;
    else if (!argument.startsWith('--config=')) narrowing.push(argument);
  }
  return narrowing;
}

/** What a finished run records: a full run's outcome, or why it records nothing. */
export function deviceSuiteOutcome(options: {
  narrowing: readonly string[];
  status: FullResult['status'];
  ranCount: number;
  skippedCount: number;
}): { type: 'record'; outcome: 'passed' | 'failed' } | { type: 'skip'; reason: string } {
  const { narrowing, status, ranCount, skippedCount } = options;
  if (narrowing.length > 0)
    return {
      type: 'skip',
      reason: `the run was narrowed by ${narrowing.join(' ')}; run plain npm run test:device`,
    };
  if (status === 'interrupted') return { type: 'skip', reason: 'the run was interrupted' };
  if (ranCount === 0) return { type: 'skip', reason: 'no test ran' };
  // A failure is conclusive even when the runner skipped the tests after it.
  if (status !== 'passed') return { type: 'record', outcome: 'failed' };
  if (skippedCount > 0) return { type: 'skip', reason: `${String(skippedCount)} test(s) skipped` };
  return { type: 'record', outcome: 'passed' };
}

/** The suite tests the installed APK, which it never builds: why its web sources are not shown to be this tree's. */
export async function installedApkMismatch(
  runAdb: RunAdb,
  repositoryDirectory: string,
): Promise<string | undefined> {
  try {
    await verifyRecordedWebBuildEvidence(
      await readInstalledWebBuildEvidence(runAdb),
      repositoryDirectory,
    );
    return undefined;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'its build evidence could not be read';
    return `the installed APK was not shown to be built from this tree (${reason}); build and install it from this checkout (infra/README.md, 같은 커밋 게이트), then run again`;
  }
}

/** Records a full device-suite run on its commit, for the staging run's same-commit gate. */
export default class SuiteRunReporter implements Reporter {
  private repositoryDirectory = '';
  private adbPath = '';
  private startedOn: Promise<SuiteCheckout> | undefined;
  private ranCount = 0;
  private skippedCount = 0;

  onBegin(config: FullConfig): void {
    this.repositoryDirectory = config.rootDir;
    this.adbPath = deviceRunSettings(config.metadata).adbPath;
    this.startedOn = readSuiteCheckout(config.rootDir);
    // Read again in onEnd; a rejection here is reported there, never left unhandled.
    this.startedOn.catch(() => undefined);
  }

  onTestEnd(_test: TestCase, result: TestResult): void {
    if (result.status === 'skipped') this.skippedCount++;
    else this.ranCount++;
  }

  async onEnd(result: FullResult): Promise<void> {
    console.error(describeSuiteRunRecording(await this.recordRun(result)));
  }

  private async recordRun(result: FullResult): Promise<SuiteRunRecording> {
    const decision = deviceSuiteOutcome({
      narrowing: narrowingArguments(process.argv),
      status: result.status,
      ranCount: this.ranCount,
      skippedCount: this.skippedCount,
    });
    if (decision.type === 'skip') return { type: 'not-recorded', reason: decision.reason };
    if (this.startedOn === undefined) return { type: 'not-recorded', reason: 'no run began' };
    const apkMismatch = await installedApkMismatch(
      admittedDeviceAdb(this.adbPath).run,
      this.repositoryDirectory,
    );
    if (apkMismatch !== undefined) return { type: 'not-recorded', reason: apkMismatch };
    return recordSuiteRun({
      repositoryDirectory: this.repositoryDirectory,
      suite: 'android-device',
      startedOn: await this.startedOn,
      outcome: decision.outcome,
      finishedAt: new Date(),
    });
  }

  printsToStdio(): boolean {
    return false;
  }
}
