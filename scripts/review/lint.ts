import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { violationsFromOxlintReport } from './oxlint-report';
import { baselineMode, enforceBaseline } from './violation-baseline';

const lintedDirectories = ['app', 'server', 'domain', 'db', 'scripts', 'tests', 'experiments'];

const lintOutputLimitBytes = 64 * 1024 * 1024;

async function runOxlint(): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(
      'npx',
      ['oxlint', '--type-aware', '--format', 'json', ...lintedDirectories],
      { maxBuffer: lintOutputLimitBytes },
    );
    return stdout;
  } catch (error) {
    // oxlint exits 1 whenever it reports anything; the baseline decides what counts as a failure.
    if (
      error instanceof Error &&
      'stdout' in error &&
      typeof error.stdout === 'string' &&
      error.stdout.trim()
    )
      return error.stdout;
    throw error;
  }
}

const report = await runOxlint();
if (!report.trimStart().startsWith('{'))
  throw new Error(`oxlint did not produce a report (run npm ci?): ${report.trim().split('\n')[0]}`);

const passed = await enforceBaseline({
  checkName: 'lint',
  baselinePath: 'scripts/review/lint-baseline.json',
  violations: violationsFromOxlintReport(report),
  mode: baselineMode(process.argv.slice(2)),
});
process.exitCode = passed ? 0 : 1;
