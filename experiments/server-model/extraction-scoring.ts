import { z } from 'zod';
import { dateSchema, maximumInstallmentMonths } from '../../domain/contracts';
import type { ExtractedReview } from '../../domain/extraction/jev-extraction';
import {
  cardIssuers,
  extractionEvalSplits,
  type IssuerInputPath,
} from '../../domain/extraction/issuer-support';

/** A sample's provenance tag: one of the MVP's nine issuers, or `other` for anything else. */
const labelledCardIssuers = [...cardIssuers, 'other'] as const;

const sampleSources = ['synthetic', 'real-deidentified', 'public'] as const;

export const sampleSplits = extractionEvalSplits;

const scoredFields = ['issuer', 'merchant', 'amount', 'date', 'kind', 'installments'] as const;

type ScoredField = (typeof scoredFields)[number];

/** Fields a pairing must agree on before an extracted row counts as the labelled one. */
const pairingFields = ['amount', 'date', 'merchant'] as const satisfies readonly ScoredField[];

const fieldOutcomes = ['correct', 'wrong', 'missing', 'invented'] as const;

type FieldOutcome = (typeof fieldOutcomes)[number];

const refusalReasons = ['input-refused', 'section-refused'] as const;

export type RefusalReason = (typeof refusalReasons)[number];

/** The source's truth: a field the source does not state is null, and the app must leave it null too. */
const expectedTransactionSchema = z
  .object({
    issuer: z.string().min(1).nullable(),
    merchant: z.string().min(1).nullable(),
    amount: z.number().int().positive(),
    date: dateSchema.nullable(),
    kind: z.enum(['purchase', 'refund']),
    installments: z.number().int().min(1).max(maximumInstallmentMonths).nullable(),
  })
  .strict();

export type ExpectedTransaction = z.infer<typeof expectedTransactionSchema>;

const sampleInputSchema = z.discriminatedUnion('path', [
  z.object({ path: z.enum(['sms', 'notification', 'paste']), text: z.string().min(1) }).strict(),
  z
    .object({
      path: z.literal('file'),
      fileName: z.string().regex(/^[\w.-]+\.(?:csv|tsv|txt)$/i),
    })
    .strict(),
]);

export type SampleInput = z.infer<typeof sampleInputSchema>;

/** The input path of the app's issuer status a sample's input stands for; pasted text is the table path. */
export const issuerInputPathOfSample: Readonly<Record<SampleInput['path'], IssuerInputPath>> =
  Object.freeze({ sms: 'sms', notification: 'notification', file: 'file', paste: 'table' });

const extractionSampleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    source: z.enum(sampleSources),
    split: z.enum(sampleSplits),
    cardIssuer: z.enum(labelledCardIssuers),
    formatVersion: z.string().min(1).max(60),
    input: sampleInputSchema,
    expected: z.array(expectedTransactionSchema),
  })
  .strict();

export type ExtractionSample = z.infer<typeof extractionSampleSchema>;

export const extractionSampleSetSchema = z
  .array(extractionSampleSchema)
  .min(1)
  .refine(
    samples => new Set(samples.map(sample => sample.id)).size === samples.length,
    'sample ids must be unique',
  );

/** What the app's import flow ended with: the rows it would show for review, and each part it refused. */
export type ReplayOutcome = {
  readonly rows: readonly ExtractedReview[];
  readonly refusals: readonly RefusalReason[];
};

type FieldTally = Record<FieldOutcome, number>;

export type ExtractionTally = {
  samples: number;
  refusals: number;
  correctRejections: number;
  expectedTransactions: number;
  extractedTransactions: number;
  matchedTransactions: number;
  omittedTransactions: number;
  inventedTransactions: number;
  needsConfirmation: number;
  fields: Record<ScoredField, FieldTally>;
};

type MatchedPair = {
  expected: ExpectedTransaction;
  actual: ExtractedReview;
  outcomes: Record<ScoredField, FieldOutcome>;
};

export type SampleScore = {
  tally: ExtractionTally;
  pairs: MatchedPair[];
  omitted: ExpectedTransaction[];
  invented: ExtractedReview[];
};

function emptyFieldTally(): FieldTally {
  return { correct: 0, wrong: 0, missing: 0, invented: 0 };
}

function emptyTally(): ExtractionTally {
  return {
    samples: 0,
    refusals: 0,
    correctRejections: 0,
    expectedTransactions: 0,
    extractedTransactions: 0,
    matchedTransactions: 0,
    omittedTransactions: 0,
    inventedTransactions: 0,
    needsConfirmation: 0,
    fields: {
      issuer: emptyFieldTally(),
      merchant: emptyFieldTally(),
      amount: emptyFieldTally(),
      date: emptyFieldTally(),
      kind: emptyFieldTally(),
      installments: emptyFieldTally(),
    },
  };
}

