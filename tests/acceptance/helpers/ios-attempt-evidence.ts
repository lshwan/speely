import type { TestInfo } from '@playwright/test';
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** Where one attempt's xcodebuild writes its result bundle and log, under the case's output directory. */
export function attemptPaths(
  testInfo: Pick<TestInfo, 'outputPath'>,
  method: string,
  attempt: number,
): { resultPath: string; logPath: string } {
  return {
    resultPath: testInfo.outputPath(`${method}-attempt-${attempt}.xcresult`),
    logPath: testInfo.outputPath(`${method}-attempt-${attempt}.log`),
  };
}

/** Attaches an attempt's xcodebuild log and, when xcodebuild wrote one, its result bundle zipped. */
export async function attachAttempt(
  testInfo: Pick<TestInfo, 'outputPath' | 'attach'>,
  method: string,
  attempt: number,
): Promise<void> {
  const { resultPath, logPath } = attemptPaths(testInfo, method, attempt);
  const name = `${method}-attempt-${attempt}`;
  await testInfo.attach(`${name}-log`, { path: logPath, contentType: 'text/plain' });
  try {
    await access(resultPath);
  } catch {
    // A run stopped before XCTest started leaves no result bundle; the log says why.
    return;
  }
  const zipPath = `${resultPath}.zip`;
  await exec('ditto', ['-c', '-k', '--keepParent', resultPath, zipPath]);
  await testInfo.attach(`${name}-xcresult`, { path: zipPath, contentType: 'application/zip' });
}
