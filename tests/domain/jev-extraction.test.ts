import { describe, expect, it } from 'vitest';
import {
  applySpanChoices,
  batchUnits,
  findSpanChoices,
  lineUnits,
  paymentSegmentLimit,
  parseClockTime,
  parseFullDate,
  parseWon,
  readPaymentUnit,
  requestSegmentLimit,
  sectionUnit,
  splitSegments,
  unitQuestions,
} from '../../domain/extraction/jev-extraction';
import type { JevAnswerReader } from '../../domain/jev-model';

const sms =
  '[Web발신]\n신한카드 승인\n6,800원 일시불\n2026/10/18 12:31\n가나다커피 역삼점\n누적1,234,500원';

/** Answers as Jev would give them: yes for the listed segments per field, plus fixed choices. */
function answers(options: {
  payment?: number;
  fields: Record<string, readonly number[]>;
  kind?: string;
  installments?: string;
  currency?: string;
  issuer?: string;
}): JevAnswerReader {
  return {
    noul(name) {
      if (name.endsWith('_payment')) return options.payment ?? 0.97;
      const match = /segment(\d+)_(\w+)$/.exec(name);
      if (!match) throw new Error(`unexpected noul ${name}`);
      return options.fields[match[2]]?.includes(Number(match[1])) ? 0.9 : 0.05;
    },
    choice(name) {
      if (name.endsWith('_kind')) return options.kind ?? 'purchase';
      if (name.endsWith('_installments')) return options.installments ?? '1';
      if (name.endsWith('_currency')) return options.currency ?? 'KRW';
      if (name.endsWith('_issuer')) return options.issuer ?? '신한카드';
      throw new Error(`unexpected choice ${name}`);
    },
  };
}

function read(text: string, reader: JevAnswerReader) {
  const segments = splitSegments(text);
  const unit = sectionUnit(segments);
  if (!unit) throw new Error('section too long');
  return readPaymentUnit({ text, segments, unit, unitIndex: 0, answers: reader });
}

describe('Jev segment extraction', () => {
  it('builds every field from yes-segments, copying the source text exactly', () => {
    const row = read(
      sms,
      answers({ fields: { merchant: [7, 8], amount: [3], date: [5], time: [6] } }),
    );

    expect(row).toMatchObject({
      issuer: '신한카드',
      merchant: '가나다커피 역삼점',
      amount: 6800,
      currency: 'KRW',
      date: '2026-10-18',
      time: '12:31',
      kind: 'purchase',
      installments: 1,
      category: '기타',
      issues: [],
    });

    expect(row?.evidence).toEqual({
      issuer: '신한카드',
      merchant: '가나다커피 역삼점',
      amount: '6,800원',
      date: '2026/10/18',
      time: '12:31',
      kind: '승인',
    });
  });

  it('splits a framed CSV section at its cells, inside quotes, and plain text at whitespace only', () => {
    const csv = '가맹점,금액,날짜\r\n다정 카페,"5,000원",2026-09-09';

    expect(splitSegments(csv).map(segment => [segment.text, segment.cell])).toEqual([
      ['가맹점', 0],
      ['금액', 1],
      ['날짜', 2],
      ['다정', 3],
      ['카페', 3],
      ['5,000원', 4],
      ['2026-09-09', 5],
    ]);
    expect(
      splitSegments('가맹점\t금액\t날짜\n"다정 ""별"""\t5,000원\t2026-09-09').map(segment => [
        segment.text,
        segment.cell,
      ]),
    ).toEqual([
      ['가맹점', 0],
      ['금액', 1],
      ['날짜', 2],
      ['다정', 3],
      ['"별"', 3],
      ['5,000원', 4],
      ['2026-09-09', 5],
    ]);
    expect(splitSegments('다정카페,5,000원 2026-09-09').map(segment => segment.text)).toEqual([
      '다정카페,5,000원',
      '2026-09-09',
    ]);
    expect(read(csv, answers({ fields: { merchant: [3, 4], amount: [4, 5] } }))).toMatchObject({
      merchant: '다정 카페',
      amount: null,
    });
  });

  it('keeps the original whitespace between merchant segments', () => {
    const row = read(
      '삼성카드 승인 4,500원 2026-10-01 10:00 바다  마트\t합정',
      answers({
        fields: { merchant: [5, 6, 7], amount: [2], date: [3], time: [4] },
        issuer: '삼성카드',
      }),
    );
    expect(row?.merchant).toBe('바다  마트\t합정');
  });

  it('refuses a field whose yes-segments have a gap and leaves it for manual entry', () => {
    const row = read(
      sms,
      answers({ fields: { merchant: [1, 9], amount: [3], date: [5], time: [6] } }),
    );
    expect(row?.merchant).toBeNull();
    expect(row?.issues).toContain('merchant:missing');
    expect(row?.amount).toBe(6800);
  });

  it('refuses empty fields, a running total picked with the amount and a date without a year', () => {
    const row = read(
      '신한카드 승인 6,800원 10/18 12:31 가나다커피 누적1,234,500원',
      answers({ fields: { merchant: [], amount: [2, 3, 4, 5, 6], date: [3], time: [4] } }),
    );
    expect(row).toMatchObject({ merchant: null, amount: null, date: null, time: '12:31' });
    expect(row?.issues).toEqual(
      expect.arrayContaining(['merchant:missing', 'amount:missing', 'date:missing']),
    );
  });

  it('returns no row when Jev says the text is no payment', () => {
    expect(
      read(
        '현대카드 이번 달 청구대금 100,000원 자동이체 완료',
        answers({ payment: 0.1, fields: { amount: [3] } }),
      ),
    ).toBeNull();
  });

  it('only offers issuers present in the text and maps 확인 불가 and 기타 to null', () => {
    const text = '카카오뱅크 체크 승인 9,000원 2026-10-05 08:00 사과택시';
    const segments = splitSegments(text);
    const unit = sectionUnit(segments);
    if (!unit) throw new Error('section too long');
    const questions = unitQuestions({ text, segments, unit, unitIndex: 0 });

    expect(
      Object.keys(questions.unit0_issuer.type === 'choice' ? questions.unit0_issuer.criteria : {}),
    ).toEqual(['카카오뱅크', '없음']);
    expect(
      unitQuestions({
        text: '승인 9,000원 사과택시',
        segments: splitSegments('승인 9,000원 사과택시'),
        unit: { first: 0, last: 3, line: null },
        unitIndex: 0,
      }).unit0_issuer,
    ).toBeUndefined();

    const row = read(
      text,
      answers({
        fields: { merchant: [6], amount: [3], date: [4], time: [5] },
        issuer: '카카오뱅크',
        installments: '확인 불가',
        currency: '기타',
      }),
    );
    expect(row).toMatchObject({ issuer: '카카오뱅크', installments: null, currency: null });
  });

  it('reads refunds with their source keyword as evidence', () => {
    const row = read(
      '삼성카드 부분취소 2,000원 2026-10-02 10:00 작은식당',
      answers({
        fields: { merchant: [5], amount: [2], date: [3], time: [4] },
        issuer: '삼성카드',
        kind: 'refund',
      }),
    );
    expect(row).toMatchObject({
      kind: 'refund',
      evidence: expect.objectContaining({ kind: '부분취소' }),
    });
  });
});