function sameValue(field: ScoredField, expected: unknown, actual: unknown): boolean {
  if (field === 'merchant' && typeof expected === 'string' && typeof actual === 'string')
    return expected.replace(/\s+/g, '') === actual.replace(/\s+/g, '');
  return expected === actual;
}

/** A value left empty is missing (the person fills it in); a value the source does not state is invented. */
function compareField(options: {
  field: ScoredField;
  expected: ExpectedTransaction;
  actual: ExtractedReview;
}): FieldOutcome {
  const expectedValue = options.expected[options.field];
  const actualValue = options.actual[options.field];
  if (sameValue(options.field, expectedValue, actualValue)) return 'correct';
  if (actualValue === null) return 'missing';
  if (expectedValue === null) return 'invented';
  return 'wrong';
}

function compareFields(
  expected: ExpectedTransaction,
  actual: ExtractedReview,
): Record<ScoredField, FieldOutcome> {
  return {
    issuer: compareField({ field: 'issuer', expected, actual }),
    merchant: compareField({ field: 'merchant', expected, actual }),
    amount: compareField({ field: 'amount', expected, actual }),
    date: compareField({ field: 'date', expected, actual }),
    kind: compareField({ field: 'kind', expected, actual }),
    installments: compareField({ field: 'installments', expected, actual }),
  };
}

type Candidate = {
  expectedIndex: number;
  actualIndex: number;
  agreement: number;
  sameKind: boolean;
};

/** Stated pairing fields the row reads correctly; a field both leave empty proves nothing about identity. */
function agreementOf(expected: ExpectedTransaction, actual: ExtractedReview): number {
  return pairingFields.filter(
    field => expected[field] !== null && compareField({ field, expected, actual }) === 'correct',
  ).length;
}

/** Greedy pairing: most agreement, then the same purchase/refund kind, then source order, so the same rows always pair the same way. */
function pairRows(
  expected: readonly ExpectedTransaction[],
  actual: readonly ExtractedReview[],
): Candidate[] {
  const candidates = expected
    .flatMap((expectedRow, expectedIndex) =>
      actual.map((actualRow, actualIndex) => ({
        expectedIndex,
        actualIndex,
        agreement: agreementOf(expectedRow, actualRow),
        sameKind: expectedRow.kind === actualRow.kind,
      })),
    )
    .filter(candidate => candidate.agreement > 0)
    .sort(
      (first, second) =>
        second.agreement - first.agreement ||
        Number(second.sameKind) - Number(first.sameKind) ||
        first.expectedIndex - second.expectedIndex ||
        first.actualIndex - second.actualIndex,
    );
  const usedExpected = new Set<number>();
  const usedActual = new Set<number>();
  const chosen: Candidate[] = [];

  for (const candidate of candidates) {
    if (usedExpected.has(candidate.expectedIndex) || usedActual.has(candidate.actualIndex))
      continue;
    usedExpected.add(candidate.expectedIndex);
    usedActual.add(candidate.actualIndex);
    chosen.push(candidate);
  }

  return chosen.sort((first, second) => first.expectedIndex - second.expectedIndex);
}

export function scoreSample(
  expected: readonly ExpectedTransaction[],
  outcome: ReplayOutcome,
): SampleScore {
  const chosen = pairRows(expected, outcome.rows);
  const pairs = chosen.map(({ expectedIndex, actualIndex }) => ({
    expected: expected[expectedIndex],
    actual: outcome.rows[actualIndex],
    outcomes: compareFields(expected[expectedIndex], outcome.rows[actualIndex]),
  }));
  const omitted = expected.filter((_, index) => !chosen.some(pair => pair.expectedIndex === index));
  const invented = outcome.rows.filter(
    (_, index) => !chosen.some(pair => pair.actualIndex === index),
  );
  const tally = emptyTally();

  for (const pair of pairs)
    for (const field of scoredFields) tally.fields[field][pair.outcomes[field]]++;

  return {
    tally: {
      ...tally,
      samples: 1,
      // A refusal is the right answer for a source that holds no payment (an OTP, a bill notice).
      refusals: expected.length ? outcome.refusals.length : 0,
      correctRejections: expected.length ? 0 : outcome.refusals.length,
      expectedTransactions: expected.length,
      extractedTransactions: outcome.rows.length,
      matchedTransactions: pairs.length,
      omittedTransactions: omitted.length,
      inventedTransactions: invented.length,
      needsConfirmation: outcome.rows.filter(row => row.issues.length > 0).length,
    },
    pairs,
    omitted,
    invented,
  };
}

