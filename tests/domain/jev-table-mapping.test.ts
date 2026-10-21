import { expect, it } from 'vitest';
import {
  columnQuestions,
  columnState,
  readColumnAnswers,
} from '../../domain/extraction/jev-table-mapping';
import type { JevAnswerReader } from '../../domain/jev-model';

const headers = ['가맹점명', '결제원금', '', '이용일', '이용금액'];

const picks = (choices: Record<string, string>): JevAnswerReader => ({
  noul: () => {
    throw new Error('no noul questions');
  },
  choice: name => choices[name] ?? 'none',
});

it('offers only non-empty headers by column number plus a none option', () => {
  const questions = columnQuestions(headers);
  expect(Object.keys(questions)).toEqual(['merchantColumn', 'amountColumn', 'dateColumn']);
  const merchant = questions.merchantColumn;
  expect(merchant.type === 'choice' ? Object.keys(merchant.criteria) : []).toEqual([
    '1',
    '2',
    '4',
    '5',
    'none',
  ]);
  expect(columnState(headers)).toEqual({
    headers: ['1: 가맹점명', '2: 결제원금', '4: 이용일', '5: 이용금액'],
  });
});

it('returns the validated mapping, or null when merchant or amount is missing', () => {
  expect(
    readColumnAnswers(headers, picks({ merchantColumn: '1', amountColumn: '5', dateColumn: '4' })),
  ).toEqual({ merchantColumn: 1, amountColumn: 5, dateColumn: 4 });
  expect(
    readColumnAnswers(
      headers,
      picks({ merchantColumn: '1', amountColumn: 'none', dateColumn: '4' }),
    ),
  ).toBeNull();
});

it('refuses a reused or repeated-label column rather than repairing it', () => {
  expect(() =>
    readColumnAnswers(headers, picks({ merchantColumn: '1', amountColumn: '1' })),
  ).toThrow();
  expect(() =>
    readColumnAnswers(['금액', '금액', '가게'], picks({ merchantColumn: '3', amountColumn: '1' })),
  ).toThrow();
});