describe('field refusals that keep the rest of the row', () => {
  it('flags a purchase whose text also says 취소 instead of prefilling it', () => {
    const row = read(
      '신한카드 6,800원 승인취소 2026-10-18 10:00 가나다커피',
      answers({ fields: { merchant: [5], amount: [1], date: [3], time: [4] }, kind: 'purchase' }),
    );
    expect(row?.kind).toBeNull();
    expect(row?.issues).toContain('kind:unsupported');
    expect(row?.merchant).toBe('가나다커피');
  });

  it('refuses a span longer than its field allows without dropping the payment', () => {
    const words = Array.from({ length: 30 }, (_, index) => `가맹점이름${index}`);
    const text = `신한카드 승인 6,800원 2026-10-18 10:00 ${words.join(' ')}`;
    const row = read(
      text,
      answers({
        fields: { merchant: words.map((_, index) => index + 5), amount: [2], date: [3], time: [4] },
      }),
    );
    expect(row).toMatchObject({ merchant: null, amount: 6800, date: '2026-10-18', time: '10:00' });
  });
});

describe('choosing inside a span that holds several values', () => {
  const choiceAnswers = (picks: Record<string, string>): JevAnswerReader => ({
    noul(name) {
      throw new Error(`unexpected noul ${name}`);
    },
    choice(name) {
      return picks[name] ?? 'none';
    },
  });

  it('offers the won values inside 6,800원(일시불)10/21 and takes the chosen one with it as evidence', () => {
    const text = '신한카드 승인 6,800원(일시불)10/21 12:31 가나다커피';
    const row = read(
      text,
      answers({ fields: { merchant: [5], amount: [2], date: [2], time: [3] } }),
    );
    if (!row) throw new Error('no row');
    expect(row).toMatchObject({ amount: null, date: null });

    const choices = findSpanChoices([row]);
    expect(choices).toEqual([{ rowIndex: 0, field: 'amount', candidates: ['6,800', '10', '21'] }]);

    const [chosen] = applySpanChoices({
      text,
      rows: [row],
      choices,
      answers: choiceAnswers({ row0_amount_piece: '6,800' }),
    });
    expect(chosen).toMatchObject({
      amount: 6800,
      date: null,
      evidence: expect.objectContaining({ amount: '6,800' }),
    });
    expect(chosen.issues).not.toEqual(expect.arrayContaining([expect.stringMatching(/^amount:/)]));
    expect(chosen.issues).toContain('date:missing');
  });

  it('offers a full date inside a joined amount and date span, and leaves a none answer for manual entry', () => {
    const text = '신한카드 승인 6,800원2026/10/21 12:31 가나다커피';
    const row = read(
      text,
      answers({ fields: { merchant: [5], amount: [2], date: [2], time: [3] } }),
    );
    if (!row) throw new Error('no row');

    const choices = findSpanChoices([row]);
    expect(choices).toEqual([
      { rowIndex: 0, field: 'amount', candidates: ['6,800', '2026', '10', '21'] },
      { rowIndex: 0, field: 'date', candidates: ['2026/10/21'] },
    ]);

    const [chosen] = applySpanChoices({
      text,
      rows: [row],
      choices,
      answers: choiceAnswers({ row0_date_piece: '2026/10/21' }),
    });
    expect(chosen).toMatchObject({
      amount: null,
      date: '2026-10-21',
      evidence: expect.objectContaining({ date: '2026/10/21' }),
    });
    expect(chosen.issues).toContain('amount:missing');
  });

  it('asks nothing for a single-value span refused by evidence validation', () => {
    const text = '신한카드 승인 6,800원 누적16,800원 2026/10/21 가나다커피';
    const row = read(text, answers({ fields: { merchant: [5], amount: [2], date: [4] } }));
    if (!row) throw new Error('no row');
    expect(row.issues).toContain('amount:mismatch');
    expect(findSpanChoices([row])).toEqual([]);
  });

  it('asks nothing when the picked spans parsed or hold no candidate', () => {
    const row = read(
      sms,
      answers({ fields: { merchant: [7, 8], amount: [3], date: [5], time: [6] } }),
    );
    const yearless = read(
      '신한카드 승인 6,800원 10/21 가나다커피',
      answers({ fields: { merchant: [4], amount: [2], date: [3] } }),
    );
    if (!row || !yearless) throw new Error('no row');
    expect(findSpanChoices([row, yearless])).toEqual([]);
  });
});