function addFieldTallies(first: FieldTally, second: FieldTally): FieldTally {
  return {
    correct: first.correct + second.correct,
    wrong: first.wrong + second.wrong,
    missing: first.missing + second.missing,
    invented: first.invented + second.invented,
  };
}

function addTallies(first: ExtractionTally, second: ExtractionTally): ExtractionTally {
  return {
    samples: first.samples + second.samples,
    refusals: first.refusals + second.refusals,
    correctRejections: first.correctRejections + second.correctRejections,
    expectedTransactions: first.expectedTransactions + second.expectedTransactions,
    extractedTransactions: first.extractedTransactions + second.extractedTransactions,
    matchedTransactions: first.matchedTransactions + second.matchedTransactions,
    omittedTransactions: first.omittedTransactions + second.omittedTransactions,
    inventedTransactions: first.inventedTransactions + second.inventedTransactions,
    needsConfirmation: first.needsConfirmation + second.needsConfirmation,
    fields: {
      issuer: addFieldTallies(first.fields.issuer, second.fields.issuer),
      merchant: addFieldTallies(first.fields.merchant, second.fields.merchant),
      amount: addFieldTallies(first.fields.amount, second.fields.amount),
      date: addFieldTallies(first.fields.date, second.fields.date),
      kind: addFieldTallies(first.fields.kind, second.fields.kind),
      installments: addFieldTallies(first.fields.installments, second.fields.installments),
    },
  };
}

/** A folder with a real sample in either split is private as a whole: git-ignored, and named only "private". */
export function isPrivateSampleSet(samples: readonly ExtractionSample[]): boolean {
  return samples.some(sample => sample.source === 'real-deidentified');
}

/** A sample whose rows and values may appear in the report: never private, never final (final samples must not steer prompts). */
export function showsDetail(sample: ExtractionSample): boolean {
  return sample.source !== 'real-deidentified' && sample.split === 'development';
}

const groupKeySeparator = ' × ';

/** The start of every report group key for one issuer on one sample path, whatever the format. */
export function groupKeyPrefix(cardIssuer: string, path: string): string {
  return [cardIssuer, path, ''].join(groupKeySeparator);
}

/** The sample-set label a report uses when any sample is real; its own folder name may identify someone. */
export const privateSampleSetLabel = 'private';

/** The report's breakdown key: card issuer × input path × format version. */
export function groupKey(sample: ExtractionSample): string {
  return [sample.cardIssuer, sample.input.path, sample.formatVersion].join(groupKeySeparator);
}

export function summarizeScores(
  scored: ReadonlyArray<{ sample: ExtractionSample; score: SampleScore }>,
): { total: ExtractionTally; groups: Record<string, ExtractionTally> } {
  const groups = new Map<string, ExtractionTally>();

  for (const { sample, score } of scored) {
    const key = groupKey(sample);
    groups.set(key, addTallies(groups.get(key) ?? emptyTally(), score.tally));
  }

  return {
    total: scored.reduce((total, { score }) => addTallies(total, score.tally), emptyTally()),
    groups: Object.fromEntries(
      [...groups].sort(([first], [second]) => first.localeCompare(second)),
    ),
  };
}

type TallyRates = {
  fieldAccuracy: Record<ScoredField, number | null>;
  omissionRate: number | null;
  inventedTransactionRate: number | null;
  inventedValueRate: number | null;
  needsConfirmationRate: number | null;
};

function ratio(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}

/** Field accuracy over paired rows; omissions over labelled rows; invented rows and confirmation over extracted rows. */
export function tallyRates(tally: ExtractionTally): TallyRates {
  const inventedValues = scoredFields.reduce((sum, field) => sum + tally.fields[field].invented, 0);
  return {
    fieldAccuracy: {
      issuer: ratio(tally.fields.issuer.correct, tally.matchedTransactions),
      merchant: ratio(tally.fields.merchant.correct, tally.matchedTransactions),
      amount: ratio(tally.fields.amount.correct, tally.matchedTransactions),
      date: ratio(tally.fields.date.correct, tally.matchedTransactions),
      kind: ratio(tally.fields.kind.correct, tally.matchedTransactions),
      installments: ratio(tally.fields.installments.correct, tally.matchedTransactions),
    },
    omissionRate: ratio(tally.omittedTransactions, tally.expectedTransactions),
    inventedTransactionRate: ratio(tally.inventedTransactions, tally.extractedTransactions),
    inventedValueRate: ratio(inventedValues, tally.matchedTransactions * scoredFields.length),
    needsConfirmationRate: ratio(tally.needsConfirmation, tally.extractedTransactions),
  };
}
