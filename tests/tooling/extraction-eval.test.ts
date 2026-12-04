import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { ApiError } from '../../server/api-errors';
import { JevClient } from '../../server/model/jev-client';
import { createJevCallMeter } from '../../experiments/server-model/jev-call-meter';
import { jevDouble } from '../server/jev-double';
import { openTestStore } from '../server/test-store';
import type { ExtractedReview } from '../../domain/extraction/jev-extraction';
import { importTextLimit } from '../../domain/extraction/import-limits';
import {
  isPrivateSampleSet,
  scoreSample,
  showsDetail,
  summarizeScores,
  tallyRates,
  type ExpectedTransaction,
  type ExtractionSample,
} from '../../experiments/server-model/extraction-scoring';
import {
  loadSampleSet,
  replaySample,
  ReplayStoppedError,
  requireIgnoredByGit,
  sampleSetFiles,
  type SectionReader,
} from '../../experiments/server-model/extraction-replay';

const corpusDirectory = 'experiments/corpus/extraction';

const cafeText = '[Web발신]\n삼성카드 승인\n12,800원 일시불\n2026/11/03 12:41\n다정카페';

function expectedPurchase(overrides: Partial<ExpectedTransaction> = {}): ExpectedTransaction {
  return {
    issuer: '삼성카드',
    merchant: '다정카페',
    amount: 12800,
    date: '2026-11-03',
    kind: 'purchase',
    installments: 1,
    ...overrides,
  };
}

function extractedRow(overrides: Partial<ExtractedReview> = {}): ExtractedReview {
  return {
    issuer: '삼성카드',
    merchant: '다정카페',
    amount: 12800,
    currency: 'KRW',
    date: '2026-11-03',
    time: '12:41',
    kind: 'purchase',
    installments: 1,
    category: '기타',
    evidence: {
      issuer: '삼성카드',
      merchant: '다정카페',
      amount: '12,800원',
      date: '2026/11/03',
      time: '12:41',
      kind: '승인',
    },
    issues: [],
    ...overrides,
  };
}

function textSample(overrides: Partial<ExtractionSample> = {}): ExtractionSample {
  return {
    id: 'sms-cafe',
    source: 'synthetic',
    split: 'development',
    cardIssuer: '삼성',
    formatVersion: 'synthetic-sms-multiline-v1',
    input: { path: 'sms', text: cafeText },
    expected: [expectedPurchase()],
    ...overrides,
  };
}

describe('scoreSample', () => {
  it('scores an exact read as correct in every field with nothing omitted or invented', () => {
    const score = scoreSample([expectedPurchase()], { rows: [extractedRow()], refusals: [] });

    expect(score.tally).toMatchObject({
      matchedTransactions: 1,
      omittedTransactions: 0,
      inventedTransactions: 0,
      needsConfirmation: 0,
    });
    expect(Object.values(score.pairs[0].outcomes)).toEqual(Array(6).fill('correct'));
  });

  it('tells a wrong amount, a value left empty and a year the source never stated apart', () => {
    const score = scoreSample([expectedPurchase({ date: null })], {
      rows: [extractedRow({ amount: 18200, issuer: null, issues: ['issuer:missing'] })],
      refusals: [],
    });

    expect(score.pairs[0].outcomes).toMatchObject({
      amount: 'wrong',
      issuer: 'missing',
      date: 'invented',
      merchant: 'correct',
    });
    expect(score.tally.needsConfirmation).toBe(1);
  });

  it('pairs no row that agrees on none of amount, date and merchant', () => {
    const score = scoreSample([expectedPurchase()], {
      rows: [extractedRow({ amount: 300, merchant: null, date: null })],
      refusals: [],
    });

    expect(score.tally).toMatchObject({ omittedTransactions: 1, inventedTransactions: 1 });
  });

  it('pairs same-amount rows by date and counts an unlabelled row as an invented transaction', () => {
    const expected = [
      expectedPurchase({ date: '2026-11-02' }),
      expectedPurchase({ date: '2026-11-06', kind: 'refund' }),
    ];
    const score = scoreSample(expected, {
      rows: [
        extractedRow({ date: '2026-11-06', kind: 'refund' }),
        extractedRow({ merchant: '광고문구', amount: 99000, date: null }),
        extractedRow({ date: '2026-11-02' }),
      ],
      refusals: [],
    });

    expect(score.pairs.map(pair => pair.actual.date)).toEqual(['2026-11-02', '2026-11-06']);
    expect(score.pairs[1].outcomes.kind).toBe('correct');
    expect(score.invented.map(row => row.amount)).toEqual([99000]);
    expect(score.tally.inventedTransactions).toBe(1);
  });

  it('pairs a refund read without its date with the refund label, not the same-amount purchase', () => {
    const expected = [
      expectedPurchase({ merchant: '동네약국', amount: 7500, date: '2026-11-02' }),
      expectedPurchase({ merchant: '동네약국', amount: 7500, date: '2026-11-06', kind: 'refund' }),
    ];
    const score = scoreSample(expected, {
      rows: [extractedRow({ merchant: '동네약국', amount: 7500, date: null, kind: 'refund' })],
      refusals: [],
    });

    expect(score.omitted.map(row => row.kind)).toEqual(['purchase']);
    expect(score.pairs[0].outcomes).toMatchObject({ kind: 'correct', date: 'missing' });
  });

  it('counts a refused source that holds no payment as a correct rejection, not a refusal', () => {
    const score = scoreSample([], { rows: [], refusals: ['section-refused'] });

    expect(score.tally).toMatchObject({
      refusals: 0,
      correctRejections: 1,
      omittedTransactions: 0,
    });
  });

  it('counts every labelled row of a refused sample as omitted', () => {
    const score = scoreSample([expectedPurchase(), expectedPurchase({ amount: 500 })], {
      rows: [],
      refusals: ['section-refused'],
    });

    expect(score.tally).toMatchObject({
      refusals: 1,
      omittedTransactions: 2,
      matchedTransactions: 0,
    });
  });

  it('compares merchants without regard to spacing', () => {
    const score = scoreSample([expectedPurchase({ merchant: '스타벅스 역삼점' })], {
      rows: [extractedRow({ merchant: '스타벅스역삼점' })],
      refusals: [],
    });

    expect(score.pairs[0].outcomes.merchant).toBe('correct');
  });
});

