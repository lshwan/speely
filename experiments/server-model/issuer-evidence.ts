import { z } from 'zod';
import {
  cardIssuers,
  extractionEvalSplits,
  issuerInputPaths,
  type IssuerInputPath,
  type IssuerSupportTable,
} from '../../domain/extraction/issuer-support';
import {
  groupKeyPrefix,
  issuerInputPathOfSample,
  privateSampleSetLabel,
} from './extraction-scoring';

/** The parts of an extraction eval report that can back a `real` issuer status. */
export const extractionReportSchema = z.object({
  status: z.enum(['completed', 'stopped']),
  split: z.enum(extractionEvalSplits),
  sampleSet: z.string(),
  fingerprints: z.record(z.string(), z.string()),
  realSampleGroups: z.record(
    z.string(),
    z.object({ matchedTransactions: z.number().int().nonnegative() }),
  ),
});

export type ExtractionReport = z.infer<typeof extractionReportSchema>;

const realCellProblems = ['no-report', 'run-stopped', 'no-matched-group'] as const;

export type RealCellFinding = {
  issuer: string;
  path: IssuerInputPath;
  problem: (typeof realCellProblems)[number];
};

const privateSampleSetKey = `samples:${privateSampleSetLabel}`;

function samplePathsOf(path: IssuerInputPath): string[] {
  return Object.entries(issuerInputPathOfSample)
    .filter(([, issuerPath]) => issuerPath === path)
    .map(([samplePath]) => samplePath);
}

/** Every `real` cell must name a completed private report of its split that matched a real sample's row. */
export function checkRealCells(
  table: IssuerSupportTable,
  reports: readonly ExtractionReport[],
): RealCellFinding[] {
  return cardIssuers.flatMap(issuer =>
    issuerInputPaths.flatMap((path): RealCellFinding[] => {
      const cell = table[issuer][path];
      if (cell.status !== 'real') return [];

      const candidates = reports.filter(
        candidate =>
          candidate.sampleSet === privateSampleSetLabel &&
          candidate.split === cell.split &&
          candidate.fingerprints[privateSampleSetKey] === cell.sampleSetSha256,
      );
      const report =
        candidates.find(candidate => candidate.status === 'completed') ?? candidates.at(0);
      if (!report) return [{ issuer, path, problem: 'no-report' }];
      if (report.status !== 'completed') return [{ issuer, path, problem: 'run-stopped' }];

      const prefixes = samplePathsOf(path).map(samplePath => groupKeyPrefix(issuer, samplePath));
      const matched = Object.entries(report.realSampleGroups).some(
        ([key, group]) =>
          group.matchedTransactions > 0 && prefixes.some(prefix => key.startsWith(prefix)),
      );
      return matched ? [] : [{ issuer, path, problem: 'no-matched-group' }];
    }),
  );
}
