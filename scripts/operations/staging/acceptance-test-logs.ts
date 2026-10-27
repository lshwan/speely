// Each staging acceptance case's records, and whether its flow can be rebuilt from them alone
// (.claude/rules/device-cloud-logs.md). infra/scripts/staging.sh runs it after the check steps, passed or failed
// (check_and_trace in infra/scripts/staging/run.sh):
//   npx tsx scripts/operations/staging/acceptance-test-logs.ts --since ISO_TIMESTAMP --production-project ID \
//     --results required|optional [--previous-release COMMIT --candidate-release COMMIT]
// Cases come from this checkout's acceptance reports in reports/, results started since --since. Their records are
// read from staging's Cloud Logging over the cases' span and matched by the trace and account ids the cases
// recorded, never by time alone. Production is read only for load-balancer requests naming the test phone, which
// are counted, never copied. Output: reports/acceptance-test-logs/<since>/<case>.jsonl and flows.json, each
// extract attached to its case's result in the report. With --previous-release, a checkpoint missing on a request
// the upgrade rehearsal's previous release answered is listed apart, not a gap of the candidate's; it is refused
// unless --candidate-release names another commit, since a candidate built from that commit logs the same release. Exits 1 when any
// case's flow has another gap or a phone request reached production.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  parseCloudLogEntries,
  unlinkedPhoneRequestCount,
  type RunLogRecord,
  type TestWindow,
} from '../../device/run-log-records';
import {
  describeFlow,
  judgeFlowGaps,
  requestFlowsOf,
  selectCaseRecords,
  type FlowGap,
} from './acceptance-flows';
import {
  reportFileKind,
  reportedCases,
  withResultAttachments,
  type ReportedCase,
  type ResultAttachment,
} from './acceptance-report';
import { readLogEntries } from './cloud-logging';
import { stagingSettings } from './staging-run';

const reportsDirectory = 'reports';

// Cloud Logging lags its sources; a case that just failed has records still on their way.
const ingestionMarginMs = 2 * 60 * 1000;

// Pads the query for clock skew between this machine and Google's receive timestamps.
const windowGraceMs = 5000;

const entryLimit = 50000;

const phoneModelPattern = /^[\w .-]{2,40}$/;

const commitPattern = /^[0-9a-f]{40}$/;

const { values: options } = parseArgs({
  options: {
    since: { type: 'string' },
    'production-project': { type: 'string' },
    results: { type: 'string' },
    'previous-release': { type: 'string' },
    'candidate-release': { type: 'string' },
  },
  strict: true,
});
const sinceMs = Date.parse(options.since ?? '');
const productionProject = options['production-project'];
const resultsRequirement = options.results;
const previousRelease = options['previous-release'];
const candidateRelease = options['candidate-release'];
if (
  Number.isNaN(sinceMs) ||
  !productionProject ||
  (resultsRequirement !== 'required' && resultsRequirement !== 'optional') ||
  (previousRelease !== undefined && !commitPattern.test(previousRelease)) ||
  (candidateRelease !== undefined && !commitPattern.test(candidateRelease))
)
  throw new Error(
    'Usage: acceptance-test-logs.ts --since ISO_TIMESTAMP --production-project ID --results required|optional [--previous-release COMMIT --candidate-release COMMIT]',
  );
if (
  previousRelease !== undefined &&
  (candidateRelease === undefined || candidateRelease === previousRelease)
)
  throw new Error(
    `--previous-release needs --candidate-release naming another commit: the candidate's server logs its own commit as its release, so its gaps would be exempted too`,
  );
const settings = stagingSettings(process.env);
if (productionProject === settings.project)
  throw new Error(`--production-project names staging's own project ${settings.project}`);

type RunReport = { name: string; path: string; report: unknown; cases: ReportedCase[] };