describe('summarizeScores', () => {
  it('breaks totals down by issuer × input path × format version with exact rates', () => {
    const sms = textSample();
    const notification = textSample({
      id: 'push-cafe',
      cardIssuer: '현대',
      formatVersion: 'synthetic-push-pipe-v1',
      input: { path: 'notification', text: cafeText },
    });
    const summary = summarizeScores([
      { sample: sms, score: scoreSample(sms.expected, { rows: [extractedRow()], refusals: [] }) },
      {
        sample: notification,
        score: scoreSample(notification.expected, { rows: [], refusals: ['section-refused'] }),
      },
    ]);

    expect(Object.keys(summary.groups)).toEqual([
      '삼성 × sms × synthetic-sms-multiline-v1',
      '현대 × notification × synthetic-push-pipe-v1',
    ]);
    const rates = tallyRates(summary.total);
    expect(rates.omissionRate).toBe(0.5);
    expect(rates.fieldAccuracy.amount).toBe(1);
    expect(
      tallyRates(summary.groups['현대 × notification × synthetic-push-pipe-v1']),
    ).toMatchObject({ inventedTransactionRate: null, needsConfirmationRate: null });
  });
});

describe('sample privacy', () => {
  it('treats a folder as private when only its final split holds a real sample', () => {
    const samples = [
      textSample(),
      textSample({ id: 'real-final', source: 'real-deidentified', split: 'final' }),
    ];

    expect(isPrivateSampleSet(samples)).toBe(true);
    expect(isPrivateSampleSet([textSample()])).toBe(false);
  });

  it('shows per-sample detail only for non-private development samples', () => {
    expect(showsDetail(textSample())).toBe(true);
    expect(showsDetail(textSample({ split: 'final' }))).toBe(false);
    expect(showsDetail(textSample({ source: 'real-deidentified' }))).toBe(false);
  });
});

describe('requireIgnoredByGit', () => {
  const fileSample = (split: 'development' | 'final', fileName: string) =>
    textSample({
      id: `real-${split}`,
      source: 'real-deidentified',
      split,
      input: { path: 'file', fileName },
    });
  const privateSamples = [
    fileSample('development', 'statement-a.csv'),
    fileSample('final', 'statement-b.csv'),
  ];

  async function repositoryIgnoring(ignored: string): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'extraction-eval-'));
    await promisify(execFile)('git', ['init', '-q'], { cwd: directory });
    await writeFile(join(directory, '.gitignore'), ignored);
    return directory;
  }

  it('lists the set file and the files both splits name', () => {
    expect(sampleSetFiles(privateSamples)).toEqual([
      'samples.json',
      'statement-a.csv',
      'statement-b.csv',
    ]);
  });

  it('refuses a private set when a file it names is tracked, and accepts it when all are ignored', async () => {
    const partly = await repositoryIgnoring('samples.json\nstatement-a.csv\n');
    const wholly = await repositoryIgnoring('samples.json\n*.csv\n');

    try {
      await expect(requireIgnoredByGit(partly, privateSamples)).rejects.toThrow('git-ignored');
      await expect(requireIgnoredByGit(wholly, privateSamples)).resolves.toBeUndefined();
    } finally {
      await rm(partly, { recursive: true, force: true });
      await rm(wholly, { recursive: true, force: true });
    }
  });
});