describe('segment units', () => {
  it('splits a multi-line section into one unit per non-empty line with section-wide segment indices', () => {
    const text = '2026-10-01 승인 4,500원 가나다커피\n\n2026-10-02 승인 12,000원 사과택시\n';
    expect(lineUnits(text, splitSegments(text))).toEqual({
      units: [
        { first: 0, last: 4, line: 1 },
        { first: 4, last: 8, line: 3 },
      ],
    });
  });

  it('caps segments per payment and per request', () => {
    const longLine = Array.from(
      { length: paymentSegmentLimit + 1 },
      (_, index) => `w${index}`,
    ).join(' ');
    expect(sectionUnit(splitSegments(longLine))).toBeNull();
    expect(lineUnits(longLine, splitSegments(longLine))).toEqual({
      refusal: expect.stringContaining(`${paymentSegmentLimit}개`),
    });

    const units = Array.from({ length: 5 }, (_, index) => ({
      first: index * 30,
      last: index * 30 + 30,
      line: index + 1,
    }));
    const batches = batchUnits(units);
    expect(batches.map(batch => batch.length)).toEqual([2, 2, 1]);
    expect(
      batches.every(
        batch =>
          batch.reduce((total, unit) => total + unit.last - unit.first, 0) <= requestSegmentLimit,
      ),
    ).toBe(true);
  });
});

describe('value parsers', () => {
  it.each([
    ['6,800원', 6800],
    ['KRW 12000', 12000],
    ['승인6,800원', 6800],
    ['1,234,567원', 1234567],
    ['12.50USD', null],
    ['6,80원', null],
    ['6,800원(1234)', null],
    ['원', null],
    ['0원', null],
  ])('parseWon(%s) is %s', (evidence, expected) => expect(parseWon(evidence)).toBe(expected));

  it.each([
    ['2026/10/18', '2026-10-18'],
    ['2026.1.5', '2026-01-05'],
    ['2026년 10월 18일', '2026-10-18'],
    ['2026-10-18(토)', '2026-10-18'],
    ['10/18', null],
    ['2026-02-30', null],
    ['2026-10-18 12:31', null],
    ['26.10.18', null],
  ])('parseFullDate(%s) is %s', (evidence, expected) =>
    expect(parseFullDate(evidence)).toBe(expected),
  );

  it.each([
    ['12:31', '12:31'],
    ['9:05', '09:05'],
    ['23:59:10', '23:59'],
    ['24:00', null],
    ['12:31~13:00', null],
  ])('parseClockTime(%s) is %s', (evidence, expected) =>
    expect(parseClockTime(evidence)).toBe(expected),
  );
});