async function reportFileNames(): Promise<string[]> {
  try {
    return await readdir(reportsDirectory);
  } catch (error) {
    // A run whose suites never started has written no report.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}

async function runReports(): Promise<RunReport[]> {
  const fileNames = await reportFileNames();
  const unrecognised = fileNames.filter(name => reportFileKind(name) === 'unrecognised');
  // A suite's results under a name the tracer does not know would go untraced and read as a clean run.
  if (unrecognised.length > 0)
    throw new Error(
      `${reportsDirectory}/ holds acceptance JSON the case tracer does not recognise: ${unrecognised.join(', ')}. Name results as acceptanceReportPath does, or move the file out.`,
    );
  const names = fileNames.filter(name => reportFileKind(name) === 'results');
  const reports = await Promise.all(
    names.map(async (fileName): Promise<RunReport> => {
      const path = join(reportsDirectory, fileName);
      const report: unknown = JSON.parse(await readFile(path, 'utf8'));
      const name = fileName.replace(/\.json$/, '');
      // A report left by an earlier run holds results from before this one started.
      const cases = reportedCases(report, name).filter(entry => entry.window.startMs >= sinceMs);
      return { name, path, report, cases };
    }),
  );
  return reports.filter(report => report.cases.length > 0);
}

function spanOf(cases: ReadonlyArray<ReportedCase>): TestWindow {
  return {
    startMs: Math.min(...cases.map(entry => entry.window.startMs)) - windowGraceMs,
    endMs: Math.max(...cases.map(entry => entry.window.endMs)) + windowGraceMs,
  };
}

function timeFilter(span: TestWindow): string {
  return `timestamp>="${new Date(span.startMs).toISOString()}" AND timestamp<="${new Date(span.endMs).toISOString()}"`;
}

async function readRecords(project: string, filter: string): Promise<RunLogRecord[]> {
  const entries = await readLogEntries({ project, filter, limit: entryLimit });
  // gcloud stops at the limit without saying so; partial records would read as gaps or a clean run.
  if (entries.length >= entryLimit)
    throw new Error(
      `${project} holds ${String(entryLimit)} or more matching entries; split the run`,
    );
  return parseCloudLogEntries(entries);
}

/** Staging's load-balancer and server records over the cases' span; the categorization stream is never read. */
async function stagingRecords(span: TestWindow): Promise<RunLogRecord[]> {
  return readRecords(
    settings.project,
    `${timeFilter(span)} AND (resource.type="http_load_balancer" OR jsonPayload.event:*) AND NOT jsonPayload.logStream:*`,
  );
}

/** Production's load-balancer requests naming the test phone: a device run reaches no production server. */
async function productionPhoneRequests(
  project: string,
  { phoneCases, phoneModel }: { phoneCases: ReadonlyArray<ReportedCase>; phoneModel: string },
): Promise<RunLogRecord[]> {
  if (!phoneModelPattern.test(phoneModel))
    throw new Error(`The report names a phone model that is not a plain model name`);
  return readRecords(
    project,
    `${timeFilter(spanOf(phoneCases))} AND resource.type="http_load_balancer" AND httpRequest.userAgent:"${phoneModel}"`,
  );
}

type CaseOutcome = {
  key: string;
  file: string;
  line: number;
  project: string;
  status: string;
  recordCount: number;
  flows: string[];
  gaps: FlowGap[];
  previousReleaseGaps: FlowGap[];
  productionPhoneRequestCount: number;
};

const reports = await runReports();
const cases = reports.flatMap(report => report.cases);
if (cases.length === 0) {
  const nothingTraced = `No acceptance results in ${reportsDirectory}/ started since ${options.since ?? ''}`;
  // After checks that passed, no results means the cases' flows went untraced: never a clean run.
  if (resultsRequirement === 'required')
    throw new Error(`${nothingTraced}, though the checks passed`);
  process.stdout.write(`${nothingTraced}: the checks stopped before any case; nothing to trace\n`);
  process.exit(0);
}
const phoneModels = [...new Set(cases.flatMap(entry => entry.phoneModel ?? []))];
if (phoneModels.length > 1)
  throw new Error(`The reports name several test phones: ${phoneModels.join(', ')}`);
const phoneModel = phoneModels.at(0);
const phoneCases = cases.filter(entry => entry.phoneModel !== undefined);

const span = spanOf(cases);
await delay(Math.max(0, span.endMs + ingestionMarginMs - Date.now()));
const records = await stagingRecords(span);
const productionRecords =
  phoneModel === undefined
    ? []
    : await productionPhoneRequests(productionProject, { phoneCases, phoneModel });

// One directory per run; a rerun replaces it whole, so no extract outlives its case's records.
const outDirectory = join(
  reportsDirectory,
  'acceptance-test-logs',
  new Date(sinceMs).toISOString().replace(/[:.]/g, '-'),
);
await rm(outDirectory, { recursive: true, force: true });
await mkdir(outDirectory, { recursive: true });

const outcomes: CaseOutcome[] = [];
const attachmentsByReport = new Map<string, Map<string, ResultAttachment[]>>();
for (const report of reports) {
  const attachments = new Map<string, ResultAttachment[]>();
  attachmentsByReport.set(report.name, attachments);
  for (const entry of report.cases) {
    const selected = selectCaseRecords(records, entry);
    const { defects, previousReleaseGaps } = judgeFlowGaps(selected, {
      observedTraceIds: entry.traceIds,
      previousRelease,
    });
    const path = join(outDirectory, `${entry.key}.jsonl`);
    await writeFile(path, selected.map(record => `${JSON.stringify(record.record)}\n`).join(''));
    // Attached on every result, so a failure always carries its records.
    attachments.set(entry.key, [
      {
        name: 'staging-records',
        path: join(process.cwd(), path),
        contentType: 'application/x-ndjson',
      },
    ]);
    outcomes.push({
      key: entry.key,
      file: entry.file,
      line: entry.line,
      project: entry.project,
      status: entry.status,
      recordCount: selected.length,
      flows: requestFlowsOf(selected).map(describeFlow),
      gaps: defects,
      previousReleaseGaps,
      productionPhoneRequestCount:
        entry.phoneModel === undefined
          ? 0
          : unlinkedPhoneRequestCount(productionRecords, [], {
              window: entry.window,
              phoneModel: entry.phoneModel,
            }),
    });
  }
}

await writeFile(join(outDirectory, 'flows.json'), `${JSON.stringify(outcomes, null, 2)}\n`);
for (const report of reports) {
  const attachments = attachmentsByReport.get(report.name) ?? new Map();
  const attached = withResultAttachments(report.report, report.name, attachments);
  await writeFile(report.path, `${JSON.stringify(attached, null, 2)}\n`);
}

for (const outcome of outcomes) {
  const verdict = outcome.gaps.length === 0 ? 'rebuilt' : 'DEFECT';
  const previousReleaseNote =
    outcome.previousReleaseGaps.length > 0
      ? `, ${String(outcome.previousReleaseGaps.length)} checkpoints the previous release's server never logged (not the candidate's): ${JSON.stringify(outcome.previousReleaseGaps)}`
      : '';
  process.stdout.write(
    `${verdict} ${outcome.file}:${String(outcome.line)} [${outcome.project}] ${outcome.status}: ${String(outcome.recordCount)} records, ${String(outcome.flows.length)} requests${outcome.gaps.length > 0 ? `, gaps ${JSON.stringify(outcome.gaps)}` : ''}${previousReleaseNote}\n`,
  );
}
const defects = outcomes.filter(outcome => outcome.gaps.length > 0);
const previousReleaseCases = outcomes.filter(outcome => outcome.previousReleaseGaps.length > 0);
// Every one in the phone run's span counts, inside a case's window or between two.
const strayPhoneRequests = productionRecords.length;
process.stdout.write(
  `${String(outcomes.length)} cases, ${String(defects.length)} whose flow the records cannot rebuild, ${String(previousReleaseCases.length)} with checkpoints only the previous release's server missed; ${phoneModel === undefined ? 'no phone cases' : `${String(strayPhoneRequests)} ${phoneModel} requests reached production`}; flows in ${join(outDirectory, 'flows.json')}\n`,
);
process.exitCode = defects.length === 0 && strayPhoneRequests === 0 ? 0 : 1;