describe('synthetic corpus', () => {
  it('holds only synthetic samples, both splits, and every file it names', async () => {
    const samples = await loadSampleSet(corpusDirectory);

    expect(new Set(samples.map(sample => sample.source))).toEqual(new Set(['synthetic']));
    expect(new Set(samples.map(sample => sample.split))).toEqual(new Set(['development', 'final']));
    for (const sample of samples)
      if (sample.input.path === 'file')
        await expect(access(join(corpusDirectory, sample.input.fileName))).resolves.toBeUndefined();
  });
});

describe('replaySample', () => {
  it('keeps the rows whose evidence the source holds and empties a field it does not', async () => {
    const reader: SectionReader = async () => [
      extractedRow({
        merchant: '다른가게',
        evidence: { ...extractedRow().evidence, merchant: '다른가게' },
      }),
    ];
    const outcome = await replaySample({
      directory: corpusDirectory,
      sample: textSample(),
      readSection: reader,
    });

    expect(outcome.refusals).toEqual([]);
    expect(outcome.rows[0]).toMatchObject({ merchant: null, amount: 12800 });
    expect(outcome.rows[0].issues).toContain('merchant:unsupported');
  });

  it('sends a statement file one labelled row at a time', async () => {
    const sent: string[] = [];
    const sample = (await loadSampleSet(corpusDirectory)).find(
      candidate => candidate.id === 'file-bc-statement-1',
    );
    if (!sample) throw new Error('corpus lost its development statement file');

    await replaySample({
      directory: corpusDirectory,
      sample,
      readSection: async text => {
        sent.push(text);
        return [extractedRow()];
      },
    });

    expect(sent).toHaveLength(3);
    for (const text of sent) expect(text.split(/\r?\n/)).toHaveLength(2);
    expect(sent.every(text => text.startsWith('이용일,가맹점명,이용금액,할부,구분'))).toBe(true);
  });

  it('masks identifiers before a section leaves for the server', async () => {
    const sent: string[] = [];
    await replaySample({
      directory: corpusDirectory,
      sample: textSample({ input: { path: 'sms', text: `${cafeText}\n문의 010-1234-5678` } }),
      readSection: async text => {
        sent.push(text);
        return [extractedRow()];
      },
    });

    expect(sent[0]).toContain('[전화번호]');
    expect(sent[0]).not.toContain('010-1234-5678');
  });

  it('scores a section with no payment or an unreadable one as a refusal', async () => {
    const noPayment = await replaySample({
      directory: corpusDirectory,
      sample: textSample(),
      readSection: async () => [],
    });
    const unreadable = await replaySample({
      directory: corpusDirectory,
      sample: textSample(),
      readSection: async () => {
        throw new ApiError(422, '600자가 넘는 한 줄이 있어요.');
      },
    });

    expect(noPayment).toEqual({ rows: [], refusals: ['section-refused'] });
    expect(unreadable).toEqual({ rows: [], refusals: ['section-refused'] });
  });

  it('refuses text over the import limit before anything is sent, as the app does', async () => {
    const sent: string[] = [];
    const outcome = await replaySample({
      directory: corpusDirectory,
      sample: textSample({ input: { path: 'paste', text: '가'.repeat(importTextLimit + 1) } }),
      readSection: async text => {
        sent.push(text);
        return [extractedRow()];
      },
    });

    expect(outcome).toEqual({ rows: [], refusals: ['input-refused'] });
    expect(sent).toEqual([]);
  });

  it('stops the run on an upstream or quota failure instead of scoring it', async () => {
    const replay = replaySample({
      directory: corpusDirectory,
      sample: textSample(),
      readSection: async () => {
        throw new ApiError(503, 'Jev로 내역을 읽지 못했어요.');
      },
    });

    await expect(replay).rejects.toBeInstanceOf(ReplayStoppedError);
  });
});

describe('createJevCallMeter', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('counts answered calls with their tokens, and a 200 reply JevClient rejects as failed', async () => {
    vi.stubEnv('TYPESAFE_API_KEY', 'test-key-never-sent');
    const store = await openTestStore();
    const meter = createJevCallMeter();
    const answered = jevDouble(() => 0.9);
    let calls = 0;
    const request: typeof fetch = async (url, init) => {
      calls++;
      return calls === 1 ? answered(url, init) : new Response('{"model":"other"}');
    };
    const question = { payment: { type: 'noul' as const, instructions: 'synthetic' } };

    try {
      const budget = await new JevClient(store, request, meter.logger).reserve(
        'evaluator',
        2,
        'extraction',
      );
      await budget.ask({ state: {}, questions: question }, AbortSignal.timeout(1000));
      await expect(
        budget.ask({ state: {}, questions: question }, AbortSignal.timeout(1000)),
      ).rejects.toThrow();
      await budget.finish();
    } finally {
      await store.close();
    }

    expect(meter.totals()).toEqual({
      requests: 2,
      failedRequests: 1,
      inputTokens: 1000,
      outputTokens: 10,
    });
  });
});
