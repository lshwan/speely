// Opt-in CLI evaluation: replays labelled samples through the app's Jev extraction and scores them.
// TYPESAFE_API_KEY=… npx tsx experiments/server-model/eval-jev-extraction.ts [--samples <dir>] [--split development|final] [--validate]
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { z } from 'zod';
import { Store } from '../../server/store';
import { JevClient } from '../../server/model/jev-client';
import { readExtraction } from '../../server/extraction/service';
import { ApiError } from '../../server/api-errors';
import { jevModel } from '../../domain/jev-model';
import { requireJevKey } from '../../scripts/operations/jev-key';
import {
  groupKey,
  isPrivateSampleSet,
  sampleSplits,
  scoreSample,
  showsDetail,
  summarizeScores,
  tallyRates,
  type ExtractionSample,
  type ExtractionTally,
  type SampleScore,
} from './extraction-scoring';
import {
  loadSampleSet,
  replaySample,
  ReplayStoppedError,
  sampleSetFileName,
  type SectionReader,
} from './extraction-replay';

const defaultSamplesDirectory = 'experiments/corpus/extraction';

const reportDirectory = 'reports/jev-extraction';

/** The extraction prompt and pipeline a report scored; a changed hash means a different prompt version. */
const pipelineFiles = [
  'domain/extraction/jev-extraction.ts',
  'domain/extraction/extraction.ts',
  'domain/extraction/extraction-batch.ts',
  'domain/extraction/csv-framing.ts',
  'domain/extraction/statement-chunks.ts',
  'domain/extraction/statement-text.ts',
  'domain/extraction/table-import.ts',
  'domain/contracts.ts',
  'domain/extraction/import-limits.ts',
  'domain/jev-model.ts',
  'server/extraction/service.ts',
  'server/model/jev-client.ts',
  'app/model/extraction-client.ts',
  'experiments/server-model/extraction-replay.ts',
  'experiments/server-model/extraction-scoring.ts',
] as const;

const jevUsageSchema = z.object({
  usage: z.object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
  }),
});

const { values: options } = parseArgs({
  options: {
    samples: { type: 'string', default: defaultSamplesDirectory },
    split: { type: 'string', default: 'development' },
    validate: { type: 'boolean', default: false },
  },
});

const split = z.enum(sampleSplits).parse(options.split);
const samplesDirectory = resolve(options.samples);
const allSamples = await loadSampleSet(samplesDirectory);
const samples = allSamples.filter(sample => sample.split === split);
if (!samples.length) throw new Error(`no ${split} samples in ${sampleSetFileName}`);

const holdsPrivateSamples = isPrivateSampleSet(allSamples);
if (holdsPrivateSamples) await requireIgnoredByGit(samplesDirectory);

/** How the report names the sample set; a private folder's own name may identify someone. */
const sampleSetLabel = holdsPrivateSamples ? 'private' : basename(samplesDirectory);

async function requireIgnoredByGit(directory: string): Promise<void> {
  try {
    await promisify(execFile)('git', ['check-ignore', '-q', join(directory, sampleSetFileName)]);
  } catch {
    // check-ignore exits 1 for a path Git would track: private samples must never reach a commit.
    throw new Error('real de-identified samples must live in a git-ignored directory');
  }
}

function countBy(key: (sample: ExtractionSample) => string): Record<string, number> {
  return samples.reduce<Record<string, number>>(
    (counts, sample) => ({ ...counts, [key(sample)]: (counts[key(sample)] ?? 0) + 1 }),
    {},
  );
}

if (options.validate) {
  console.log(
    JSON.stringify({
      split,
      samples: samples.length,
      sources: countBy(sample => sample.source),
      groups: countBy(groupKey),
      requests: 0,
    }),
  );
  process.exit(0);
}

requireJevKey(process.env, 'The extraction eval');

/** Counts Jev requests, the ones that failed (the app tolerates a failed span choice), and token usage. */
function createUsageMeter() {
  const totals = { requests: 0, failedRequests: 0, inputTokens: 0, outputTokens: 0 };

  async function countUsage(response: Response): Promise<void> {
    if (!response.ok) {
      totals.failedRequests++;
      return;
    }
    const usage = jevUsageSchema.safeParse(
      // A body that is not JSON carries no usage; JevClient judges and refuses the reply itself.
      await response
        .clone()
        .json()
        .catch(() => null),
    );
    if (!usage.success) return;
    totals.inputTokens += usage.data.usage.input_tokens;
    totals.outputTokens += usage.data.usage.output_tokens;
  }

  const request: typeof fetch = async (input, init) => {
    totals.requests++;
    try {
      const response = await fetch(input, init);
      await countUsage(response);
      return response;
    } catch (error) {
      totals.failedRequests++;
      throw error;
    }
  };
  return { request, totals: () => ({ ...totals }) };
}

