// Judges a seed suite the candidate's specs ran against an older previous release (previous-seed.ts), from its
// Playwright report. infra/scripts/staging/upgrade.sh runs it after such a suite, passed or failed:
//   npx tsx scripts/operations/staging/check-previous-seed.ts --suite acceptance-results --label LABEL \
//     --cases "W04 W05" --since ISO_TIMESTAMP --suite-status STATUS
// Exits 1 when the run is evidence of something other than a changed screen.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { acceptanceReportPath } from '../../../tests/acceptance/helpers/kept-accounts';
import { reportedCases, type ReportedCase } from './acceptance-report';
import { previousSeedVerdict, type PreviousSeedVerdict } from './previous-seed';

const { values: options } = parseArgs({
  options: {
    suite: { type: 'string' },
    label: { type: 'string' },
    cases: { type: 'string' },
    since: { type: 'string' },
    'suite-status': { type: 'string' },
  },
  strict: true,
});
const sinceMs = Date.parse(options.since ?? '');
const suiteExitStatus = Number(options['suite-status']);
const listedCaseIds = (options.cases ?? '').split(' ').filter(Boolean);
if (
  !options.suite ||
  !options.label ||
  listedCaseIds.length === 0 ||
  Number.isNaN(sinceMs) ||
  !Number.isInteger(suiteExitStatus)
)
  throw new Error(
    'Usage: check-previous-seed.ts --suite NAME --label LABEL --cases "ID ..." --since ISO_TIMESTAMP --suite-status STATUS',
  );

const reportPath = acceptanceReportPath(options.suite, options.label);

async function casesSince(): Promise<ReportedCase[]> {
  let text: string;
  try {
    text = await readFile(reportPath, 'utf8');
  } catch (error) {
    // A suite that stopped before Playwright started wrote no report; every listed case then lacks a result.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  const name = reportPath.replace(/^reports\//, '').replace(/\.json$/, '');
  // A report left by an earlier run holds results from before this one started.
  return reportedCases(JSON.parse(text), name).filter(entry => entry.window.startMs >= sinceMs);
}

const verdict: PreviousSeedVerdict = previousSeedVerdict({
  listedCaseIds,
  cases: await casesSince(),
  suiteExitStatus,
});

switch (verdict.type) {
  case 'passed':
    console.log(`previous: every ${options.label} case passed on the previous release`);
    break;
  case 'screens-differ':
    for (const { caseId, status, firstError } of verdict.mismatches)
      console.log(
        `previous: NOT BLOCKING [${caseId}] ${status} on the previous release, whose screens the candidate's specs were not written for: ${firstError}`,
      );
    console.log(
      `previous: ${String(verdict.mismatches.length)} of ${String(listedCaseIds.length)} ${options.label} cases failed on the previous release's screens; the run goes on. What they seeded is still checked after the switch, and any 5xx, ERROR or log.rejected record from this step still fails the logs step. Results: ${reportPath}`,
    );
    break;
  case 'blocked':
    for (const reason of verdict.reasons)
      console.log(`previous: BLOCKING ${options.label}: ${reason}`);
    process.exitCode = 1;
    break;
  default: {
    const unknownVerdict: never = verdict;
    throw new Error(`unknown seed verdict ${JSON.stringify(unknownVerdict)}`);
  }
}
