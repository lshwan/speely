import { describe, expect, it } from 'vitest';
import type { ExtractedTransaction } from '../../domain/contracts';
import {
  markRepeatedRows,
  repeatedIssue,
  withMonthDayYear,
  yearInferredIssue,
} from '../../domain/extraction/review-notes';

function reviewed(dateEvidence: string | null, merchant = '행복식당') {
  const row: ExtractedTransaction & { issues: string[] } = {
    issuer: '삼성카드',
    merchant,
    amount: 12500,
    currency: 'KRW',
    date: null,
    time: '12:34',
    kind: 'purchase',
    installments: 1,
    category: '기타',
    evidence: {
      issuer: '삼성카드',
      merchant,
      amount: '12,500원',
      date: dateEvidence,
      time: '12:34',
      kind: '승인',
    },
    issues: ['date:missing'],
  };
  return row;
}

const notification = '[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 12/04 12:34 행복식당';

describe('withMonthDayYear', () => {
  it('dates a month and day in the most recent year that is not after today', () => {
    const row = withMonthDayYear(reviewed('12/04'), { raw: notification, today: '2026-12-05' });
    expect(row.date).toBe('2026-12-04');
    expect(row.issues).toEqual([yearInferredIssue]);

    const lastYear = withMonthDayYear(reviewed('12/04'), {
      raw: notification,
      today: '2027-01-03',
    });
    expect(lastYear.date).toBe('2026-12-04');
    expect(
      withMonthDayYear(reviewed('12/04'), { raw: notification, today: '2026-12-04' }).date,
    ).toBe('2026-12-04');
  });

  it('reads 월·일, dotted and dashed month-days', () => {
    const today = '2026-12-05';
    for (const evidence of ['12월 4일', '12.04', '12-4']) {
      const raw = `신한카드 승인 12,500원 ${evidence} 행복식당`;
      expect(withMonthDayYear(reviewed(evidence), { raw, today }).date).toBe('2026-12-04');
    }
  });

  it('dates a month-day glued to other text or followed by a clock time, narrowing the evidence', () => {
    const today = '2026-12-05';
    const glued = '신한카드 승인 홍*동 12,500원(일시불)12/04 12:34 행복식당';
    const row = withMonthDayYear(reviewed('12,500원(일시불)12/04'), { raw: glued, today });
    expect([row.date, row.evidence.date]).toEqual(['2026-12-04', '12/04']);

    const plainAmount = withMonthDayYear(reviewed('5000원(일시불)12/04'), {
      raw: '승인 5000원(일시불)12/04',
      today,
    });
    expect(plainAmount.date).toBe('2026-12-04');

    const timed = withMonthDayYear(reviewed('12/04 12:34'), { raw: notification, today });
    expect([timed.date, timed.evidence.date]).toEqual(['2026-12-04', '12/04']);
  });

  it('leaves the date empty when no such day exists, the evidence is not in the text or holds no single month-day', () => {
    const today = '2026-12-05';
    const impossible = withMonthDayYear(reviewed('02/30'), { raw: '승인 02/30 행복식당', today });
    expect(impossible.date).toBeNull();
    expect(impossible.issues).toEqual(['date:missing']);

    expect(withMonthDayYear(reviewed('12/04'), { raw: '승인 행복식당', today }).date).toBeNull();
    expect(
      withMonthDayYear(reviewed('12/03~12/04'), { raw: '승인 12/03~12/04', today }).date,
    ).toBeNull();
    expect(withMonthDayYear(reviewed('12:34'), { raw: notification, today }).date).toBeNull();
    for (const raw of [
      '승인 2025년 12월 4일 행복식당',
      '승인 2025- 12월 4일',
      '승인 2025. 12월 4일',
    ])
      expect(withMonthDayYear(reviewed('12월 4일'), { raw, today }).date).toBeNull();
    for (const written of ['2025년 12월 4일 12:34', '24년 12월 4일'])
      expect(
        withMonthDayYear(reviewed(written), { raw: `승인 ${written}`, today }).date,
      ).toBeNull();
    expect(withMonthDayYear(reviewed(null), { raw: notification, today }).date).toBeNull();
  });

  it('keeps a date the text gave in full', () => {
    const full = { ...reviewed('2026-10-18'), date: '2026-10-18', issues: [] };
    expect(withMonthDayYear(full, { raw: '승인 2026-10-18', today: '2026-12-05' })).toBe(full);
  });
});

describe('markRepeatedRows', () => {
  const happy = '[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 12/04 12:34 행복식당';
  const momo = '[Web발신] 신한카드 승인 홍*동 4,800원 일시불 12/04 08:05 모모카페';

  function fromSection(section: string, merchant: string) {
    const row = reviewed('12/04', merchant);
    const isMomo = merchant === '모모카페';
    const issuer = isMomo ? '신한카드' : '삼성카드';
    return {
      ...row,
      issuer,
      evidence: { ...row.evidence, issuer, amount: isMomo ? '4,800원' : '12,500원', time: null },
      sourceExcerpt: section,
      sectionIndex: 1,
      sectionCount: 1,
    };
  }

  it('marks every row read from a line identical to an earlier one, and only those', () => {
    const section = [happy, momo, happy, happy].join('\n');
    const marked = markRepeatedRows(
      ['행복식당', '모모카페', '행복식당', '행복식당'].map(merchant =>
        fromSection(section, merchant),
      ),
    );
    expect(marked.map(row => row.issues.includes(repeatedIssue))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  it('does not mark two payments that read alike from lines that differ', () => {
    const section = [`${happy} 누적 50,000원`, `${happy} 누적 62,500원`].join('\n');
    const marked = markRepeatedRows([
      fromSection(section, '행복식당'),
      fromSection(section, '행복식당'),
    ]);
    expect(marked.map(row => row.issues.includes(repeatedIssue))).toEqual([false, false]);
  });
});
