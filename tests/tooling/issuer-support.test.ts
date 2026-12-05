import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  cardIssuers,
  issuerInputPaths,
  issuerSupport,
  issuerSupportTableSchema,
} from '../../domain/extraction/issuer-support';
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

  it('says synthetic exactly where the eval corpus holds a synthetic payment sample', async () => {
    const corpusCells = await syntheticCorpusCells();
    const table = issuerSupportTableSchema.parse(issuerSupport);
    for (const issuer of cardIssuers) {
      for (const path of issuerInputPaths) {
        const cell = `${issuer} ${path}`;
        const { status } = table[issuer][path];
        if (status === 'real') continue;
        expect({ cell, status }).toEqual({
          cell,
          status: corpusCells.has(cell) ? 'synthetic' : 'unchecked',
        });
      }
    }
  });
});
