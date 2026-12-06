import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  cardIssuers,
  issuerInputPaths,
  type IssuerSupportTable,
  issuerSupport,
  issuerSupportTableSchema,
} from '../../domain/extraction/issuer-support';
import {
  checkRealCells,
  extractionReportSchema,
  type ExtractionReport,
} from '../../experiments/server-model/issuer-evidence';
import {
  extractionSampleSetSchema,
  issuerInputPathOfSample,
} from '../../experiments/server-model/extraction-scoring';

const corpusFile = 'experiments/corpus/extraction/samples.json';

/** Issuer × path cells the eval corpus checks with a synthetic sample that holds a payment. */
async function syntheticCorpusCells(): Promise<ReadonlySet<string>> {
  const samples = extractionSampleSetSchema.parse(JSON.parse(await readFile(corpusFile, 'utf8')));
  return new Set(
    samples
      .filter(sample => sample.source === 'synthetic' && sample.expected.length > 0)
      .flatMap(sample =>
        sample.cardIssuer === 'other'
          ? []
          : [`${sample.cardIssuer} ${issuerInputPathOfSample[sample.input.path]}`],
      ),
  );
}

describe('issuer support table', () => {
  it('is a valid table over every issuer and input path', () => {
    const table = issuerSupportTableSchema.parse(issuerSupport);
    expect(Object.keys(table)).toEqual([...cardIssuers]);
    for (const issuer of cardIssuers)
      expect(Object.keys(table[issuer])).toEqual([...issuerInputPaths]);
  });

  it('says syntheticSample exactly where the eval corpus holds a synthetic payment sample', async () => {
    const corpusCells = await syntheticCorpusCells();
    const table = issuerSupportTableSchema.parse(issuerSupport);
    for (const issuer of cardIssuers) {
      for (const path of issuerInputPaths) {
        const cell = `${issuer} ${path}`;
        const { status } = table[issuer][path];
        if (status === 'real') continue;
        expect({ cell, status }).toEqual({
          cell,
          status: corpusCells.has(cell) ? 'syntheticSample' : 'unchecked',
        });
      }
    }
  });
});

const privateHash = 'a'.repeat(64);

/** The shipped table with one cell moved to `real` on the final split of the private set above. */
function tableWithRealCell(): IssuerSupportTable {
  const table = issuerSupportTableSchema.parse(issuerSupport);
  return {
    ...table,
    신한: {
      ...table.신한,
      sms: {
        status: 'real',
        split: 'final',
        checkedOn: '2026-12-06',
        sampleSetSha256: privateHash,
      },
    },
  };
}

function privateReport(overrides: Partial<ExtractionReport> = {}): ExtractionReport {
  return extractionReportSchema.parse({
    status: 'completed',
    split: 'final',
    sampleSet: 'private',
    fingerprints: { 'samples:private': privateHash, 'domain/contracts.ts': 'b'.repeat(64) },
    realSampleGroups: { '신한 × sms × real-sms-v1': { matchedTransactions: 2, refusals: 0 } },
    ...overrides,
  });
}

describe('real issuer cells against eval reports', () => {
  it('has no real cell in the shipped table that no report backs', () => {
    expect(checkRealCells(issuerSupportTableSchema.parse(issuerSupport), [])).toEqual([]);
  });

  it('accepts a real cell backed by a completed private report of its split', () => {
    expect(checkRealCells(tableWithRealCell(), [privateReport()])).toEqual([]);
  });

  it('refuses a real cell whose report is missing, of another split or another sample set', () => {
    const missing = [{ issuer: '신한', path: 'sms', problem: 'no-report' }];
    expect(checkRealCells(tableWithRealCell(), [])).toEqual(missing);
    expect(checkRealCells(tableWithRealCell(), [privateReport({ split: 'development' })])).toEqual(
      missing,
    );
    expect(
      checkRealCells(tableWithRealCell(), [
        privateReport({ fingerprints: { 'samples:private': 'c'.repeat(64) } }),
      ]),
    ).toEqual(missing);
    expect(
      checkRealCells(tableWithRealCell(), [
        privateReport({
          sampleSet: 'extraction',
          fingerprints: { 'samples:extraction': privateHash },
        }),
      ]),
    ).toEqual(missing);
  });

  it('prefers the completed report when a stopped run of the same set is also given', () => {
    expect(
      checkRealCells(tableWithRealCell(), [privateReport({ status: 'stopped' }), privateReport()]),
    ).toEqual([]);
  });

  it('refuses a real cell whose matched rows all came from synthetic samples', () => {
    const mixedFolderReport = extractionReportSchema.parse({
      ...privateReport({ realSampleGroups: {} }),
      groups: { '신한 × sms × synthetic-sms-v1': { matchedTransactions: 4 } },
    });
    expect(checkRealCells(tableWithRealCell(), [mixedFolderReport])).toEqual([
      { issuer: '신한', path: 'sms', problem: 'no-matched-group' },
    ]);
  });

  it('refuses a real cell whose report stopped or matched none of its rows', () => {
    expect(checkRealCells(tableWithRealCell(), [privateReport({ status: 'stopped' })])).toEqual([
      { issuer: '신한', path: 'sms', problem: 'run-stopped' },
    ]);
    expect(
      checkRealCells(tableWithRealCell(), [
        privateReport({
          realSampleGroups: { '신한 × sms × real-sms-v1': { matchedTransactions: 0 } },
        }),
      ]),
    ).toEqual([{ issuer: '신한', path: 'sms', problem: 'no-matched-group' }]);
    expect(
      checkRealCells(tableWithRealCell(), [
        privateReport({
          realSampleGroups: { '신한 × notification × real-v1': { matchedTransactions: 3 } },
        }),
      ]),
    ).toEqual([{ issuer: '신한', path: 'sms', problem: 'no-matched-group' }]);
  });
});
