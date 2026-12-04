import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ApiError } from '../../server/api-errors';
import { extractSections, ExtractionSectionError } from '../../domain/extraction/extraction-batch';
import { prepareExtractionReview, redactIdentifiers } from '../../domain/extraction/extraction';
import { holdsPaymentValue, type ExtractedReview } from '../../domain/extraction/jev-extraction';
import { chunkStatementText } from '../../domain/extraction/statement-chunks';
import { decodeStatementText } from '../../domain/extraction/statement-text';
import {
  extractionSampleSetSchema,
  type ExtractionSample,
  type RefusalReason,
  type ReplayOutcome,
  type SampleInput,
} from './extraction-scoring';

/** Sends one redacted section to the server's extraction; resolves to the rows it returned. */
export type SectionReader = (redactedText: string) => Promise<readonly ExtractedReview[]>;

/** The file each labelled sample set keeps its samples in, next to the files they name. */
export const sampleSetFileName = 'samples.json';

/** A failure that says nothing about extraction accuracy (quota, upstream, network): the run stops. */
export class ReplayStoppedError extends Error {
  constructor(options: ErrorOptions) {
    super('extraction stopped: Jev or the server failed, not the sample', options);
    this.name = 'ReplayStoppedError';
  }
}

/** The sample set file and every file its samples name, sorted. */
export function sampleSetFiles(samples: readonly ExtractionSample[]): string[] {
  const named = samples.flatMap(sample =>
    sample.input.path === 'file' ? [sample.input.fileName] : [],
  );
  return [...new Set([sampleSetFileName, ...named])].sort();
}

/** Refuses a private sample set unless Git ignores every one of its files. */
export async function requireIgnoredByGit(
  directory: string,
  samples: readonly ExtractionSample[],
): Promise<void> {
  for (const file of sampleSetFiles(samples)) {
    try {
      await promisify(execFile)('git', ['check-ignore', '-q', file], { cwd: directory });
    } catch {
      // check-ignore exits 1 for a path Git would track: private samples must never reach a commit.
      throw new Error('real de-identified samples and their files must all be git-ignored');
    }
  }
}

export async function loadSampleSet(directory: string): Promise<ExtractionSample[]> {
  const text = await readFile(join(directory, sampleSetFileName), 'utf8');
  return extractionSampleSetSchema.parse(JSON.parse(text));
}

async function readFileBytes(directory: string, fileName: string): Promise<ArrayBuffer> {
  const bytes = await readFile(join(directory, fileName));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

/** Each text the person would import on its own: a captured or pasted text whole, a file chunk by chunk. */
async function importParts(
  directory: string,
  input: SampleInput,
): Promise<{ parts: string[] } | { refusal: RefusalReason }> {
  switch (input.path) {
    case 'sms':
    case 'notification':
    case 'paste':
      return { parts: [input.text] };
    case 'file': {
      const bytes = await readFileBytes(directory, input.fileName);
      try {
        return { parts: chunkStatementText([decodeStatementText(bytes)]) };
      } catch {
        // The dialog shows this as an unreadable file; the sample scores as refused input.
        return { refusal: 'input-refused' };
      }
    }
    default:
      return input satisfies never;
  }
}

/** Mirrors `extractWithJev` in app/model/extraction-client.ts with the HTTP call swapped for `readSection`. */
async function readLikeApp(raw: string, readSection: SectionReader): Promise<ExtractedReview[]> {
  const rows = await extractSections(raw, async section => {
    const returned = await readSection(redactIdentifiers(section).trim());
    return returned.filter(holdsPaymentValue).map(row => prepareExtractionReview(row, section));
  });
  return rows.map(
    ({ sourceExcerpt: _excerpt, sectionIndex: _index, sectionCount: _count, ...row }) => row,
  );
}

function isAccuracyRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.statusCode === 422;
}

/** Replays one sample through the app's import path; any failure other than the app's own refusal stops the run. */
export async function replaySample(options: {
  directory: string;
  sample: ExtractionSample;
  readSection: SectionReader;
}): Promise<ReplayOutcome> {
  const prepared = await importParts(options.directory, options.sample.input);
  if ('refusal' in prepared) return { rows: [], refusals: [prepared.refusal] };

  const rows: ExtractedReview[] = [];
  const refusals: RefusalReason[] = [];

  for (const part of prepared.parts) {
    const stops: unknown[] = [];
    const guardedReader: SectionReader = async text => {
      try {
        return await options.readSection(text);
      } catch (error) {
        if (!isAccuracyRefusal(error)) stops.push(error);
        throw error;
      }
    };

    try {
      rows.push(...(await readLikeApp(part, guardedReader)));
    } catch (error) {
      if (stops.length) throw new ReplayStoppedError({ cause: stops[0] });
      refusals.push(error instanceof ExtractionSectionError ? 'section-refused' : 'input-refused');
    }
  }

  return { rows, refusals };
}
