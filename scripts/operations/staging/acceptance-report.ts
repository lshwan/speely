import { z } from 'zod';
import {
  createdIdsAnnotation,
  phoneModelAnnotation,
  webTraceIdsAnnotation,
  type TestWindow,
} from '../../device/run-log-records';

/** One run of one acceptance case, as its Playwright JSON report recorded it. */
export type ReportedCase = {
  /** Unique within the run's reports; names the case's extract file. */
  key: string;
  file: string;
  line: number;
  title: string;
  project: string;
  retry: number;
  status: string;
  window: TestWindow;
  traceIds: string[];
  createdIds: string[];
  phoneModel: string | undefined;
  /** The result's error messages, as Playwright reported them. */
  errors: string[];
};

// The reports acceptanceReportPath names: acceptance-results, acceptance-<suite>-results, each with an optional label.
const acceptanceResultsPattern = /^acceptance(-[a-z]+)?-results(-[a-z0-9-]+)?\.json$/;

/** What a file in reports/ is to the case tracer: a suite's results, something else, or acceptance JSON it cannot read. */
export function reportFileKind(fileName: string): 'results' | 'other' | 'unrecognised' {
  if (acceptanceResultsPattern.test(fileName)) return 'results';
  return fileName.startsWith('acceptance') && fileName.endsWith('.json') ? 'unrecognised' : 'other';
}

/** A file attached to one case's result in its report. */
export type ResultAttachment = { name: string; path: string; contentType: string };

const annotationSchema = z.looseObject({ type: z.string(), description: z.string().optional() });

const resultSchema = z.looseObject({
  status: z.string(),
  retry: z.number().int().nonnegative(),
  startTime: z.iso.datetime(),
  duration: z.number().nonnegative(),
  annotations: z.array(annotationSchema).default([]),
  attachments: z.array(z.looseObject({ name: z.string() })).default([]),
  errors: z.array(z.looseObject({ message: z.string().optional() })).default([]),
});

const testSchema = z.looseObject({
  projectName: z.string(),
  annotations: z.array(annotationSchema).default([]),
  results: z.array(resultSchema),
});

const specSchema = z.looseObject({
  id: z.string().regex(/^[\w-]{1,80}$/),
  title: z.string(),
  file: z.string(),
  line: z.number().int().nonnegative(),
  tests: z.array(testSchema),
});

type ReportSuite = z.infer<typeof suiteFieldsSchema> & { suites?: ReportSuite[] };

const suiteFieldsSchema = z.looseObject({ specs: z.array(specSchema).optional() });

const suiteSchema: z.ZodType<ReportSuite> = z.lazy(() =>
  suiteFieldsSchema.extend({ suites: z.array(suiteSchema).optional() }),
);

const reportSchema = z.looseObject({ suites: z.array(suiteSchema) });

type Spec = z.infer<typeof specSchema>;

type Test = z.infer<typeof testSchema>;

type Result = z.infer<typeof resultSchema>;

/** One result of one spec in one project. */
type SpecResult = { spec: Spec; test: Test; result: Result };

function caseKey(reportName: string, { spec, test, result }: SpecResult): string {
  const file = spec.file.replace(/\W+/g, '-');
  return `${reportName}-${file}-${String(spec.line)}-${test.projectName}-${String(result.retry)}`;
}

function idsOf(
  annotations: ReadonlyArray<z.infer<typeof annotationSchema>>,
  type: string,
): string[] {
  return [
    ...new Set(
      annotations
        .filter(annotation => annotation.type === type)
        .flatMap(annotation => (annotation.description ?? '').split(' ').filter(Boolean)),
    ),
  ];
}

function reportedCase(reportName: string, { spec, test, result }: SpecResult): ReportedCase {
  const startMs = Date.parse(result.startTime);
  const annotations = [...test.annotations, ...result.annotations];
  return {
    key: caseKey(reportName, { spec, test, result }),
    file: spec.file,
    line: spec.line,
    title: spec.title,
    project: test.projectName,
    retry: result.retry,
    status: result.status,
    window: { startMs, endMs: startMs + result.duration },
    traceIds: idsOf(annotations, webTraceIdsAnnotation),
    createdIds: idsOf(annotations, createdIdsAnnotation),
    // Whole, not split like the id lists: a model such as `Pixel 8` holds a space.
    phoneModel: annotations
      .find(annotation => annotation.type === phoneModelAnnotation)
      ?.description?.trim(),
    errors: result.errors.flatMap(error => error.message ?? []),
  };
}

function suiteCases(reportName: string, suite: ReportSuite): ReportedCase[] {
  const own = (suite.specs ?? []).flatMap(spec =>
    spec.tests.flatMap(test =>
      test.results.map(result => reportedCase(reportName, { spec, test, result })),
    ),
  );
  return [...own, ...(suite.suites ?? []).flatMap(child => suiteCases(reportName, child))];
}

/** Every case result in a report; `reportName` tells apart the results of the run's several reports. */
export function reportedCases(report: unknown, reportName: string): ReportedCase[] {
  return reportSchema.parse(report).suites.flatMap(suite => suiteCases(reportName, suite));
}

function withSuiteAttachments(
  reportName: string,
  suite: ReportSuite,
  attachments: ReadonlyMap<string, ReadonlyArray<ResultAttachment>>,
): ReportSuite {
  const attachTo = ({ spec, test, result }: SpecResult): Result => {
    const added = attachments.get(caseKey(reportName, { spec, test, result })) ?? [];
    const addedNames = new Set(added.map(attachment => attachment.name));
    // A second pass over the same report replaces its own attachments rather than repeating them.
    const kept = result.attachments.filter(attachment => !addedNames.has(attachment.name));
    return { ...result, attachments: [...kept, ...added] };
  };
  return {
    ...suite,
    ...(suite.specs && {
      specs: suite.specs.map(spec => ({
        ...spec,
        tests: spec.tests.map(test => ({
          ...test,
          results: test.results.map(result => attachTo({ spec, test, result })),
        })),
      })),
    }),
    ...(suite.suites && {
      suites: suite.suites.map(child => withSuiteAttachments(reportName, child, attachments)),
    }),
  };
}

/** The report with each case's files attached to its result, keyed as `reportedCases` keys them. */
export function withResultAttachments(
  report: unknown,
  reportName: string,
  attachments: ReadonlyMap<string, ReadonlyArray<ResultAttachment>>,
): unknown {
  const parsed = reportSchema.parse(report);
  return {
    ...parsed,
    suites: parsed.suites.map(suite => withSuiteAttachments(reportName, suite, attachments)),
  };
}
