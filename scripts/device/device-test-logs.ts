// Each device test's records from production Cloud Logging, for a run whose app pointed at a deployed server:
//   npx tsx scripts/device/device-test-logs.ts --phone-model SM-F971N [--report reports/device-results.json]
// The window only bounds the search: records are matched by the web device's trace ids and the account and ledger ids
// the run created, as the run recorded them; never by test names. Load-balancer requests from the phone's model that
// nothing ties to the test are counted, not copied. Output: reports/device-test-logs/<run start>-<phone model>/<test>.jsonl.
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { z } from 'zod';
import {
  parseCloudLogEntries,
  selectTestRecords,
  createdIdsAnnotation,
  deviceResultsReportPath,
  summarizeTestRecords,
  unlinkedPhoneRequestCount,
  webTraceIdsAnnotation,
  type TestWindow,
} from './run-log-records';

const runFile = promisify(execFile);

// Pads the run's query for clock skew between this machine and Google's receive timestamps.
const windowGraceMs = 5000;
const gcloudEntryLimit = 50000;
const gcloudMaxBufferBytes = 512 * 1024 * 1024;

const { values: options } = parseArgs({
  options: {
    report: { type: 'string', default: deviceResultsReportPath },
    'phone-model': { type: 'string' },
    out: { type: 'string' },
  },
});
const phoneModel = options['phone-model'];
if (!phoneModel || !/^[\w-]{2,40}$/.test(phoneModel))
  throw new Error('Pass --phone-model, as adb shell getprop ro.product.model prints it');

type ReportedTest = { name: string; window: TestWindow; traceIds: string[]; createdIds: string[] };

const annotationSchema = z.object({ type: z.string(), description: z.string().optional() });

const resultSchema = z.object({
  startTime: z.iso.datetime(),
  duration: z.number(),
  annotations: z.array(annotationSchema).default([]),
});

type ReportSuite = {
  specs?: { id: string; title: string; file: string; line: number; tests: unknown[] }[];
  suites?: ReportSuite[];
};

const suiteSchema: z.ZodType<ReportSuite> = z.lazy(() =>
  z.object({
    specs: z
      .array(
        z.object({
          id: z.string().regex(/^[\w-]{1,80}$/),
          title: z.string(),
          file: z.string(),
          line: z.number(),
          tests: z.array(z.unknown()),
        }),
      )
      .optional(),
    suites: z.array(suiteSchema).optional(),
  }),
);

const testSchema = z.object({
  annotations: z.array(annotationSchema).default([]),
  results: z.array(resultSchema),
});

function reportedTests(suite: ReportSuite): ReportedTest[] {
  const own = (suite.specs ?? []).flatMap(spec =>
    spec.tests.flatMap(entry => {
      const test = testSchema.parse(entry);
      return test.results.map((result, attempt) => {
        const startMs = Date.parse(result.startTime);
        const annotations = [...test.annotations, ...result.annotations];
        const idsOf = (type: string) => [
          ...new Set(
            annotations
              .filter(annotation => annotation.type === type)
              .flatMap(annotation => (annotation.description ?? '').split(' ').filter(Boolean)),
          ),
        ];
        return {
          name: `${spec.file.replace(/\W+/g, '-')}-${spec.line}-${spec.id}-${attempt}`,
          window: { startMs, endMs: startMs + result.duration },
          traceIds: idsOf(webTraceIdsAnnotation),
          createdIds: idsOf(createdIdsAnnotation),
        };
      });
    }),
  );
  return [...own, ...(suite.suites ?? []).flatMap(reportedTests)];
}

const report = z
  .object({ suites: z.array(suiteSchema) })
  .parse(JSON.parse(await readFile(options.report, 'utf8')));
const tests = report.suites.flatMap(reportedTests);
if (tests.length === 0) throw new Error(`${options.report} records no test results`);
if (new Set(tests.map(test => test.name)).size !== tests.length)
  throw new Error(
    `${options.report} names two test results alike; their files would overwrite each other`,
  );

const runStartMs = Math.min(...tests.map(test => test.window.startMs)) - windowGraceMs;
const runEndMs = Math.max(...tests.map(test => test.window.endMs)) + windowGraceMs;
// The categorization stream is never read: its entries must stay unlinkable to any test or account.
const filter = [
  `timestamp>="${new Date(runStartMs).toISOString()}"`,
  `timestamp<="${new Date(runEndMs).toISOString()}"`,
  '(resource.type="http_load_balancer" OR jsonPayload.event:*)',
  'NOT jsonPayload.logStream:*',
].join(' AND ');
const { stdout } = await runFile(
  'gcloud',
  ['logging', 'read', filter, '--format=json', '--order=asc', `--limit=${gcloudEntryLimit}`],
  { maxBuffer: gcloudMaxBufferBytes },
);
const entries = z.array(z.unknown()).parse(JSON.parse(stdout || '[]'));
// gcloud stops at the limit without saying so; partial records would read as a clean run.
if (entries.length >= gcloudEntryLimit)
  throw new Error(
    `Cloud Logging holds ${gcloudEntryLimit} or more entries in the run's window; split the report into shorter runs`,
  );
const records = parseCloudLogEntries(entries);

// One directory per run and phone model, never written twice: a stale file would read as this run's records.
const outDirectory =
  options.out ??
  join(
    'reports/device-test-logs',
    `${new Date(runStartMs + windowGraceMs).toISOString().replace(/[:.]/g, '-')}-${phoneModel}`,
  );
await mkdir(outDirectory, { recursive: true });
if ((await readdir(outDirectory)).length > 0)
  throw new Error(`${outDirectory} already holds test logs; pass an empty --out`);
// Each test records what it created; a later test may go on using an account an earlier one created.
const runCreatedIds = [...new Set(tests.flatMap(test => test.createdIds))];
for (const test of tests) {
  // Unpadded: back-to-back tests on the run's accounts must not share records; trace seeds ignore the window anyway.
  const { window } = test;
  const selected = selectTestRecords(records, {
    window,
    traceIds: test.traceIds,
    runCreatedIds,
  });
  await writeFile(
    join(outDirectory, `${test.name}.jsonl`),
    selected.map(record => `${JSON.stringify(record.record)}\n`).join(''),
  );
  const summary = summarizeTestRecords(selected);
  process.stdout.write(
    `${test.name}: ${summary.recordCount} records, ${summary.status5xxCount} 5xx, ${summary.serverErrorCount} server.error, ${summary.rejectedCount} log.rejected, ${summary.linkedIdCount} account/ledger ids, ${unlinkedPhoneRequestCount(records, selected, { window, phoneModel })} unlinked ${phoneModel} requests\n`,
  );
}
process.stdout.write(
  `${records.length} production records in the run's window; per-test files in ${outDirectory}\n`,
);