/** Pipeline files by repo path; the sample set as one hash under its label, so no private file name is written. */
async function fingerprints(): Promise<Record<string, string>> {
  const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
  const sampleFiles = [
    sampleSetFileName,
    ...samples.flatMap(sample => (sample.input.path === 'file' ? [sample.input.fileName] : [])),
  ];
  const sampleHashes = await Promise.all(
    [...new Set(sampleFiles)]
      .sort()
      .map(async file => `${file}:${sha256(await readFile(join(samplesDirectory, file)))}`),
  );
  const pipelineHashes = await Promise.all(
    pipelineFiles.map(async file => [file, sha256(await readFile(file))] as const),
  );
  return {
    ...Object.fromEntries(pipelineHashes),
    [`samples:${sampleSetLabel}`]: sha256(sampleHashes.join('\n')),
  };
}

function rated(tally: ExtractionTally) {
  return { ...tally, rates: tallyRates(tally) };
}

function sampleDetail(sample: ExtractionSample, score: SampleScore) {
  if (!showsDetail(sample)) return null;
  return {
    id: sample.id,
    group: groupKey(sample),
    tally: score.tally,
    pairs: score.pairs,
    omitted: score.omitted,
    invented: score.invented,
  };
}

const startedAt = new Date().toISOString();
const reportPath = join(
  reportDirectory,
  `${split}-${sampleSetLabel}-${jevModel}-${startedAt.replaceAll(':', '-')}.json`,
);
const before = await fingerprints();
const meter = createUsageMeter();
const store = await Store.openSqlite();
const jev = new JevClient(store, meter.request);
const evaluator = randomUUID();
const readSection: SectionReader = async text =>
  (
    await readExtraction({
      jev,
      userId: evaluator,
      input: { text },
      stillAuthorized: async () => true,
    })
  ).transactions;

type ReplayEnding = { status: 'completed' } | { status: 'stopped'; stopReason: string };

type ReplayRun = {
  ending: ReplayEnding;
  scored: Array<{ sample: ExtractionSample; score: SampleScore }>;
};

function stopReasonOf(cause: unknown): string {
  if (cause instanceof ApiError) return `ApiError ${cause.statusCode}`;
  return cause instanceof Error ? cause.name : 'unknown';
}

/** Replays every sample in order; a stop keeps the samples scored so far. */
async function replayAll(): Promise<ReplayRun> {
  const scored: ReplayRun['scored'] = [];
  try {
    for (const sample of samples) {
      const outcome = await replaySample({ directory: samplesDirectory, sample, readSection });
      scored.push({ sample, score: scoreSample(sample.expected, outcome) });
      console.log(`${scored.length}/${samples.length} ${showsDetail(sample) ? sample.id : ''}`);
    }
    return { ending: { status: 'completed' }, scored };
  } catch (error) {
    if (!(error instanceof ReplayStoppedError)) throw error;
    return { ending: { status: 'stopped', stopReason: stopReasonOf(error.cause) }, scored };
  } finally {
    await store.close();
  }
}

const { ending, scored } = await replayAll();
if (ending.status === 'stopped') process.exitCode = 1;

const summary = summarizeScores(scored);
const after = await fingerprints();
const report = {
  ...ending,
  scope:
    'Real Jev extraction through the server service and the client section split, re-check and filter, scored field by field against labels. Not the HTTP route, the browser or native UI, the review screen edits, or saving.',
  model: jevModel,
  split,
  sampleSet: sampleSetLabel,
  sources: countBy(sample => sample.source),
  startedAt,
  finishedAt: new Date().toISOString(),
  fingerprints: before,
  changedDuringRun: Object.keys(before).filter(file => before[file] !== after[file]),
  usage: meter.totals(),
  scoredSamples: scored.length,
  total: rated(summary.total),
  groups: Object.fromEntries(
    Object.entries(summary.groups).map(([key, tally]) => [key, rated(tally)]),
  ),
  samples: scored.flatMap(({ sample, score }) => sampleDetail(sample, score) ?? []),
};

await mkdir(reportDirectory, { recursive: true });
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(
  JSON.stringify({ ...ending, report: reportPath, total: report.total.rates, usage: report.usage }),
);
